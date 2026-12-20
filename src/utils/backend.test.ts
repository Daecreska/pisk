import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { closeDb, getDb } from '../../server/db';
import { buildImportPreview, commitImportToSqlite } from '../../server/importer';
import {
  evaluateHtmlAudit,
  extractContactsFromHtml,
  fetchWithSsrfRedirectGuard,
  validatePublicHttpUrl,
} from '../../server/auditor';
import {
  getProviderAvailability,
  runRealAiAnalysis,
  validateAiAnalysisJson,
} from '../../server/aiAnalyzer';
import { getDashboardData, queryBusinesses, queryMarketIntelligence } from '../../server/queries';
import {
  encryptValue,
  getSecret,
  getSecretStatus,
  listSecretsStatus,
  setEncryptedSecret,
  validateSecretFormat,
  verifySecretConnection,
} from '../../server/secrets';
import { computeBusinessScore, recalculateBusinessScore } from '../../server/scoring';
import { enqueueTask, processSingleQueuedTask } from '../../server/worker';
import {
  buildBusinessesXlsxBuffer,
  buildDatabasePdfBuffer,
  buildSingleBusinessPdfBuffer,
} from '../../server/exporter';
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
    '<html><head><title>Example</title><meta name="description" content="desc"><meta name="viewport" content="width=device-width"></head><body><h1>Hello</h1><form><input name="email" /></form></body></html>',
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

