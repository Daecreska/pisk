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



