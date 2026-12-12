import dotenv from 'dotenv';
import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import {
  AiServiceError,
  getProviderAvailability,
  runRealAiAnalysis,
  testAiProviderConnection,
  type AiProvider,
} from './server/aiAnalyzer.ts';
import { runRealWebsiteAudit, validatePublicHttpUrl } from './server/auditor.ts';
import { closeDb, getDb } from './server/db.ts';
import { buildImportPreview, commitImportToSqlite, type CanonicalField } from './server/importer.ts';
import {
  checkIntegrationStatus,
  getGeoLeadScraperBackendUrl,
  resolveMcpServerPath,
  startSearchBatch,
  stopWaitingOnJob,
  type GeoPlatform,
} from './server/geoleadscraper.ts';
import { parseChatArchiveContent, type ChatPlatform } from './server/leadEngine/adapters/chatImportAdapter.ts';
import { mergeAndImportLeads } from './server/leadEngine/deduplicator.ts';
import { MultiSourceEngine } from './server/leadEngine/queueManager.ts';
import type { BatchOptions, SourceId } from './server/leadEngine/types.ts';
import { getBusinessSources, getDashboardData, getSetting, queryBusinesses, queryMarketIntelligence, setSetting } from './server/queries.ts';

export async function startServer(options?: { port?: number; host?: string }) {
  if (process.env.LEADHUNTER_USER_ENV && fs.existsSync(process.env.LEADHUNTER_USER_ENV)) {
    dotenv.config({ path: process.env.LEADHUNTER_USER_ENV, override: false });
  }
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  const db = getDb();
  const multiEngine = new MultiSourceEngine(db);
  await multiEngine.initialize();

  // Dashboard aggregated SQLite metrics
  app.get('/api/dashboard', (_req, res) => {
    try {
      res.json(getDashboardData(db));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Database read failed' });
    }
  });

  // Businesses CRUD + filters + sorting
  app.get('/api/businesses', (req, res) => {
    try {
      const rows = queryBusinesses(db, {
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        websiteStatus: typeof req.query.websiteStatus === 'string' ? req.query.websiteStatus : undefined,
        sortBy: typeof req.query.sortBy === 'string' ? req.query.sortBy : undefined,
        sortDir: req.query.sortDir === 'asc' ? 'asc' : 'desc',
      });
      const categories = (
        db.prepare('SELECT DISTINCT category FROM businesses ORDER BY category ASC').all() as Array<{ category: string }>
      ).map((r) => r.category);
      res.json({ businesses: rows, categories });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load businesses' });
    }
  });

  app.post('/api/businesses', (req, res) => {
    try {
      const body = req.body as Record<string, unknown>;
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!name) {
        res.status(400).json({ error: 'Company name is required.' });
        return;
      }
      const category = typeof body.category === 'string' && body.category.trim() ? body.category.trim() : 'Unknown';
      const city = typeof body.city === 'string' && body.city.trim() ? body.city.trim() : 'Unknown';
      const address = typeof body.address === 'string' && body.address.trim() ? body.address.trim() : 'Unknown';
      const phone = typeof body.phone === 'string' && body.phone.trim() ? body.phone.trim() : null;
      const email = typeof body.email === 'string' && body.email.trim() ? body.email.trim() : null;
      if (email && !email.includes('@')) {
        res.status(400).json({ error: 'Invalid email address format.' });
        return;
      }

      let website: string | null = null;
      let websiteStatus = typeof body.website_status === 'string' ? body.website_status : 'not_verified';
      if (typeof body.website === 'string' && body.website.trim()) {
        const raw = body.website.trim();
        const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
        try {
          const parsed = new URL(normalized);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            res.status(400).json({ error: 'Website must be http or https.' });
            return;
          }
          website = parsed.toString();
        } catch {
          res.status(400).json({ error: 'Invalid website URL.' });
          return;
        }
      }

      if (!['not_verified', 'confirmed_absent', 'verified_ok', 'weak', 'unreachable'].includes(websiteStatus)) {
        websiteStatus = 'not_verified';
      }

      const rating = body.rating !== undefined && body.rating !== null && body.rating !== '' ? Number(body.rating) : null;
      if (rating !== null && (!Number.isFinite(rating) || rating < 0 || rating > 5)) {
        res.status(400).json({ error: 'Rating must be between 0 and 5.' });
        return;
      }

      const reviewsCount =
        body.reviews_count !== undefined && body.reviews_count !== null && body.reviews_count !== ''
          ? Math.round(Number(body.reviews_count))
          : null;

      const activityStatus =
        website || phone || (rating !== null && rating > 0) || (reviewsCount !== null && reviewsCount > 0)
          ? 'active'
          : 'not_verified';

      const now = new Date().toISOString();
      const info = db
        .prepare(`
          INSERT INTO businesses (
            name, category, city, address, phone, email, website,
            website_status, activity_status, rating, reviews_count,
            source, source_date, audit_score, lead_score, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Manual', ?, NULL, NULL, ?, ?)
        `)
        .run(
          name,
          category,
          city,
          address,
          phone,
          email,
          website,
          websiteStatus,
          activityStatus,
          rating,
          reviewsCount,
          now,
          now,
          now,
        );

      const created = db.prepare('SELECT * FROM businesses WHERE id = ?').get(Number(info.lastInsertRowid));
      res.status(201).json({ business: created });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create business' });
    }
  });

  app.patch('/api/businesses/:id', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid business ID.' });
        return;
      }
      const existing = db.prepare('SELECT * FROM businesses WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }

      const body = req.body as Record<string, unknown>;
      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : String(existing.name);
      const category = typeof body.category === 'string' && body.category.trim() ? body.category.trim() : String(existing.category);
      const city = typeof body.city === 'string' && body.city.trim() ? body.city.trim() : String(existing.city);
      const address = typeof body.address === 'string' && body.address.trim() ? body.address.trim() : String(existing.address);
      const phone = body.phone === null ? null : typeof body.phone === 'string' ? body.phone.trim() || null : (existing.phone as string | null);
      const email = body.email === null ? null : typeof body.email === 'string' ? body.email.trim() || null : (existing.email as string | null);
      let website = body.website === null ? null : typeof body.website === 'string' ? body.website.trim() || null : (existing.website as string | null);

      if (website) {
        const normalized = /^https?:\/\//i.test(website) ? website : `https://${website}`;
        try {
          const parsed = new URL(normalized);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            res.status(400).json({ error: 'Website must be http or https.' });
            return;
          }
          website = parsed.toString();
        } catch {
          res.status(400).json({ error: 'Invalid website URL.' });
          return;
        }
      }

      const websiteStatus =
        typeof body.website_status === 'string' ? body.website_status : String(existing.website_status);
      const activityStatus =
        typeof body.activity_status === 'string' ? body.activity_status : String(existing.activity_status);
      const now = new Date().toISOString();

      db.prepare(`
        UPDATE businesses
        SET name = ?, category = ?, city = ?, address = ?, phone = ?, email = ?, website = ?,
            website_status = ?, activity_status = ?, updated_at = ?
        WHERE id = ?
      `).run(name, category, city, address, phone, email, website, websiteStatus, activityStatus, now, id);

      const updated = db.prepare('SELECT * FROM businesses WHERE id = ?').get(id);
      res.json({ business: updated });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update business' });
    }
  });

  app.delete('/api/businesses/:id', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid business ID.' });
        return;
      }
      const info = db.prepare('DELETE FROM businesses WHERE id = ?').run(id);
      if (info.changes === 0) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }
      res.json({ deleted: true, id });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete business' });
    }
  });

  app.post('/api/businesses/bulk-delete', (req, res) => {
    try {
      const ids = Array.isArray(req.body?.ids)
        ? (req.body.ids as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n > 0)
        : [];
      if (ids.length === 0) {
        res.status(400).json({ error: 'No valid business IDs provided.' });
        return;
      }
      db.exec('BEGIN');
      try {
        const stmt = db.prepare('DELETE FROM businesses WHERE id = ?');
        let deletedCount = 0;
        for (const id of ids) {
          deletedCount += Number(stmt.run(id).changes);
        }
        db.exec('COMMIT');
        res.json({ deletedCount });
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Bulk delete failed' });
    }
  });

  // Real CSV / XLSX / JSON Import
  app.post('/api/import/preview', (req, res) => {
    try {
      const { filename, base64Content, columnMapping, source } = req.body as {
        filename?: string;
        base64Content?: string;
        columnMapping?: Partial<Record<CanonicalField, string>>;
        source?: string;
      };
      if (!filename || !base64Content) {
        res.status(400).json({ error: 'File name and content are required.' });
        return;
      }
      const preview = buildImportPreview(db, filename, base64Content, columnMapping, source || 'GeoLeadScraper');
      res.json(preview);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to parse import file' });
    }
  });

  app.post('/api/import/commit', (req, res) => {
    try {
      const { filename, base64Content, columnMapping, source } = req.body as {
        filename?: string;
        base64Content?: string;
        columnMapping?: Partial<Record<CanonicalField, string>>;
        source?: string;
      };
      if (!filename || !base64Content) {
        res.status(400).json({ error: 'File name and content are required.' });
        return;
      }
      const preview = buildImportPreview(db, filename, base64Content, columnMapping, source || 'GeoLeadScraper');
      const result = commitImportToSqlite(db, preview);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Import commit failed' });
    }
  });

  // Real Website Audit
  app.get('/api/audits', (_req, res) => {
    try {
      const audits = db
        .prepare(`
          SELECT wa.*, b.name AS business_name, b.category, b.city, b.website_status
          FROM website_audits wa
          JOIN businesses b ON b.id = wa.business_id
          ORDER BY wa.id DESC
        `)
        .all();

      const candidates = db
        .prepare(`
          SELECT id, name, website, website_status, audit_score
          FROM businesses
          ORDER BY id DESC
        `)
        .all();

      res.json({ audits, candidates });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load audits' });
    }
  });

  app.post('/api/audits/:businessId', async (req, res) => {
    try {
      const businessId = Number(req.params.businessId);
      if (!Number.isInteger(businessId) || businessId <= 0) {
        res.status(400).json({ error: 'Invalid business ID.' });
        return;
      }
      const business = db.prepare('SELECT website FROM businesses WHERE id = ?').get(businessId) as
        | { website: string | null }
        | undefined;
      if (!business) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }
      if (business.website) {
        await validatePublicHttpUrl(business.website);
      }
      const threshold = Number(getSetting(db, 'weak_website_threshold', '60')) || 60;
      const audit = await runRealWebsiteAudit(db, businessId, threshold);
      res.json({ audit });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Website audit failed' });
    }
  });

  // Real AI Analysis (Gemini / Groq)
  app.get('/api/ai/analyses', (_req, res) => {
    try {
      const analyses = db
        .prepare(`
          SELECT a.*, b.name AS business_name, b.category, b.city, b.website, b.website_status, b.audit_score
          FROM ai_analyses a
          JOIN businesses b ON b.id = a.business_id
          ORDER BY a.id DESC
        `)
        .all();
      const businesses = db
        .prepare('SELECT id, name, category, city, website, website_status, audit_score, lead_score FROM businesses ORDER BY id DESC')
        .all();
      res.json({ analyses, businesses });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load AI analyses' });
    }
  });

  app.post('/api/ai/analyze/:businessId', async (req, res) => {
    try {
      const businessId = Number(req.params.businessId);
      if (!Number.isInteger(businessId) || businessId <= 0) {
        res.status(400).json({ error: 'Invalid business ID.' });
        return;
      }
      const savedProvider = getSetting(db, 'ai_provider', 'gemini');
      const requestedProvider =
        req.body?.provider === 'groq' || req.body?.provider === 'gemini'
          ? (req.body.provider as AiProvider)
          : (savedProvider as AiProvider);

      const result = await runRealAiAnalysis(db, businessId, requestedProvider);
      res.json(result);
    } catch (err) {
      if (err instanceof AiServiceError) {
        res.status(err.status).json({ code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'AI analysis failed' });
    }
  });

  app.post('/api/ai/test', async (req, res) => {
    try {
      const savedProvider = getSetting(db, 'ai_provider', 'gemini');
      const provider =
        req.body?.provider === 'groq' || req.body?.provider === 'gemini'
          ? (req.body.provider as AiProvider)
          : (savedProvider as AiProvider);
      const result = await testAiProviderConnection(provider);
      res.json(result);
    } catch (err) {
      if (err instanceof AiServiceError) {
        res.status(err.status).json({ code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'API test failed' });
    }
  });

  // Real CRM Records
  app.get('/api/crm', (_req, res) => {
    try {
      const records = db
        .prepare(`
          SELECT
            c.*,
            b.name AS business_name,
            b.category,
            b.city,
            b.phone,
            b.email,
            b.website,
            b.website_status,
            b.audit_score,
            b.lead_score
          FROM crm_records c
          JOIN businesses b ON b.id = c.business_id
          ORDER BY c.updated_at DESC, c.id DESC
        `)
        .all();

      const availableBusinesses = db
        .prepare(`
          SELECT b.id, b.name, b.category, b.city
          FROM businesses b
          LEFT JOIN crm_records c ON c.business_id = b.id
          WHERE c.id IS NULL
          ORDER BY b.id DESC
        `)
        .all();

      res.json({ records, availableBusinesses });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load CRM records' });
    }
  });

  app.post('/api/crm', (req, res) => {
    try {
      const businessId = Number(req.body?.business_id);
      if (!Number.isInteger(businessId) || businessId <= 0) {
        res.status(400).json({ error: 'Valid business_id is required.' });
        return;
      }
      const business = db.prepare('SELECT id FROM businesses WHERE id = ?').get(businessId);
      if (!business) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }
      const stage = typeof req.body?.stage === 'string' && req.body.stage.trim() ? req.body.stage.trim() : 'New';
      const notes = typeof req.body?.notes === 'string' ? req.body.notes : '';
      const followUp = typeof req.body?.follow_up_date === 'string' && req.body.follow_up_date.trim() ? req.body.follow_up_date.trim() : null;
      const now = new Date().toISOString();

      db.prepare(`
        INSERT INTO crm_records (business_id, stage, notes, offer_text, follow_up_date, updated_at)
        VALUES (?, ?, ?, '', ?, ?)
        ON CONFLICT(business_id) DO UPDATE SET
          stage = excluded.stage,
          notes = excluded.notes,
          follow_up_date = excluded.follow_up_date,
          updated_at = excluded.updated_at
      `).run(businessId, stage, notes, followUp, now);

      const saved = db.prepare('SELECT * FROM crm_records WHERE business_id = ?').get(businessId);
      res.status(201).json({ record: saved });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save CRM record' });
    }
  });

  app.patch('/api/crm/:id', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid CRM record ID.' });
        return;
      }
      const existing = db.prepare('SELECT * FROM crm_records WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'CRM record not found.' });
        return;
      }
      const stage = typeof req.body?.stage === 'string' ? req.body.stage : String(existing.stage);
      const notes = typeof req.body?.notes === 'string' ? req.body.notes : String(existing.notes);
      const offerText = typeof req.body?.offer_text === 'string' ? req.body.offer_text : String(existing.offer_text);
      const followUp =
        req.body?.follow_up_date === null
          ? null
          : typeof req.body?.follow_up_date === 'string'
            ? req.body.follow_up_date.trim() || null
            : (existing.follow_up_date as string | null);
      const now = new Date().toISOString();

      db.prepare(`
        UPDATE crm_records
        SET stage = ?, notes = ?, offer_text = ?, follow_up_date = ?, updated_at = ?
        WHERE id = ?
      `).run(stage, notes, offerText, followUp, now, id);

      const updated = db.prepare('SELECT * FROM crm_records WHERE id = ?').get(id);
      res.json({ record: updated });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update CRM record' });
    }
  });

  app.delete('/api/crm/:id', (req, res) => {
    try {
      const id = Number(req.params.id);
      db.prepare('DELETE FROM crm_records WHERE id = ?').run(id);
      res.json({ deleted: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete CRM record' });
    }
  });

  app.post('/api/crm/:id/generate-offer', async (req, res) => {
    try {
      const id = Number(req.params.id);
      const crm = db.prepare('SELECT * FROM crm_records WHERE id = ?').get(id) as
        | { id: number; business_id: number }
        | undefined;
      if (!crm) {
        res.status(404).json({ error: 'CRM record not found.' });
        return;
      }
      const savedProvider = getSetting(db, 'ai_provider', 'gemini') as AiProvider;
      const result = await runRealAiAnalysis(db, crm.business_id, savedProvider);
      const now = new Date().toISOString();
      db.prepare('UPDATE crm_records SET offer_text = ?, updated_at = ? WHERE id = ?').run(
        result.analysis.recommended_offer,
        now,
        id,
      );
      res.json({ offer_text: result.analysis.recommended_offer, analysis: result.analysis });
    } catch (err) {
      if (err instanceof AiServiceError) {
        res.status(err.status).json({ code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate offer' });
    }
  });

  // Real Reports generated from SQLite
  app.get('/api/reports', (_req, res) => {
    try {
      const reports = db.prepare('SELECT * FROM reports ORDER BY id DESC').all();
      res.json({ reports });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load reports' });
    }
  });

  app.post('/api/reports/generate', (req, res) => {
    try {
      const dashboard = getDashboardData(db);
      if (dashboard.kpis.totalCompanies === 0) {
        res.status(400).json({ error: 'Невозможно сформировать отчёт: база компаний пуста.' });
        return;
      }
      const title =
        typeof req.body?.title === 'string' && req.body.title.trim()
          ? req.body.title.trim()
          : `Lead Intelligence Report (${new Date().toISOString().slice(0, 10)})`;
      const reportType =
        typeof req.body?.report_type === 'string' && req.body.report_type.trim()
          ? req.body.report_type.trim()
          : 'Full Pipeline Snapshot';
      const createdAt = new Date().toISOString();

      const snapshot = {
        kpis: dashboard.kpis,
        websiteBreakdown: dashboard.websiteBreakdown,
        categoryChart: dashboard.categoryChart,
        businessesCount: dashboard.kpis.totalCompanies,
      };

      const info = db
        .prepare(`
          INSERT INTO reports (
            title, report_type, total_companies, audited_count, analyzed_count,
            avg_lead_score, snapshot_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          title,
          reportType,
          dashboard.kpis.totalCompanies,
          dashboard.kpis.auditedCount,
          dashboard.kpis.analyzedCount,
          dashboard.kpis.avgLeadScore ?? 0,
          JSON.stringify(snapshot),
          createdAt,
        );

      const created = db.prepare('SELECT * FROM reports WHERE id = ?').get(Number(info.lastInsertRowid));
      res.status(201).json({ report: created });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate report' });
    }
  });

  app.delete('/api/reports/:id', (req, res) => {
    try {
      const id = Number(req.params.id);
      db.prepare('DELETE FROM reports WHERE id = ?').run(id);
      res.json({ deleted: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete report' });
    }
  });

  // Market Intelligence
  app.get('/api/market-intelligence', (_req, res) => {
    try {
      res.json(queryMarketIntelligence(db));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load market intelligence' });
    }
  });

  // GeoLeadScraper Integration Status & Live Scraping Jobs
  app.get('/api/integrations/status', async (_req, res) => {
    try {
      const status = await checkIntegrationStatus(db);
      res.json(status);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Integration status check failed' });
    }
  });

  app.get('/api/search/presets', (_req, res) => {
    try {
      const rows = db
        .prepare('SELECT id, kind, label, created_at FROM saved_presets ORDER BY id DESC')
        .all() as Array<{ id: number; kind: 'region' | 'category'; label: string; created_at: string }>;
      res.json({
        regions: rows.filter((r) => r.kind === 'region'),
        categories: rows.filter((r) => r.kind === 'category'),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load presets' });
    }
  });

  app.post('/api/search/presets', (req, res) => {
    try {
      const kind = req.body?.kind;
      const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
      if ((kind !== 'region' && kind !== 'category') || !label) {
        res.status(400).json({ error: 'Valid preset kind (region|category) and label are required.' });
        return;
      }
      const now = new Date().toISOString();
      db.prepare('INSERT OR IGNORE INTO saved_presets (kind, label, created_at) VALUES (?, ?, ?)').run(
        kind,
        label,
        now,
      );
      const saved = db
        .prepare('SELECT id, kind, label, created_at FROM saved_presets WHERE kind = ? AND label = ?')
        .get(kind, label);
      res.status(201).json({ preset: saved });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save preset' });
    }
  });

  app.delete('/api/search/presets/:id', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid preset ID.' });
        return;
      }
      db.prepare('DELETE FROM saved_presets WHERE id = ?').run(id);
      res.json({ deleted: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete preset' });
    }
  });

  app.get('/api/search/jobs', (req, res) => {
    try {
      const batchId = typeof req.query.batchId === 'string' ? req.query.batchId.trim() : '';
      const jobs = batchId
        ? db.prepare('SELECT * FROM search_jobs WHERE batch_id = ? ORDER BY id ASC').all(batchId)
        : db.prepare('SELECT * FROM search_jobs ORDER BY id DESC LIMIT 100').all();
      res.json({ jobs });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load search jobs' });
    }
  });

  app.get('/api/search/jobs/:id', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid job ID.' });
        return;
      }
      const job = db.prepare('SELECT * FROM search_jobs WHERE id = ?').get(id);
      if (!job) {
        res.status(404).json({ error: 'Search job not found.' });
        return;
      }
      res.json({ job });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load job' });
    }
  });

  app.post('/api/search/jobs', (req, res) => {
    try {
      const body = req.body as {
        city?: string;
        categories?: string[];
        platform?: GeoPlatform;
        limit?: number | null;
        customQuery?: string;
        options?: {
          enrichMissingContacts?: boolean;
          runWebsiteAudit?: boolean;
          runAiAnalysis?: boolean;
          updateLeadScores?: boolean;
        };
      };
      const result = startSearchBatch(db, {
        city: typeof body.city === 'string' ? body.city : '',
        categories: Array.isArray(body.categories) ? body.categories : [],
        platform: (body.platform || 'google_maps') as GeoPlatform,
        limit: typeof body.limit === 'number' ? body.limit : null,
        customQuery: typeof body.customQuery === 'string' ? body.customQuery : undefined,
        options: {
          enrichMissingContacts: Boolean(body.options?.enrichMissingContacts),
          runWebsiteAudit: Boolean(body.options?.runWebsiteAudit),
          runAiAnalysis: Boolean(body.options?.runAiAnalysis),
          updateLeadScores: Boolean(body.options?.updateLeadScores),
        },
      });
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to start search job' });
    }
  });

  app.post('/api/search/jobs/:id/stop', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid job ID.' });
        return;
      }
      const stopped = stopWaitingOnJob(db, id);
      if (!stopped) {
        res.status(404).json({ error: 'Active waiting job not found.' });
        return;
      }
      const job = db.prepare('SELECT * FROM search_jobs WHERE id = ?').get(id);
      res.json({ stopped: true, job });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to stop waiting' });
    }
  });

  // Settings (only non-secret preferences + boolean status of server secrets)
  app.get('/api/settings', (_req, res) => {
    try {
      res.json({
        workspaceName: getSetting(db, 'workspace_name', 'Lead Operations'),
        aiProvider: getSetting(db, 'ai_provider', 'gemini'),
        weakWebsiteThreshold: Number(getSetting(db, 'weak_website_threshold', '60')) || 60,
        geoleadscraperBackendUrl: getGeoLeadScraperBackendUrl(db),
        geoleadscraperMcpPath: resolveMcpServerPath(db),
        providers: getProviderAvailability(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load settings' });
    }
  });

  app.put('/api/settings', (req, res) => {
    try {
      const {
        workspaceName,
        aiProvider,
        weakWebsiteThreshold,
        geoleadscraperBackendUrl,
        geoleadscraperMcpPath,
      } = req.body as {
        workspaceName?: string;
        aiProvider?: string;
        weakWebsiteThreshold?: number;
        geoleadscraperBackendUrl?: string;
        geoleadscraperMcpPath?: string;
      };
      if (typeof workspaceName === 'string' && workspaceName.trim()) {
        setSetting(db, 'workspace_name', workspaceName.trim());
      }
      if (aiProvider === 'gemini' || aiProvider === 'groq') {
        setSetting(db, 'ai_provider', aiProvider);
      }
      if (
        typeof weakWebsiteThreshold === 'number' &&
        Number.isFinite(weakWebsiteThreshold) &&
        weakWebsiteThreshold >= 10 &&
        weakWebsiteThreshold <= 95
      ) {
        setSetting(db, 'weak_website_threshold', String(Math.round(weakWebsiteThreshold)));
      }
      if (typeof geoleadscraperBackendUrl === 'string' && geoleadscraperBackendUrl.trim()) {
        try {
          const parsed = new URL(geoleadscraperBackendUrl.trim());
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            res.status(400).json({ error: 'GeoLeadScraper Backend URL must use http or https.' });
            return;
          }
          setSetting(db, 'geoleadscraper_backend_url', parsed.toString().replace(/\/$/, ''));
        } catch {
          res.status(400).json({ error: 'Invalid GeoLeadScraper Backend URL.' });
          return;
        }
      }
      if (typeof geoleadscraperMcpPath === 'string') {
        setSetting(db, 'geoleadscraper_mcp_path', geoleadscraperMcpPath.trim());
      }
      res.json({
        workspaceName: getSetting(db, 'workspace_name', 'Lead Operations'),
        aiProvider: getSetting(db, 'ai_provider', 'gemini'),
        weakWebsiteThreshold: Number(getSetting(db, 'weak_website_threshold', '60')) || 60,
        geoleadscraperBackendUrl: getGeoLeadScraperBackendUrl(db),
        geoleadscraperMcpPath: resolveMcpServerPath(db),
        providers: getProviderAvailability(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save settings' });
    }
  });

  // Multi-Source Scraping Engine routes
  app.get('/api/businesses/:id/sources', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid business ID.' });
        return;
      }
      const sources = getBusinessSources(db, id);
      res.json({ sources });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load sources' });
    }
  });

  app.get('/api/engine/sources', async (req, res) => {
    try {
      const refresh = req.query.refresh === '1';
      const status = await multiEngine.getAllSourcesStatus(refresh);
      res.json(status);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to check source status' });
    }
  });

  app.get('/api/engine/batches', (_req, res) => {
    try {
      res.json({
        batches: multiEngine.listBatches(),
        jobs: multiEngine.listJobs(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load batches' });
    }
  });

  app.get('/api/engine/jobs/:id', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid job ID.' });
        return;
      }
      res.json(multiEngine.getJobDetails(id));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load job details' });
    }
  });

  app.post('/api/engine/batches', (req, res) => {
    try {
      const body = req.body as {
        countries?: string[];
        cities?: string[];
        categories?: string[];
        sources?: SourceId[];
        perSourceLimit?: number;
        totalLimit?: number | null;
        maxConcurrency?: number;
        options?: Partial<BatchOptions>;
      };
      const result = multiEngine.createBatch({
        countries: Array.isArray(body.countries) ? body.countries : [],
        cities: Array.isArray(body.cities) ? body.cities : [],
        categories: Array.isArray(body.categories) ? body.categories : [],
        sources: Array.isArray(body.sources) ? body.sources : [],
        perSourceLimit: typeof body.perSourceLimit === 'number' ? body.perSourceLimit : 30,
        totalLimit: typeof body.totalLimit === 'number' ? body.totalLimit : null,
        maxConcurrency: typeof body.maxConcurrency === 'number' ? body.maxConcurrency : 2,
        options: {
          enrichMissingContacts: Boolean(body.options?.enrichMissingContacts),
          runWebsiteAudit: Boolean(body.options?.runWebsiteAudit),
          runAiAnalysis: Boolean(body.options?.runAiAnalysis),
          updateLeadScores: Boolean(body.options?.updateLeadScores),
        },
      });
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create search batch' });
    }
  });

  app.post('/api/engine/batches/:batchId/pause', (req, res) => {
    try {
      multiEngine.pauseBatch(req.params.batchId);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Pause failed' });
    }
  });

  app.post('/api/engine/batches/:batchId/resume', (req, res) => {
    try {
      multiEngine.resumeBatch(req.params.batchId);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Resume failed' });
    }
  });

  app.post('/api/engine/batches/:batchId/cancel', async (req, res) => {
    try {
      await multiEngine.cancelBatch(req.params.batchId);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Cancel failed' });
    }
  });

  app.post('/api/engine/batches/:batchId/retry', (req, res) => {
    try {
      const retried = multiEngine.retryFailedInBatch(req.params.batchId);
      res.json({ retried });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Retry failed' });
    }
  });

  // Chat Miner Archive Import (WhatsApp / Telegram / Signal / Messenger / Instagram)
  app.post('/api/chat-import/preview', (req, res) => {
    try {
      const { filename, content, platform, defaultCity, defaultCategory } = req.body as {
        filename?: string;
        content?: string;
        platform?: ChatPlatform;
        defaultCity?: string;
        defaultCategory?: string;
      };
      if (!filename || !content) {
        res.status(400).json({ error: 'Filename and chat export content are required.' });
        return;
      }
      const parsed = parseChatArchiveContent(
        filename,
        content,
        platform || 'auto',
        defaultCity,
        defaultCategory,
      );
      res.json(parsed);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to parse chat archive' });
    }
  });

  app.post('/api/chat-import/commit', (req, res) => {
    try {
      const { filename, content, platform, defaultCity, defaultCategory } = req.body as {
        filename?: string;
        content?: string;
        platform?: ChatPlatform;
        defaultCity?: string;
        defaultCategory?: string;
      };
      if (!filename || !content) {
        res.status(400).json({ error: 'Filename and chat export content are required.' });
        return;
      }
      const parsed = parseChatArchiveContent(
        filename,
        content,
        platform || 'auto',
        defaultCity,
        defaultCategory,
      );
      const result = mergeAndImportLeads(db, null, parsed.leads);
      res.json({ ...result, platform: parsed.platform, uniqueSenders: parsed.uniqueSenders });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Chat archive commit failed' });
    }
  });

  // Vite middleware in dev or static dist in production / Electron
  const appRoot = process.env.LEADHUNTER_APP_ROOT || process.cwd();
  const distPath = path.resolve(appRoot, 'dist');
  const isProd =
    (process.env.NODE_ENV === 'production' || process.env.LEADHUNTER_EMBEDDED === '1') &&
    fs.existsSync(distPath);

  if (isProd) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = options?.port ?? (Number(process.env.PORT) || 3000);
  const host = options?.host ?? '0.0.0.0';
  const server = await new Promise<import('node:http').Server>((resolve, reject) => {
    const srv = app.listen(port, host, () => resolve(srv));
    srv.once('error', reject);
  });

  const addr = server.address();
  const boundPort = typeof addr === 'object' && addr ? addr.port : port;
  const shutdown = () => {
    multiEngine.shutdown();
    server.closeAllConnections?.();
    server.close();
    closeDb();
  };

  return { app, server, port: boundPort, shutdown };
}

if (process.env.LEADHUNTER_EMBEDDED !== '1') {
  startServer()
    .then(({ server, port, shutdown }) => {
      console.log(`Buildly server running on http://0.0.0.0:${port}`);
      const gracefulShutdown = () => {
        shutdown();
        server.close(() => process.exit(0));
      };
      process.once('SIGINT', gracefulShutdown);
      process.once('SIGTERM', gracefulShutdown);
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}