test('exportBusinessesToCsv and computeDonutSegments format real records without mocks and neutralize CSV formulas', () => {
  const emptyCsv = exportBusinessesToCsv([]);
  assert.ok(emptyCsv.startsWith('\uFEFFID,Company Name,Category'));

  const csv = exportBusinessesToCsv([
    {
      id: 1,
      name: '=cmd|"/C calc"!A0',
      category: '@SUM(A1:A2)',
      city: 'Гомель',
      address: 'ул. Советская 1',
      phone: '+375291112233',
      email: 'info@example.by',
      website: 'https://example.by',
      website_status: 'verified_ok',
      activity_status: 'active',
      rating: 4.8,
      reviews_count: 10,
      source: 'Test',
      source_date: '2026-01-01',
      audit_score: 90,
      lead_score: 70,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    },
  ]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"\'=cmd|""/C calc""!A0"'));
  assert.ok(csv.includes("'@SUM(A1:A2)"));
  assert.ok(csv.includes("'+375291112233"));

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

test(
  'AES-256-GCM secret encryption stores ciphertext, masks hints, and decrypts accurately',
  withTempDb((db) => {
    const tmpKeyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'buildly-key-'));
    const prevKeyPath = process.env.BUILDLY_MASTER_KEY_PATH;
    process.env.BUILDLY_MASTER_KEY_PATH = path.join(tmpKeyDir, '.master.key');
    try {
      const plaintext = 'gsk_super_secret_token_987654';
      const status = setEncryptedSecret(db, 'GROQ_API_KEY', plaintext);
      assert.equal(status.configured, true);
      assert.equal(status.source, 'ui');
      assert.notEqual(status.masked, plaintext);
      assert.ok(status.masked.includes('...'));

      const decrypted = getSecret(db, 'GROQ_API_KEY');
      assert.equal(decrypted, plaintext);

      const list = listSecretsStatus(db);
      const groqItem = list.find((s) => s.keyName === 'GROQ_API_KEY');
      assert.ok(groqItem);
      assert.equal(groqItem.configured, true);
      assert.notEqual(groqItem.masked, plaintext);
    } finally {
      if (prevKeyPath === undefined) delete process.env.BUILDLY_MASTER_KEY_PATH;
      else process.env.BUILDLY_MASTER_KEY_PATH = prevKeyPath;
      fs.rmSync(tmpKeyDir, { recursive: true, force: true });
    }
  }),
);

test(
  'Programmatic 100-pt Lead Scoring differentiates Priority A/B/C, preserves missing-website companies as active/unverified, and zeros closed_confirmed',
  withTempDb((db) => {
    const now = new Date().toISOString();
    const insertBiz = db.prepare(`
      INSERT INTO businesses (
        name, category, city, address, phone, email, website,
        website_status, activity_status, rating, reviews_count, opening_hours,
        permanently_closed, source, source_date, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Test', ?, ?, ?)
    `);

    const aRes = insertBiz.run(
      'Top Barber Studio',
      'Барбершопы',
      'Гомель',
      'ул. Советская 15',
      '+375291112233',
      'info@topbarber.by',
      null,
      'confirmed_absent',
      'not_verified',
      4.9,
      125,
      '09:00-21:00',
      0,
      now,
      now,
      now,
    );
    const aBreakdown = recalculateBusinessScore(db, Number(aRes.lastInsertRowid));
    assert.ok(aBreakdown.totalScore >= 75, `Expected Priority A >= 75, got ${aBreakdown.totalScore}`);
    assert.equal(aBreakdown.priorityTier, 'A');
    assert.notEqual(aBreakdown.activity.status, 'closed_confirmed');

    const cRes = insertBiz.run(
      'Basic Local Shop',
      'Магазины',
      'Гомель',
      'Unknown',
      null,
      null,
      'https://basicshop.example',
      'verified_ok',
      'not_verified',
      null,
      0,
      null,
      0,
      now,
      now,
      now,
    );
    db.prepare(`
      INSERT INTO website_audits (
        business_id, url_checked, reachable, http_status, response_time_ms,
        is_https, has_viewport_meta, has_contact_form, has_online_booking,
        audit_score, is_weak, issues_json, checked_at
      ) VALUES (?, 'https://basicshop.example', 1, 200, 300, 1, 1, 1, 1, 95, 0, '[]', ?)
    `).run(Number(cRes.lastInsertRowid), now);
    const cBreakdown = recalculateBusinessScore(db, Number(cRes.lastInsertRowid));
    assert.ok(cBreakdown.totalScore < 55, `Expected Priority C < 55, got ${cBreakdown.totalScore}`);
    assert.equal(cBreakdown.priorityTier, 'C');

    const closedRes = insertBiz.run(
      'Old Closed Place',
      'Кафе',
      'Гомель',
      'ул. Ленина 2',
      '+375290000000',
      null,
      null,
      'confirmed_absent',
      'closed_confirmed',
      4.5,
      50,
      null,
      1,
      now,
      now,
      now,
    );
    const closedBreakdown = recalculateBusinessScore(db, Number(closedRes.lastInsertRowid));
    assert.equal(closedBreakdown.totalScore, 0);
    assert.equal(closedBreakdown.priorityTier, null);
    assert.equal(closedBreakdown.activity.status, 'closed_confirmed');
  }),
);

test('SSRF redirect guard blocks 302 redirects targeting localhost / private IPs', async () => {
  const srv = http.createServer((_req, res) => {
    res.writeHead(302, { Location: 'http://127.0.0.1:3000/secret' });
    res.end();
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  const addr = srv.address() as { port: number };
  const startUrl = `http://127.0.0.1:${addr.port}/start`;

  try {
    await assert.rejects(
      () =>
        fetchWithSsrfRedirectGuard(startUrl, { timeoutMs: 3000, maxRedirects: 5 }, async (candidate) => {
          const parsed = new URL(candidate);
          // Permit initial local test server hop ONLY, enforce strict public validation on any redirect
          if (parsed.port === String(addr.port)) {
            return parsed;
          }
          return validatePublicHttpUrl(candidate);
        }),
      /Private or loopback/,
    );
  } finally {
    srv.close();
  }
});

test('Website Analyzer 2.0 parses forms, tel/mailto links, messengers, booking widgets, copyright, SPA shell, and contacts', () => {
  const richHtml = `
    <html>
      <head>
        <title>Barber Studio Pro</title>
        <meta name="description" content="Best haircuts" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </head>
      <body>
        <h1>Barber Studio</h1>
        <form action="/book"><input name="phone" /></form>
        <a href="tel:+375291234567">Call</a>
        <a href="mailto:hello@barberpro.by">Email</a>
        <a href="https://t.me/barberpro_gomel">Telegram</a>
        <script src="https://w12345.yclients.com/widget.js"></script>
        <footer>© 2025 Barber Studio</footer>
      </body>
    </html>
  `;
  const richAudit = evaluateHtmlAudit('https://barberpro.by', 200, 420, richHtml, 60);
  assert.equal(richAudit.hasContactForm, true);
  assert.equal(richAudit.hasPhoneLink, true);
  assert.equal(richAudit.hasEmailLink, true);
  assert.equal(richAudit.hasMessengers, true);
  assert.equal(richAudit.hasOnlineBooking, true);
  assert.ok(richAudit.bookingProviders.includes('YCLIENTS'));
  assert.equal(richAudit.copyrightYear, 2025);
  assert.equal(richAudit.isSpaShell, false);

  const contacts = extractContactsFromHtml(richHtml);
  assert.ok(contacts.emails.includes('hello@barberpro.by'));
  assert.ok(contacts.phones.some((p) => p.includes('375291234567')));
  assert.ok(contacts.socials.some((s) => s.includes('t.me/barberpro_gomel')));

  const spaHtml = `
    <!doctype html>
    <html><head><title>SPA</title></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>
  `;
  const spaAudit = evaluateHtmlAudit('https://spa.example', 200, 300, spaHtml, 60);
  assert.equal(spaAudit.isSpaShell, true);
});

test(
  'AI auto failover puts 429 provider on cooldown, falls back to secondary provider, and preserves programmatic lead_score',
  withTempDb(async (db) => {
    const tmpKeyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'buildly-ai-key-'));
    const prevKeyPath = process.env.BUILDLY_MASTER_KEY_PATH;
    process.env.BUILDLY_MASTER_KEY_PATH = path.join(tmpKeyDir, '.master.key');

    // Mock local Ollama server returning strict structured JSON
    const ollamaSrv = http.createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/api/chat') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            message: {
              content: JSON.stringify({
                lead_score: 12, // Deliberately different from deterministic score to test preservation
                summary: 'Реальная компания без сайта с высоким рейтингом.',
                business_status_assessment: 'Активна по отзывам и контактам.',
                website_assessment: 'Сайт отсутствует.',
                problems: [{ title: 'Нет сайта', evidence: 'website_status = confirmed_absent' }],
                opportunities: ['Создать лендинг с онлайн-записью'],
                recommended_service: 'Сайт + онлайн-запись',
                recommended_offer: 'Разработка сайта под ключ за 7 дней.',
                reasoning: 'Высокий рейтинг при отсутствии сайта.',
                data_gaps: ['Email: Unknown / Not Verified'],
                confidence_level: 'high',
                confidence_note: 'Основано на данных SQLite.',
              }),
            },
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => ollamaSrv.listen(0, '127.0.0.1', () => resolve()));
    const ollamaAddr = ollamaSrv.address() as { port: number };
    const ollamaUrl = `http://127.0.0.1:${ollamaAddr.port}`;

    const origFetch = globalThis.fetch;
    let groqCalls = 0;

    try {
      setEncryptedSecret(db, 'GROQ_API_KEY', 'gsk_failover_test_123456');
      setEncryptedSecret(db, 'OLLAMA_BASE_URL', ollamaUrl);

      const now = new Date().toISOString();
      const bizInfo = db
        .prepare(`
          INSERT INTO businesses (
            name, category, city, address, phone, website, website_status,
            activity_status, rating, reviews_count, source, source_date, created_at, updated_at
          ) VALUES ('Auto Failover Barber', 'Барбершопы', 'Гомель', 'Советская 10', '+375291002030', NULL, 'confirmed_absent', 'active', 4.9, 60, 'Test', ?, ?, ?)
        `)
        .run(now, now, now);
      const bizId = Number(bizInfo.lastInsertRowid);
      const programmatic = recalculateBusinessScore(db, bizId);

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (urlStr.includes('api.groq.com')) {
          groqCalls++;
          return new Response('Rate limited', { status: 429 });
        }
        return origFetch(input, init);
      }) as typeof fetch;

      const first = await runRealAiAnalysis(db, bizId, 'auto');
      assert.equal(first.provider, 'ollama');
      assert.equal(groqCalls, 1);

      // Programmatic score must not be overwritten by AI's arbitrary number
      const bizRow = db.prepare('SELECT lead_score FROM businesses WHERE id = ?').get(bizId) as { lead_score: number };
      assert.equal(bizRow.lead_score, programmatic.totalScore);
      assert.equal(first.analysis.lead_score, programmatic.totalScore);

      // Second call in auto mode should skip groq during cooldown
      const second = await runRealAiAnalysis(db, bizId, 'auto');
      assert.equal(second.provider, 'ollama');
      assert.equal(groqCalls, 1);
    } finally {
      globalThis.fetch = origFetch;
      ollamaSrv.close();
      if (prevKeyPath === undefined) delete process.env.BUILDLY_MASTER_KEY_PATH;
      else process.env.BUILDLY_MASTER_KEY_PATH = prevKeyPath;
      fs.rmSync(tmpKeyDir, { recursive: true, force: true });
    }
  }),
);

