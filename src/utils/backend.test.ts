import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeDb, getDb } from '../../server/db';
import { buildImportPreview, commitImportToSqlite } from '../../server/importer';
import { evaluateHtmlAudit, validatePublicHttpUrl } from '../../server/auditor';
import { runRealAiAnalysis, validateAiAnalysisJson } from '../../server/aiAnalyzer';
import { getDashboardData, queryBusinesses, queryMarketIntelligence } from '../../server/queries';
import { computeDonutSegments, exportBusinessesToCsv } from './analytics';

function withTempDb(fn: (db: ReturnType<typeof getDb>) => Promise<void> | void) {
  return async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'buildly-test-'));
    const dbPath = path.join(tmpDir, 'test.db');
    process.env.BUILDLY_DB_PATH = dbPath;
    closeDb();
    try {
      const db = getDb();
      await fn(db);
    } finally {
      closeDb();
      delete process.env.BUILDLY_DB_PATH;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  };
}

test(
  'empty SQLite database returns zeros across all Dashboard KPIs and empty lists',
  withTempDb((db) => {
    const dashboard = getDashboardData(db);
    assert.equal(dashboard.kpis.totalCompanies, 0);
    assert.equal(dashboard.kpis.activeBusinesses, 0);
    assert.equal(dashboard.kpis.withoutWebsite, 0);
    assert.equal(dashboard.kpis.weakWebsites, 0);
    assert.equal(dashboard.kpis.avgLeadScore, null);
    assert.equal(dashboard.categoryChart.length, 0);
    assert.equal(dashboard.recentAnalyses.length, 0);
    assert.equal(dashboard.recentBusinesses.length, 0);
  }),
);

test(
  'real GeoLeadScraper CSV import parses, detects duplicates/errors, commits to SQLite, and persists',
  withTempDb((db) => {
    const csvContent = [
      'name,category,city,address,phone,website,rating,reviews',
      'Nordic Dental Clinic,Dental,Stockholm,Sveavagen 12,+468123456,https://nordicdental.se,4.7,42',
      'Apex Auto Repair,Automotive,Stockholm,Kungsgatan 9,+468999000,no website,4.2,15',
      'Nordic Dental Clinic,Dental,Stockholm,Sveavagen 12,+468123456,https://nordicdental.se,4.7,42',
      ',Plumbing,Stockholm,Birger Jarlsgatan 5,,https://broken,4.0,3',
    ].join('\n');

    const base64 = Buffer.from(csvContent, 'utf-8').toString('base64');
    const preview = buildImportPreview(db, 'geoleads.csv', base64);

    assert.equal(preview.fileType, 'csv');
    assert.equal(preview.stats.detected, 4);
    assert.equal(preview.stats.valid, 2);
    assert.equal(preview.stats.duplicates, 1);
    assert.equal(preview.stats.errors, 1);

    const commit = commitImportToSqlite(db, preview);
    assert.equal(commit.imported, 2);
    assert.equal(commit.duplicates, 1);
    assert.equal(commit.errors, 1);

    // Reopen SQLite DB from disk to verify persistence
    const dbPath = process.env.BUILDLY_DB_PATH!;
    closeDb();
    process.env.BUILDLY_DB_PATH = dbPath;
    const reopened = getDb();

    const dashboard = getDashboardData(reopened);
    assert.equal(dashboard.kpis.totalCompanies, 2);
    assert.equal(dashboard.kpis.activeBusinesses, 2);
    assert.equal(dashboard.kpis.withoutWebsite, 1);

    const searchRes = queryBusinesses(reopened, { search: 'Nordic' });
    assert.equal(searchRes.length, 1);
    assert.equal(searchRes[0].name, 'Nordic Dental Clinic');

    const market = queryMarketIntelligence(reopened);
    assert.equal(market.byCategory.length, 2);
  }),
);

test('SSRF protection blocks localhost and private IP ranges during website audit', async () => {
  await assert.rejects(() => validatePublicHttpUrl('http://localhost:3000'), /Localhost/);
  await assert.rejects(() => validatePublicHttpUrl('http://127.0.0.1/admin'), /Private or loopback/);
  await assert.rejects(() => validatePublicHttpUrl('http://169.254.169.254/latest/meta-data/'), /Private or loopback/);
  await assert.rejects(() => validatePublicHttpUrl('http://192.168.1.10'), /Private or loopback/);
});

test('evaluateHtmlAudit computes deterministic real score and detected issues from actual HTML', () => {
  const strong = evaluateHtmlAudit(
    'https://example.com',
    200,
    350,
    '<html><head><title>Example</title><meta name="description" content="desc"><meta name="viewport" content="width=device-width"></head><body><h1>Hello</h1></body></html>',
    60,
  );
  assert.equal(strong.auditScore, 100);
  assert.equal(strong.isWeak, false);
  assert.equal(strong.issues.length, 0);

  const weak = evaluateHtmlAudit('http://example.com', 200, 3200, '<html><body>Plain page</body></html>', 60);
  assert.equal(weak.isWeak, true);
  assert.ok(weak.auditScore < 60);
  assert.ok(weak.issues.includes('Site is not served over HTTPS'));
  assert.ok(weak.issues.includes('Missing mobile viewport meta tag'));
});

test(
  'AI analysis throws API_KEY_MISSING when key is absent instead of returning fake outputs',
  withTempDb(async (db) => {
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const now = new Date().toISOString();
      const info = db
        .prepare(
          `INSERT INTO businesses (name, category, city, address, website_status, activity_status, source, source_date, created_at, updated_at)
           VALUES ('Test Co', 'Retail', 'Berlin', 'Main St 1', 'confirmed_absent', 'active', 'Manual', ?, ?, ?)`,
        )
        .run(now, now, now);

      await assert.rejects(
        () => runRealAiAnalysis(db, Number(info.lastInsertRowid), 'gemini'),
        (err: unknown) => (err as { code?: string }).code === 'API_KEY_MISSING',
      );
    } finally {
      if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    }
  }),
);

test('validateAiAnalysisJson rejects malformed AI payloads and accepts valid structured responses', () => {
  assert.throws(() => validateAiAnalysisJson({ lead_score: 150 }), /invalid lead_score/);
  const valid = validateAiAnalysisJson({
    lead_score: 78,
    summary: 'Verified active company without HTTPS.',
    website_assessment: 'HTTP only, missing viewport.',
    opportunities: ['Enable HTTPS', 'Add mobile responsive layout'],
    recommended_offer: 'Website modernization package',
    data_gaps: ['Email: Unknown / Not Verified'],
    confidence_note: 'Based on HTTP audit only.',
  });
  assert.equal(valid.lead_score, 78);
});

import http from 'node:http';
import {
  buildSearchQuery,
  checkIntegrationStatus,
  getPlatformLabel,
  startSearchBatch,
  stopWaitingOnJob,
} from '../../server/geoleadscraper';
import { importGeoLeadScraperRecords } from '../../server/importer';
import { setSetting } from '../../server/queries';

test('exportBusinessesToCsv and computeDonutSegments format real records without mocks', () => {
  const csv = exportBusinessesToCsv([]);
  assert.ok(csv.startsWith('ID,Company Name,Category'));

  const emptySegments = computeDonutSegments(
    [
      { status: 'verified_ok', label: 'Verified OK', count: 0, percentage: 0, color: '#22C55E' },
    ],
    44,
  );
  assert.equal(emptySegments.length, 0);
});

test('GeoLeadScraper platform labels and search query builder work cleanly', () => {
  assert.equal(getPlatformLabel('google_maps'), 'Google Maps');
  assert.equal(getPlatformLabel('yandex_maps'), 'Yandex Maps');
  assert.equal(getPlatformLabel('gis'), '2GIS');
  assert.equal(buildSearchQuery('Барбершопы', 'Гомель'), 'Барбершопы, Гомель');
  assert.equal(buildSearchQuery('Barbershops', 'Gomel, Belarus'), 'Barbershops in Gomel, Belarus');
});

test(
  'importGeoLeadScraperRecords persists extended fields and deduplicates by place_id on re-import',
  withTempDb((db) => {
    const sample = [
      {
        place_id: 'ChIJ_GOMEL_1',
        title: 'Barber Craft Gomel',
        categories: 'Барбершопы',
        address: 'Sovetskaya St 10',
        municipality: 'Гомель',
        phone: '+375291112233',
        website: '',
        rating: 4.9,
        review_count: 58,
        opening_hours: '09:00-21:00',
        latitude: 52.4345,
        longitude: 30.9754,
        maps_url: 'https://www.google.com/maps/place/123',
      },
    ];

    const first = importGeoLeadScraperRecords(db, sample, {
      source: 'GeoLeadScraper (Google Maps)',
      city: 'Гомель',
      category: 'Барбершопы',
    });
    assert.equal(first.imported, 1);
    assert.equal(first.duplicates, 0);

    const second = importGeoLeadScraperRecords(db, sample, {
      source: 'GeoLeadScraper (Google Maps)',
      city: 'Гомель',
      category: 'Барбершопы',
    });
    assert.equal(second.imported, 0);
    assert.equal(second.duplicates, 1);

    const rows = queryBusinesses(db, {});
    assert.equal(rows.length, 1);
    assert.equal(rows[0].opening_hours, '09:00-21:00');
    assert.equal(rows[0].place_id, 'ChIJ_GOMEL_1');
    assert.equal(rows[0].website_status, 'confirmed_absent');
  }),
);