test(
  'task_queue persists tasks in SQLite and processes recalculate_score cleanly',
  withTempDb(async (db) => {
    const now = new Date().toISOString();
    const info = db
      .prepare(`
        INSERT INTO businesses (
          name, category, city, address, phone, website_status, activity_status,
          rating, reviews_count, source, source_date, created_at, updated_at
        ) VALUES ('Queue Test Clinic', 'Стоматологии', 'Минск', 'Независимости 5', '+375291231231', 'confirmed_absent', 'active', 4.8, 40, 'Test', ?, ?, ?)
      `)
      .run(now, now, now);
    const bizId = Number(info.lastInsertRowid);

    const taskId = enqueueTask(db, 'recalculate_score', bizId);
    const pendingRow = db.prepare('SELECT status FROM task_queue WHERE id = ?').get(taskId) as { status: string };
    assert.equal(pendingRow.status, 'pending');

    const completedRow = await processSingleQueuedTask(db, taskId);
    assert.equal(completedRow.status, 'completed');
    assert.ok(completedRow.finished_at);

    const updatedBiz = db.prepare('SELECT lead_score, priority_tier FROM businesses WHERE id = ?').get(bizId) as {
      lead_score: number | null;
      priority_tier: string | null;
    };
    assert.ok(typeof updatedBiz.lead_score === 'number' && updatedBiz.lead_score > 0);
    assert.ok(updatedBiz.priority_tier === 'A' || updatedBiz.priority_tier === 'B' || updatedBiz.priority_tier === 'C');
  }),
);

test(
  'XLSX and Cyrillic PDF exporters generate valid binary buffers with Russian company data',
  withTempDb(async (db) => {
    const now = new Date().toISOString();
    const info = db
      .prepare(`
        INSERT INTO businesses (
          name, category, city, address, phone, website_status, activity_status,
          rating, reviews_count, source, source_date, created_at, updated_at
        ) VALUES ('Салон Красоты Восход', 'Салоны красоты', 'Гомель', 'ул. Победы 12', '+375295551122', 'confirmed_absent', 'active', 4.7, 32, 'Test', ?, ?, ?)
      `)
      .run(now, now, now);
    const bizId = Number(info.lastInsertRowid);
    recalculateBusinessScore(db, bizId);

    const rows = queryBusinesses(db, {});
    const xlsxBuf = buildBusinessesXlsxBuffer(rows);
    assert.equal(xlsxBuf.subarray(0, 2).toString('utf-8'), 'PK');
    const wb = XLSX.read(xlsxBuf, { type: 'buffer' });
    const parsedRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[wb.SheetNames[0]]);
    assert.equal(parsedRows.length, 1);
    assert.equal(parsedRows[0]['Company Name'], 'Салон Красоты Восход');
    assert.equal(parsedRows[0]['City'], 'Гомель');

    const dbPdf = await buildDatabasePdfBuffer(db, rows);
    assert.equal(dbPdf.subarray(0, 5).toString('utf-8'), '%PDF-');
    assert.ok(dbPdf.length > 1500);

    const singlePdf = await buildSingleBusinessPdfBuffer(db, bizId);
    assert.equal(singlePdf.subarray(0, 5).toString('utf-8'), '%PDF-');
    assert.ok(singlePdf.length > 1500);
  }),
);