test(
  'checkIntegrationStatus detects disconnected GeoLeadScraper backend and valid MCP stdio tools',
  withTempDb(async (db) => {
    setSetting(db, 'geoleadscraper_backend_url', 'http://127.0.0.1:59999');
    const status = await checkIntegrationStatus(db);
    const expressComp = status.components.find((c) => c.id === 'express_backend');
    const sqliteComp = status.components.find((c) => c.id === 'sqlite');
    const geoComp = status.components.find((c) => c.id === 'geoleadscraper_backend');
    const mcpComp = status.components.find((c) => c.id === 'mcp_connection');
    const extComp = status.components.find((c) => c.id === 'geoleadscraper_extension');

    assert.equal(expressComp?.status, 'connected');
    assert.equal(sqliteComp?.status, 'connected');
    assert.equal(geoComp?.status, 'disconnected');
    assert.equal(mcpComp?.status, 'connected');
    assert.equal(extComp?.status, 'disconnected');
  }),
);

test(
  'End-to-end MCP collect_maps -> Extension job claim -> SQLite import & deduplication over GeoLeadScraper protocol',
  withTempDb(async (db) => {
    // Spin up an isolated local HTTP server speaking the exact GeoLeadScraper AppController/JobsController schema
    const jobs = new Map<string, Record<string, unknown>>();
    const srv = http.createServer((req, res) => {
      const url = req.url || '/';
      if (req.method === 'GET' && url === '/') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', service: 'geoleadscraper-api' }));
        return;
      }
      if (req.method === 'POST' && url === '/v1/jobs') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          const parsed = JSON.parse(body || '{}');
          const id = `job-${Date.now()}`;
          const job: {
            id: string;
            platform: unknown;
            query: unknown;
            limit: number;
            extractContacts: boolean;
            status: string;
            results: number;
            data: Array<Record<string, unknown>>;
            createdAt: number;
            updatedAt: number;
          } = {
            id,
            platform: parsed.platform,
            query: parsed.query,
            limit: parsed.limit || 200,
            extractContacts: !!parsed.extractContacts,
            status: 'pending',
            results: 0,
            data: [],
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          jobs.set(id, job);
          // Simulate Chrome Extension claiming /v1/jobs/next and submitting results via POST /v1/jobs/:id/results
          setTimeout(() => {
            job.status = 'running';
            job.updatedAt = Date.now();
            setTimeout(() => {
              job.status = 'done';
              job.data = [
                {
                  place_id: 'EXT_GOMEL_BARBER_1',
                  title: 'Boroda Barber Gomel',
                  categories: 'Барбершопы',
                  address: 'ул. Советская 28, Гомель',
                  municipality: 'Гомель',
                  phone: '+375 29 555-01-99',
                  website: '',
                  rating: 4.8,
                  review_count: 87,
                  opening_hours: '10:00-21:00',
                  latitude: 52.431,
                  longitude: 31.005,
                },
              ];
              job.results = 1;
              job.updatedAt = Date.now();
            }, 300);
          }, 300);
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(job));
        });
        return;
      }
      if (req.method === 'GET' && url === '/v1/jobs') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([...jobs.values()]));
        return;
      }
      if (req.method === 'GET' && url.startsWith('/v1/jobs/')) {
        const id = url.split('/').pop()!;
        const j = jobs.get(id);
        if (!j) {
          res.writeHead(404);
          res.end('{}');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(j));
        return;
      }
      res.writeHead(404);
      res.end('{}');
    });

    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    const addr = srv.address() as { port: number };
    const testBackendUrl = `http://127.0.0.1:${addr.port}`;

    try {
      setSetting(db, 'geoleadscraper_backend_url', testBackendUrl);
      const { jobs: created } = startSearchBatch(db, {
        city: 'Гомель',
        categories: ['Барбершопы'],
        platform: 'google_maps',
        limit: 20,
        options: {
          enrichMissingContacts: false,
          runWebsiteAudit: false,
          runAiAnalysis: false,
          updateLeadScores: false,
        },
      });
      assert.equal(created.length, 1);

      // Wait for real MCP collect_maps loop + SQLite import to finish
      let finalRow: { status: string; imported_count: number; found_count: number } | undefined;
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 400));
        finalRow = db
          .prepare('SELECT status, imported_count, found_count FROM search_jobs WHERE id = ?')
          .get(created[0].id) as typeof finalRow;
        if (finalRow && ['completed', 'partially_completed', 'failed'].includes(finalRow.status)) {
          break;
        }
      }
      assert.equal(finalRow?.status, 'completed');
      assert.equal(finalRow?.found_count, 1);
      assert.equal(finalRow?.imported_count, 1);

      const savedBusinesses = queryBusinesses(db, { search: 'Boroda' });
      assert.equal(savedBusinesses.length, 1);
      assert.equal(savedBusinesses[0].city, 'Гомель');
      assert.equal(savedBusinesses[0].place_id, 'EXT_GOMEL_BARBER_1');

      // Also verify stopWaitingOnJob returns false on already finished job
      assert.equal(stopWaitingOnJob(db, created[0].id), false);
    } finally {
      srv.close();
    }
  }),
);