test(
  'Secret validation rejects Cyrillic/spaces/placeholders/SSRF webhooks, filters legacy garbage in DB, and checks live keys',
  withTempDb(async (db) => {
    const tmpKeyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'buildly-sec-val-'));
    const prevKeyPath = process.env.BUILDLY_MASTER_KEY_PATH;
    process.env.BUILDLY_MASTER_KEY_PATH = path.join(tmpKeyDir, '.master.key');
    const origFetch = globalThis.fetch;

    try {
      await assert.rejects(() => validateSecretFormat('GEMINI_API_KEY', 'фывыв'), /ASCII/);
      await assert.rejects(() => validateSecretFormat('GROQ_API_KEY', 'gsk_with space 1234567890'), /ASCII/);
      await assert.rejects(() => validateSecretFormat('GEMINI_API_KEY', 'MY_GEMINI_API_KEY'), /плейсхолдера/);
      await assert.rejects(() => validateSecretFormat('GEMINI_API_KEY', 'bad-prefix-key-1234567890'), /AIza/);
      const aqDummy = 'AQ.FakeSyntheticTestKey_0123456789abcdef';
      assert.equal(await validateSecretFormat('GEMINI_API_KEY', aqDummy), aqDummy);
      await assert.rejects(
        () => validateSecretFormat('OUTBOUND_WEBHOOK_URL', 'http://127.0.0.1:9000/hook'),
        /Private or loopback/,
      );

      // Simulate legacy invalid garbage already written to encrypted_secrets
      const badEnc = encryptValue('фывыв');
      db.prepare(`
        INSERT INTO encrypted_secrets (key_name, encrypted_value, iv, auth_tag, hint, updated_at)
        VALUES ('GEMINI_API_KEY', ?, ?, ?, 'фы...ыв', ?)
      `).run(badEnc.encryptedValue, badEnc.iv, badEnc.authTag, new Date().toISOString());

      assert.equal(getSecret(db, 'GEMINI_API_KEY'), null);
      assert.equal(getSecretStatus(db, 'GEMINI_API_KEY').configured, false);

      // Live key check should reject 401 and accept 200
      globalThis.fetch = (async () => new Response('Unauthorized', { status: 401 })) as typeof fetch;
      await assert.rejects(
        () => verifySecretConnection('GROQ_API_KEY', 'gsk_invalid_live_token_123456'),
        /HTTP 401/,
      );

      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
      const verified = await verifySecretConnection('GROQ_API_KEY', 'gsk_valid_live_token_1234567');
      assert.equal(verified, 'gsk_valid_live_token_1234567');
    } finally {
      globalThis.fetch = origFetch;
      if (prevKeyPath === undefined) delete process.env.BUILDLY_MASTER_KEY_PATH;
      else process.env.BUILDLY_MASTER_KEY_PATH = prevKeyPath;
      fs.rmSync(tmpKeyDir, { recursive: true, force: true });
    }
  }),
);

test(
  'CRM records and crm_interactions with crm_id and outcome persist without SQLite column errors',
  withTempDb((db) => {
    const now = new Date().toISOString();
    const bizInfo = db
      .prepare(`
        INSERT INTO businesses (
          name, category, city, address, website_status, activity_status, source, source_date, created_at, updated_at
        ) VALUES ('CRM Test Clinic', 'Стоматологии', 'Минск', 'ул. Ленина 10', 'confirmed_absent', 'active', 'Test', ?, ?, ?)
      `)
      .run(now, now, now);
    const businessId = Number(bizInfo.lastInsertRowid);

    db.prepare(`
      INSERT INTO crm_records (business_id, stage, notes, offer_text, follow_up_date, updated_at)
      VALUES (?, 'New', 'Initial call', '', NULL, ?)
    `).run(businessId, now);
    const crmRow = db.prepare('SELECT id FROM crm_records WHERE business_id = ?').get(businessId) as { id: number };

    db.prepare(`
      INSERT INTO crm_interactions (crm_id, business_id, channel, direction, summary, outcome, created_at)
      VALUES (?, ?, 'telegram', 'outbound', 'Sent proposal', 'Callback scheduled', ?)
    `).run(crmRow.id, businessId, now);

    const interaction = db
      .prepare('SELECT crm_id, outcome FROM crm_interactions WHERE business_id = ?')
      .get(businessId) as { crm_id: number; outcome: string };
    assert.equal(interaction.crm_id, crmRow.id);
    assert.equal(interaction.outcome, 'Callback scheduled');
  }),
);

test(
  'getProviderAvailability reports ollamaConfigured=false unless OLLAMA_BASE_URL is explicitly configured',
  withTempDb((db) => {
    const tmpKeyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'buildly-ollama-'));
    const prevKeyPath = process.env.BUILDLY_MASTER_KEY_PATH;
    const prevOllama = process.env.OLLAMA_BASE_URL;
    process.env.BUILDLY_MASTER_KEY_PATH = path.join(tmpKeyDir, '.master.key');
    delete process.env.OLLAMA_BASE_URL;

    try {
      const initial = getProviderAvailability(db);
      assert.equal(initial.ollamaConfigured, false);
      assert.equal(initial.ollamaBaseUrl, 'http://localhost:11434');

      setEncryptedSecret(db, 'OLLAMA_BASE_URL', 'http://127.0.0.1:11434/');
      const configured = getProviderAvailability(db);
      assert.equal(configured.ollamaConfigured, true);
      assert.equal(configured.ollamaBaseUrl, 'http://127.0.0.1:11434');
    } finally {
      if (prevOllama === undefined) delete process.env.OLLAMA_BASE_URL;
      else process.env.OLLAMA_BASE_URL = prevOllama;
      if (prevKeyPath === undefined) delete process.env.BUILDLY_MASTER_KEY_PATH;
      else process.env.BUILDLY_MASTER_KEY_PATH = prevKeyPath;
      fs.rmSync(tmpKeyDir, { recursive: true, force: true });
    }
  }),
);

import { mergeAndImportLeads } from '../../server/leadEngine/deduplicator';
import { parseChatArchiveContent } from '../../server/leadEngine/adapters/chatImportAdapter';
import { getRuntimeDiagnostics } from '../../server/leadEngine/runtimeDiagnostics';
import { MultiSourceEngine } from '../../server/leadEngine/queueManager';
import { isVerifiedWebsiteCardSource } from '../../server/importer';
import { sendWebhookEvent } from '../../server/worker';
import type { LeadRecord } from '../../server/leadEngine/types';

test(
  'deduplicator preserves existing field provenance, syncs missing fields in-memory, and keeps non-verified sources as not_verified',
  withTempDb((db) => {
    const now = new Date().toISOString();
    const first: LeadRecord = {
      source: 'openstreetmap',
      source_record_id: 'osm-node-1',
      source_url: 'https://www.openstreetmap.org/node/1',
      name: 'Studio Sever',
      business_type: 'Салоны красоты',
      description: null,
      country: 'BY',
      city: 'Гомель',
      address: 'ул. Советская 10',
      latitude: 52.43,
      longitude: 30.97,
      phone: '+375291112233',
      email: null,
      website: null,
      social_links: [],
      rating: null,
      review_count: null,
      opening_hours: '09:00-20:00',
      seller_type: 'Business Listing',
      listing_type: 'organization',
      discovered_at: now,
      last_seen_at: now,
      verification_status: 'not_verified',
      field_provenance: {
        name: 'openstreetmap',
        phone: 'openstreetmap',
      },
    };
    const res1 = mergeAndImportLeads(db, null, [first]);
    assert.equal(res1.imported, 1);

    const row1 = db.prepare('SELECT website_status, field_provenance_json FROM businesses WHERE id = ?').get(res1.touchedBusinessIds[0]) as {
      website_status: string;
      field_provenance_json: string;
    };
    assert.equal(row1.website_status, 'not_verified');

    const second: LeadRecord = {
      source: 'google_maps',
      source_record_id: 'gmap-1',
      source_url: 'https://maps.google.com/?cid=1',
      name: 'Studio Sever',
      business_type: 'Салоны красоты',
      description: 'Beauty salon',
      country: 'BY',
      city: 'Гомель',
      address: 'ул. Советская 10',
      latitude: 52.43,
      longitude: 30.97,
      phone: '+375291112233',
      email: 'hello@sever.by',
      website: null,
      social_links: [],
      rating: 4.9,
      review_count: 64,
      opening_hours: '09:00-21:00',
      seller_type: 'Business Listing',
      listing_type: 'organization',
      discovered_at: now,
      last_seen_at: now,
      verification_status: 'verified',
      field_provenance: {
        name: 'google_maps',
        phone: 'google_maps',
        email: 'google_maps',
      },
    };
    const third: LeadRecord = {
      ...second,
      source: 'vk',
      source_record_id: 'vk-1',
      rating: 3.1,
      review_count: 5,
      email: 'other@vk.example',
      field_provenance: { email: 'vk' },
    };
    const res2 = mergeAndImportLeads(db, null, [second, third]);
    assert.equal(res2.imported, 0);
    assert.equal(res2.duplicates, 2);

    const merged = db.prepare('SELECT phone, email, rating, reviews_count, field_provenance_json FROM businesses WHERE id = ?').get(res1.touchedBusinessIds[0]) as {
      phone: string;
      email: string;
      rating: number;
      reviews_count: number;
      field_provenance_json: string;
    };
    const prov = JSON.parse(merged.field_provenance_json) as Record<string, string>;
    assert.equal(prov.phone, 'openstreetmap');
    assert.equal(prov.email, 'google_maps');
    assert.equal(merged.email, 'hello@sever.by');
    assert.equal(merged.rating, 4.9);
    assert.equal(merged.reviews_count, 64);
  }),
);

test(
  'importer strips UTF-8 BOM, detects semicolon CSV delimiter, and treats missing website according to source reliability',
  withTempDb((db) => {
    assert.equal(isVerifiedWebsiteCardSource('google_maps'), true);
    assert.equal(isVerifiedWebsiteCardSource('GeoLeadScraper (2GIS)'), true);
    assert.equal(isVerifiedWebsiteCardSource('yandex_maps'), true);
    assert.equal(isVerifiedWebsiteCardSource('overpass_osm'), false);
    assert.equal(isVerifiedWebsiteCardSource('serper_maps'), false);
    assert.equal(isVerifiedWebsiteCardSource('foursquare'), false);

    const ruCsv = '\uFEFFНазвание;Категория;Город;Адрес;Телефон;Сайт\nСалон Ромашка;Салоны красоты;Гомель;ул. Ленина 5;+375291234567;\n';
    const b64 = Buffer.from(ruCsv, 'utf-8').toString('base64');
    const preview = buildImportPreview(db, 'ru_leads.csv', b64, undefined, 'Manual CSV');
    assert.equal(preview.stats.detected, 1);
    assert.equal(preview.stats.valid, 1);
    assert.equal(preview.rows[0].normalized.name, 'Салон Ромашка');
    assert.equal(preview.rows[0].normalized.city, 'Гомель');
    assert.equal(preview.rows[0].normalized.website_status, 'not_verified');

    const osmRes = importGeoLeadScraperRecords(
      db,
      [{ title: 'OSM Coffee', categories: 'Кафе', municipality: 'Минск', website: '' }],
      { source: 'overpass_osm', city: 'Минск', category: 'Кафе' },
    );
    assert.equal(osmRes.imported, 1);
    const osmRow = queryBusinesses(db, { search: 'OSM Coffee' })[0];
    assert.equal(osmRow.website_status, 'not_verified');

    const gmapRes = importGeoLeadScraperRecords(
      db,
      [{ title: 'GMaps Coffee', categories: 'Кафе', municipality: 'Минск', website: '' }],
      { source: 'GeoLeadScraper (Google Maps)', city: 'Минск', category: 'Кафе' },
    );
    assert.equal(gmapRes.imported, 1);
    const gmapRow = queryBusinesses(db, { search: 'GMaps Coffee' })[0];
    assert.equal(gmapRow.website_status, 'confirmed_absent');
  }),
);

test(
  'new multi-source secret keys persist encrypted and appear in runtime diagnostics',
  withTempDb(async (db) => {
    const tmpKeyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'buildly-ms-keys-'));
    const prevKeyPath = process.env.BUILDLY_MASTER_KEY_PATH;
    process.env.BUILDLY_MASTER_KEY_PATH = path.join(tmpKeyDir, '.master.key');
    try {
      setEncryptedSecret(db, 'GOOGLE_PLACES_API_KEY', 'AIzaSyTestPlacesKey1234567890abcd');
      setEncryptedSecret(db, 'TWOGIS_API_KEY', 'twogis_test_key_1234567890');
      setEncryptedSecret(db, 'YANDEX_MAPS_API_KEY', 'yandex_test_key_1234567890');
      setEncryptedSecret(db, 'AVITO_CLIENT_ID', 'avito_client_id_123456');
      setEncryptedSecret(db, 'AVITO_CLIENT_SECRET', 'avito_client_secret_123456');
      setEncryptedSecret(db, 'VK_ACCESS_TOKEN', 'vk1_test_access_token_1234567890');

      const diag = await getRuntimeDiagnostics(db, true);
      assert.equal(diag.secretsStatus.googlePlacesConfigured, true);
      assert.equal(diag.secretsStatus.twoGisApiConfigured, true);
      assert.equal(diag.secretsStatus.yandexMapsApiConfigured, true);
      assert.equal(diag.secretsStatus.avitoApiConfigured, true);
      assert.equal(diag.secretsStatus.vkTokenConfigured, true);
    } finally {
      if (prevKeyPath === undefined) delete process.env.BUILDLY_MASTER_KEY_PATH;
      else process.env.BUILDLY_MASTER_KEY_PATH = prevKeyPath;
      fs.rmSync(tmpKeyDir, { recursive: true, force: true });
    }
  }),
);

test('chatImportAdapter parses Telegram JSON and WhatsApp TXT (narrow NBSP AM/PM) without extracting dates as phones', () => {
  const waText = [
    '12/05/2026, 9:41\u202fAM - Barber Pro: Привет! Наш телефон +375 29 555-44-33 и сайт https://barberpro.by',
    '2026-05-12 10:15 - AutoFix: Связаться: autofix@example.by',
  ].join('\n');
  const wa = parseChatArchiveContent('whatsapp_chat.txt', waText, 'whatsapp', 'Гомель', 'Услуги');
  assert.equal(wa.platform, 'whatsapp');
  assert.ok(wa.totalMessages >= 1);
  const barber = wa.leads.find((l) => l.name.includes('Barber Pro'));
  assert.ok(barber);
  assert.equal(barber.phone, '+375 29 555-44-33');
  assert.equal(barber.website, 'https://barberpro.by');

  const tgJson = JSON.stringify({
    name: 'Local Services',
    messages: [
      { id: 1, type: 'message', date: '2026-05-10T12:00:00', from: 'CleanHouse Minsk', text: 'Уборка квартир, 2026-05-10 12:00:00 info@cleanhouse.by' },
    ],
  });
  const tg = parseChatArchiveContent('result.json', tgJson, 'telegram', 'Минск', 'Клининг');
  assert.equal(tg.platform, 'telegram');
  assert.equal(tg.leads.length, 1);
  assert.equal(tg.leads[0].phone, null);
  assert.equal(tg.leads[0].email, 'info@cleanhouse.by');
});

test('evaluateHtmlAudit caps bare HTTPS page without conversion elements at 85/100', () => {
  const bare = evaluateHtmlAudit(
    'https://example.com',
    200,
    300,
    '<html><head><title>Bare</title><meta name="description" content="desc"><meta name="viewport" content="width=device-width"></head><body><h1>Hello</h1></body></html>',
    60,
  );
  assert.equal(bare.auditScore, 85);
  assert.equal(bare.hasContactForm, false);
  assert.equal(bare.hasMessengers, false);
  assert.equal(bare.hasOnlineBooking, false);
});

test(
  'worker blocks webhook redirects and keeps auto_ai_on_import disabled by default',
  withTempDb(async (db) => {
    const tmpKeyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'buildly-worker-sec-'));
    const prevKeyPath = process.env.BUILDLY_MASTER_KEY_PATH;
    process.env.BUILDLY_MASTER_KEY_PATH = path.join(tmpKeyDir, '.master.key');
    try {
      setEncryptedSecret(db, 'OUTBOUND_WEBHOOK_URL', 'http://127.0.0.1:9999/hook');
      await assert.rejects(
        () => sendWebhookEvent(db, 'test', { ok: true }),
        /Private or loopback/,
      );

      const now = new Date().toISOString();
      const bizRes = db
        .prepare(`
          INSERT INTO businesses (
            name, category, city, address, phone, email, website_status, activity_status,
            rating, reviews_count, source, source_date, created_at, updated_at
          ) VALUES ('NoAutoAi Barber', 'Барбершопы', 'Гомель', 'ул. Советская 1', '+375291234567', 'a@b.by', 'confirmed_absent', 'active', 4.9, 100, 'Test', ?, ?, ?)
        `)
        .run(now, now, now);
      const bizId = Number(bizRes.lastInsertRowid);
      setEncryptedSecret(db, 'GROQ_API_KEY', 'gsk_auto_cap_test_1234567890');

      const taskId = enqueueTask(db, 'auto_pipeline_on_new_business', bizId);
      const done = await processSingleQueuedTask(db, taskId);
      assert.equal(done.status, 'completed');

      const aiTasks = db
        .prepare("SELECT COUNT(*) AS cnt FROM task_queue WHERE task_type = 'ai_analyze' AND business_id = ?")
        .get(bizId) as { cnt: number };
      assert.equal(aiTasks.cnt, 0);
    } finally {
      if (prevKeyPath === undefined) delete process.env.BUILDLY_MASTER_KEY_PATH;
      else process.env.BUILDLY_MASTER_KEY_PATH = prevKeyPath;
      fs.rmSync(tmpKeyDir, { recursive: true, force: true });
    }
  }),
);

test(
  'MultiSourceEngine updateLeadScores recalculates scores without invoking AI analysis when runAiAnalysis=false',
  withTempDb(async (db) => {
    const engine = new MultiSourceEngine(db);
    await engine.initialize();
    try {
      const now = new Date().toISOString();
      const testAdapter = {
        sourceId: 'openstreetmap' as const,
        displayName: 'OSM Test Stub',
        license: 'ODbL',
        supportsProgress: false,
        supportsCancel: true,
        async initialize() {},
        async checkAvailability() {
          return {
            source: 'openstreetmap' as const,
            name: 'OSM Test Stub',
            status: 'connected' as const,
            mode: 'test',
            license: 'ODbL',
            supportsProgress: false,
            supportsCancel: true,
            detail: 'test',
            limitations: [],
          };
        },
        async startSearch(): Promise<LeadRecord[]> {
          return [
            {
              source: 'openstreetmap',
              source_record_id: 'osm-score-only-1',
              source_url: 'https://www.openstreetmap.org/node/999',
              name: 'ScoreOnly Studio',
              business_type: 'Салоны красоты',
              description: null,
              country: 'BY',
              city: 'Гомель',
              address: 'ул. Победы 1',
              latitude: 52.43,
              longitude: 30.97,
              phone: '+375291111111',
              email: null,
              website: null,
              social_links: [],
              rating: 4.7,
              review_count: 30,
              opening_hours: '09:00-20:00',
              seller_type: 'Business Listing',
              listing_type: 'organization',
              discovered_at: now,
              last_seen_at: now,
              verification_status: 'not_verified',
              field_provenance: { name: 'openstreetmap', phone: 'openstreetmap' },
            },
          ];
        },
        getProgress() {
          return null;
        },
        getResults() {
          return [];
        },
        async cancelSearch() {
          return true;
        },
        getErrors() {
          return [];
        },
      };

      const adaptersMap = (engine as unknown as { adapters: Map<string, unknown> }).adapters;
      adaptersMap.set('openstreetmap', testAdapter);

      const { batchId } = engine.createBatch({
        countries: ['BY'],
        cities: ['Гомель'],
        categories: ['Салоны красоты'],
        sources: ['openstreetmap'],
        perSourceLimit: 5,
        maxConcurrency: 1,
        options: {
          enrichMissingContacts: false,
          runWebsiteAudit: false,
          runAiAnalysis: false,
          updateLeadScores: true,
        },
      });

      let jobRow: { status: string; post_process_summary: string | null; imported_count: number } | undefined;
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 150));
        jobRow = db
          .prepare('SELECT status, post_process_summary, imported_count FROM source_jobs WHERE batch_id = ? LIMIT 1')
          .get(batchId) as typeof jobRow;
        if (jobRow && ['completed', 'partially_completed', 'failed', 'cancelled'].includes(jobRow.status)) {
          break;
        }
      }
      assert.equal(jobRow?.status, 'completed');
      assert.equal(jobRow?.imported_count, 1);
      assert.ok(jobRow?.post_process_summary?.includes('Scored: 1'));
      assert.ok(!jobRow?.post_process_summary?.includes('AI:'));

      const row = db
        .prepare('SELECT id, lead_score FROM businesses WHERE name = ?')
        .get('ScoreOnly Studio') as { id: number; lead_score: number | null };
      assert.ok(typeof row.lead_score === 'number' && row.lead_score > 0);

      const aiCount = (
        db.prepare('SELECT COUNT(*) AS cnt FROM ai_analyses WHERE business_id = ?').get(row.id) as { cnt: number }
      ).cnt;
      assert.equal(aiCount, 0);
    } finally {
      engine.shutdown();
    }
  }),
);

test('startServer exposes /api/search/sources, /api/settings auto-AI flags, /api/search/batches, /api/import/chat-archive, and exporters', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'leadhunter-srv-'));
  const prevDbPath = process.env.BUILDLY_DB_PATH;
  const prevEmbedded = process.env.LEADHUNTER_EMBEDDED;
  const prevEnv = process.env.NODE_ENV;
  process.env.BUILDLY_DB_PATH = path.join(tmpDir, 'srv.db');
  process.env.LEADHUNTER_EMBEDDED = '1';
  process.env.NODE_ENV = 'production';
  closeDb();

  const { startServer } = await import('../../server');
  const handle = await startServer({ port: 0, host: '127.0.0.1', skipVite: true });
  const baseUrl = `http://127.0.0.1:${handle.port}`;
  try {
    const srcRes = await fetch(`${baseUrl}/api/search/sources`);
    assert.equal(srcRes.status, 200);
    const srcJson = (await srcRes.json()) as { sources: Array<{ source: string }> };
    assert.equal(srcJson.sources.length, 7);

    const setRes = await fetch(`${baseUrl}/api/settings`);
    assert.equal(setRes.status, 200);
    const setJson = (await setRes.json()) as { autoAiOnImport: boolean; maxAutoAiPerDay: number };
    assert.equal(setJson.autoAiOnImport, false);
    assert.equal(setJson.maxAutoAiPerDay, 15);

    const badBatch = await fetch(`${baseUrl}/api/search/batches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cities: [], categories: [], sources: [] }),
    });
    assert.equal(badBatch.status, 400);

    const listBatches = await fetch(`${baseUrl}/api/search/batches`);
    assert.equal(listBatches.status, 200);

    const chatPayload = {
      filename: 'result.json',
      platform: 'telegram',
      city: 'Гомель',
      category: 'Услуги',
      content: JSON.stringify({
        messages: [
          { id: 1, type: 'message', from: 'FixMaster', text: 'Ремонт +375297778899' },
        ],
      }),
    };
    const chatRes1 = await fetch(`${baseUrl}/api/import/chat-archive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(chatPayload),
    });
    assert.equal(chatRes1.status, 201);
    const chatJson1 = (await chatRes1.json()) as { summary: { imported: number; duplicates: number } };
    assert.equal(chatJson1.summary.imported, 1);

    const chatRes2 = await fetch(`${baseUrl}/api/import/chat-archive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(chatPayload),
    });
    assert.equal(chatRes2.status, 201);
    const chatJson2 = (await chatRes2.json()) as { summary: { imported: number; duplicates: number } };
    assert.equal(chatJson2.summary.imported, 0);
    assert.equal(chatJson2.summary.duplicates, 1);

    const xlsxRes = await fetch(`${baseUrl}/api/export/xlsx`);
    assert.equal(xlsxRes.status, 200);
    const pdfRes = await fetch(`${baseUrl}/api/export/pdf`);
    assert.equal(pdfRes.status, 200);
  } finally {
    handle.shutdown();
    if (prevDbPath === undefined) delete process.env.BUILDLY_DB_PATH;
    else process.env.BUILDLY_DB_PATH = prevDbPath;
    if (prevEmbedded === undefined) delete process.env.LEADHUNTER_EMBEDDED;
    else process.env.LEADHUNTER_EMBEDDED = prevEmbedded;
    if (prevEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

import { clearCityBoundsCache, geocodeCityBounds } from '../../server/leadCollectors';

test('geocodeCityBounds caches city bounds and falls back to Photon and Open-Meteo on Nominatim HTTP 629', async () => {
  const origFetch = globalThis.fetch;
  clearCityBoundsCache();
  let calls = 0;

  try {
    // 1) Nominatim returns 629 -> Photon place:city succeeds -> second call uses cache
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls++;
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('nominatim.openstreetmap.org')) {
        return { ok: false, status: 629, json: async () => ({}) } as Response;
      }
      if (url.includes('photon.komoot.io')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [27.5618, 53.9025] },
                properties: {
                  name: 'Мінск',
                  country: 'Беларусь',
                  type: 'city',
                  osm_value: 'city',
                  extent: [27.374, 53.972, 28.08, 53.794],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Unexpected', { status: 500 });
    }) as typeof fetch;

    const r1 = await geocodeCityBounds('Минск');
    assert.equal(r1.provider, 'photon');
    assert.ok(r1.lat > 53.8 && r1.lat < 54.0);
    assert.equal(calls, 2);

    const r2 = await geocodeCityBounds('минск');
    assert.equal(r2.provider, 'photon');
    assert.equal(calls, 2); // served from cache!

    // 2) Both Nominatim (629) and Photon (503) fail -> Open-Meteo succeeds picking highest population
    clearCityBoundsCache();
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('nominatim.openstreetmap.org')) {
        return { ok: false, status: 629, json: async () => ({}) } as Response;
      }
      if (url.includes('photon.komoot.io')) {
        return new Response('Unavailable', { status: 503 });
      }
      if (url.includes('geocoding-api.open-meteo.com')) {
        return new Response(
          JSON.stringify({
            results: [
              { name: 'Минск', country: 'Россия', latitude: 57.09, longitude: 93.33 },
              { name: 'Минск', country: 'Беларусь', latitude: 53.9, longitude: 27.56, population: 1742124 },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Unexpected', { status: 500 });
    }) as typeof fetch;

    const r3 = await geocodeCityBounds('Минск');
    assert.equal(r3.provider, 'open-meteo');
    assert.equal(r3.lat, 53.9);
    assert.equal(r3.lon, 27.56);
    assert.ok(r3.displayName.includes('Беларусь'));
  } finally {
    globalThis.fetch = origFetch;
    clearCityBoundsCache();
  }
});

