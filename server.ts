import express from 'express';
import fs from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import {
  AiServiceError,
  DEFAULT_MODELS,
  generateMultiFormatOffers,
  generateWebsiteConcept,
  getProviderAvailability,
  listProviderModels,
  resetProviderState,
  runRealAiAnalysis,
  testAiProviderConnection,
  type AiProvider,
  type ConcreteAiProvider,
} from './server/aiAnalyzer.ts';
import { runRealWebsiteAudit, validatePublicHttpUrl } from './server/auditor.ts';
import { closeDb, getDb, getDbPath, logActivity } from './server/db.ts';
import { enrichBusinessContacts } from './server/enricher.ts';
import {
  buildBusinessesXlsxBuffer,
  buildDatabasePdfBuffer,
  buildSingleBusinessPdfBuffer,
} from './server/exporter.ts';
import {
  checkIntegrationStatus,
  getGeoLeadScraperBackendUrl,
  resolveMcpServerPath,
  startSearchBatch,
  stopWaitingOnJob,
  type GeoPlatform,
} from './server/geoleadscraper.ts';
import { buildImportPreview, commitImportToSqlite, type CanonicalField } from './server/importer.ts';
import { runHeadlessCollectorJob, type SearchEngine } from './server/leadCollectors.ts';
import { parseChatArchiveContent, type ChatPlatform } from './server/leadEngine/adapters/chatImportAdapter.ts';
import { mergeAndImportLeads } from './server/leadEngine/deduplicator.ts';
import { MultiSourceEngine } from './server/leadEngine/queueManager.ts';
import type { BatchOptions, SourceId } from './server/leadEngine/types.ts';
import {
  getDashboardData,
  getSetting,
  queryBusinesses,
  queryCompetitorComparison,
  queryMarketIntelligence,
  queryRecommendations,
  setSetting,
} from './server/queries.ts';
import { runScheduledJobNow, startScheduler, stopScheduler } from './server/scheduler.ts';
import {
  computeBusinessScore,
  getScoringWeights,
  recalculateAllScores,
  recalculateBusinessScore,
} from './server/scoring.ts';
import {
  deleteEncryptedSecret,
  isSupportedSecretKey,
  listSecretsStatus,
  loadEnvFiles,
  setEncryptedSecret,
  verifySecretConnection,
  type SupportedSecretKey,
} from './server/secrets.ts';
import {
  enqueuePipelineForBusinesses,
  enqueueTask,
  getAutomationStatus,
  isWorkerEnabled,
  sendTelegramAlert,
  sendWebhookEvent,
  setWorkerEnabled,
  startWorker,
  stopWorker,
  type TaskType,
} from './server/worker.ts';
import { startImapListener, stopImapListener } from './server/outreach/imapListener.ts';
import { registerOutreachRoutes } from './server/outreach/routes.ts';
import { startSenderEngine, stopSenderEngine } from './server/outreach/senderEngine.ts';
import { startTelegramBotPolling, stopTelegramBotPolling } from './server/outreach/telegramBot.ts';

loadEnvFiles();

const ALLOWED_AI_PROVIDERS: AiProvider[] = ['auto', 'gemini', 'groq', 'openrouter', 'ollama'];
const ALLOWED_CRM_STAGES = new Set([
  'New',
  'Analyzed',
  'Ready to Contact',
  'Contacted',
  'Replied',
  'Negotiation',
  'Won',
  'Lost',
  'Archived',
]);

function parseAiProvider(raw: unknown, fallback: AiProvider): AiProvider {
  if (typeof raw === 'string' && (ALLOWED_AI_PROVIDERS as string[]).includes(raw)) {
    return raw as AiProvider;
  }
  return fallback;
}

function buildSettingsSnapshot(db: ReturnType<typeof getDb>) {
  return {
    workspaceName: getSetting(db, 'workspace_name', 'Lead Operations'),
    aiProvider: parseAiProvider(getSetting(db, 'ai_provider', 'auto'), 'auto'),
    aiModels: {
      gemini: getSetting(db, 'ai_model_gemini', DEFAULT_MODELS.gemini),
      groq: getSetting(db, 'ai_model_groq', DEFAULT_MODELS.groq),
      openrouter: getSetting(db, 'ai_model_openrouter', DEFAULT_MODELS.openrouter),
      ollama: getSetting(db, 'ai_model_ollama', DEFAULT_MODELS.ollama),
    },
    weakWebsiteThreshold: Number(getSetting(db, 'weak_website_threshold', '60')) || 60,
    minAutoAiScore: Number(getSetting(db, 'min_auto_ai_score', '65')) || 65,
    aiRpmDelayMs: Number(getSetting(db, 'ai_rpm_delay_ms', '3500')) || 3500,
    autoPipelineOnImport: getSetting(db, 'auto_pipeline_on_import', '1') === '1',
    autoAiOnImport: getSetting(db, 'auto_ai_on_import', '0') === '1',
    maxAutoAiPerDay: Math.max(0, Number(getSetting(db, 'max_auto_ai_per_day', '15')) || 0),
    workerEnabled: isWorkerEnabled(db),
    scoringWeights: getScoringWeights(db),
    geoleadscraperBackendUrl: getGeoLeadScraperBackendUrl(db),
    geoleadscraperMcpPath: resolveMcpServerPath(db),
    providers: getProviderAvailability(db),
  };
}

export interface StartServerOptions {
  port?: number;
  host?: string;
  skipVite?: boolean;
}

export interface StartedServerHandle {
  port: number;
  server: Server;
  shutdown: () => void;
}

export async function startServer(
  options: StartServerOptions = {},
): Promise<StartedServerHandle> {
  loadEnvFiles();
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  const db = getDb();
  const engine = new MultiSourceEngine(db);
  await engine.initialize();
  startWorker(db);
  startScheduler(db);
  try {
    startSenderEngine(db);
  } catch (err) {
    console.warn('[Outreach Sender] Failed to start:', err instanceof Error ? err.message : err);
  }
  try {
    startImapListener(db);
  } catch (err) {
    console.warn('[Outreach IMAP] Failed to start:', err instanceof Error ? err.message : err);
  }
  try {
    startTelegramBotPolling(db);
  } catch (err) {
    console.warn('[Outreach Telegram] Failed to start:', err instanceof Error ? err.message : err);
  }

  // Dashboard aggregated SQLite metrics
  app.get('/api/dashboard', (_req, res) => {
    try {
      res.json(getDashboardData(db));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Database read failed' });
    }
  });

  // Businesses CRUD + filters + sorting + rich details + enrichment
  app.get('/api/businesses', (req, res) => {
    try {
      const rows = queryBusinesses(db, {
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        websiteStatus: typeof req.query.websiteStatus === 'string' ? req.query.websiteStatus : undefined,
        priorityTier: typeof req.query.priorityTier === 'string' ? req.query.priorityTier : undefined,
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

  app.get('/api/businesses/:id/details', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid business ID.' });
        return;
      }
      const business = db.prepare('SELECT * FROM businesses WHERE id = ?').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!business) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }

      const audits = db
        .prepare('SELECT * FROM website_audits WHERE business_id = ? ORDER BY id DESC')
        .all(id);
      const analyses = db
        .prepare('SELECT * FROM ai_analyses WHERE business_id = ? ORDER BY id DESC')
        .all(id);
      const contacts = db
        .prepare('SELECT * FROM contacts WHERE business_id = ? ORDER BY verified DESC, id DESC')
        .all(id);
      const crm = db.prepare('SELECT * FROM crm_records WHERE business_id = ?').get(id) ?? null;
      const interactions = db
        .prepare('SELECT * FROM crm_interactions WHERE business_id = ? ORDER BY id DESC')
        .all(id);
      const websiteConcepts = db
        .prepare('SELECT * FROM website_concepts WHERE business_id = ? ORDER BY id DESC')
        .all(id);

      let scoreBreakdown = null;
      if (typeof business.score_breakdown_json === 'string' && business.score_breakdown_json) {
        try {
          scoreBreakdown = JSON.parse(business.score_breakdown_json);
        } catch {
          scoreBreakdown = computeBusinessScore(db, id);
        }
      } else {
        scoreBreakdown = computeBusinessScore(db, id);
      }

      res.json({
        business,
        audits,
        analyses,
        contacts,
        crm,
        interactions,
        websiteConcepts,
        scoreBreakdown,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load company details' });
    }
  });

  app.post('/api/businesses/:id/enrich', async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid business ID.' });
        return;
      }
      const enrichment = await enrichBusinessContacts(db, id);
      const business = db.prepare('SELECT * FROM businesses WHERE id = ?').get(id);
      const contacts = db.prepare('SELECT * FROM contacts WHERE business_id = ? ORDER BY id DESC').all(id);
      res.json({ enrichment, business, contacts });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Contact enrichment failed' });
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

      const bizId = Number(info.lastInsertRowid);
      const insertContact = db.prepare(`
        INSERT OR IGNORE INTO contacts (business_id, type, value, label, source, verified, created_at)
        VALUES (?, ?, ?, ?, 'Manual', 1, ?)
      `);
      if (phone) insertContact.run(bizId, 'phone', phone, 'Primary phone', now);
      if (email) insertContact.run(bizId, 'email', email, 'Primary email', now);

      recalculateBusinessScore(db, bizId);
      enqueuePipelineForBusinesses(db, [bizId]);

      const created = db.prepare('SELECT * FROM businesses WHERE id = ?').get(bizId);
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

      recalculateBusinessScore(db, id);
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
      const queuedTasks = enqueuePipelineForBusinesses(db, result.importedBusinessIds);
      res.json({ ...result, queuedTasks });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Import commit failed' });
    }
  });

  // Real Website Audit 2.0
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

  // Scoring Recalculation
  app.post('/api/scoring/recalculate/:businessId', (req, res) => {
    try {
      const id = Number(req.params.businessId);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid business ID.' });
        return;
      }
      const breakdown = recalculateBusinessScore(db, id);
      const business = db.prepare('SELECT * FROM businesses WHERE id = ?').get(id);
      res.json({ breakdown, business });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Score recalculation failed' });
    }
  });

  app.post('/api/scoring/recalculate-all', (_req, res) => {
    try {
      const summary = recalculateAllScores(db);
      logActivity(
        db,
        'info',
        'scoring',
        `Recalculated lead scores for ${summary.updated} businesses (A:${summary.tierCounts.A}, B:${summary.tierCounts.B}, C:${summary.tierCounts.C})`,
      );
      res.json(summary);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to recalculate all scores' });
    }
  });

  // Recommendations & Competitor Analysis
  app.get('/api/recommendations', (req, res) => {
    try {
      const filter = typeof req.query.filter === 'string' ? req.query.filter : 'all_prospective';
      const items = queryRecommendations(db, filter);
      res.json({ items, filter });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load recommendations' });
    }
  });

  app.get('/api/competitors/:businessId', (req, res) => {
    try {
      const businessId = Number(req.params.businessId);
      if (!Number.isInteger(businessId) || businessId <= 0) {
        res.status(400).json({ error: 'Invalid business ID.' });
        return;
      }
      const data = queryCompetitorComparison(db, businessId);
      if (!data) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to compare competitors' });
    }
  });

  // Real AI Manager v2 (Auto / Gemini / Groq / OpenRouter / Ollama)
  app.get('/api/ai/analyses', (_req, res) => {
    try {
      const analyses = db
        .prepare(`
          SELECT a.*, b.name AS business_name, b.category, b.city, b.website, b.website_status, b.audit_score, b.priority_tier
          FROM ai_analyses a
          JOIN businesses b ON b.id = a.business_id
          ORDER BY a.id DESC
        `)
        .all();
      const businesses = db
        .prepare('SELECT id, name, category, city, website, website_status, audit_score, lead_score, priority_tier FROM businesses ORDER BY id DESC')
        .all();
      res.json({ analyses, businesses });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load AI analyses' });
    }
  });

  app.get('/api/ai/models', async (req, res) => {
    try {
      const raw = typeof req.query.provider === 'string' ? req.query.provider : 'gemini';
      const provider: ConcreteAiProvider =
        raw === 'groq' || raw === 'openrouter' || raw === 'ollama' ? raw : 'gemini';
      const result = await listProviderModels(db, provider);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list models' });
    }
  });

  app.post('/api/ai/analyze/:businessId', async (req, res) => {
    try {
      const businessId = Number(req.params.businessId);
      if (!Number.isInteger(businessId) || businessId <= 0) {
        res.status(400).json({ error: 'Invalid business ID.' });
        return;
      }
      const savedProvider = parseAiProvider(getSetting(db, 'ai_provider', 'auto'), 'auto');
      const requestedProvider = parseAiProvider(req.body?.provider, savedProvider);
      const modelOverride =
        typeof req.body?.model === 'string' && req.body.model.trim() ? req.body.model.trim() : undefined;

      const result = await runRealAiAnalysis(db, businessId, requestedProvider, modelOverride);
      res.json(result);
    } catch (err) {
      if (err instanceof AiServiceError) {
        res.status(err.status).json({ code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'AI analysis failed' });
    }
  });

  app.post('/api/ai/offers/:businessId', async (req, res) => {
    try {
      const businessId = Number(req.params.businessId);
      if (!Number.isInteger(businessId) || businessId <= 0) {
        res.status(400).json({ error: 'Invalid business ID.' });
        return;
      }
      const savedProvider = parseAiProvider(getSetting(db, 'ai_provider', 'auto'), 'auto');
      const requestedProvider = parseAiProvider(req.body?.provider, savedProvider);
      const result = await generateMultiFormatOffers(db, businessId, requestedProvider);
      res.json(result);
    } catch (err) {
      if (err instanceof AiServiceError) {
        res.status(err.status).json({ code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Offer generation failed' });
    }
  });

  app.post('/api/ai/website-concept/:businessId', async (req, res) => {
    try {
      const businessId = Number(req.params.businessId);
      if (!Number.isInteger(businessId) || businessId <= 0) {
        res.status(400).json({ error: 'Invalid business ID.' });
        return;
      }
      const savedProvider = parseAiProvider(getSetting(db, 'ai_provider', 'auto'), 'auto');
      const requestedProvider = parseAiProvider(req.body?.provider, savedProvider);
      const concept = await generateWebsiteConcept(db, businessId, requestedProvider);
      res.status(201).json({ concept });
    } catch (err) {
      if (err instanceof AiServiceError) {
        res.status(err.status).json({ code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Concept generation failed' });
    }
  });

  app.post('/api/ai/test', async (req, res) => {
    try {
      const savedProvider = parseAiProvider(getSetting(db, 'ai_provider', 'gemini'), 'gemini');
      const provider = parseAiProvider(req.body?.provider, savedProvider);
      const result = await testAiProviderConnection(provider, db);
      res.json(result);
    } catch (err) {
      if (err instanceof AiServiceError) {
        res.status(err.status).json({ code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'API test failed' });
    }
  });

  // Real CRM Records v2 + Interactions History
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
            b.lead_score,
            b.priority_tier,
            (SELECT COUNT(*) FROM crm_interactions ci WHERE ci.business_id = b.id) AS interactions_count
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
      const rawStage = typeof req.body?.stage === 'string' && req.body.stage.trim() ? req.body.stage.trim() : 'New';
      const stage = ALLOWED_CRM_STAGES.has(rawStage) ? rawStage : 'New';
      const notes = typeof req.body?.notes === 'string' ? req.body.notes : '';
      const offerText = typeof req.body?.offer_text === 'string' ? req.body.offer_text : '';
      const followUp =
        typeof req.body?.follow_up_date === 'string' && req.body.follow_up_date.trim()
          ? req.body.follow_up_date.trim()
          : null;
      const now = new Date().toISOString();

      db.prepare(`
        INSERT INTO crm_records (business_id, stage, notes, offer_text, follow_up_date, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(business_id) DO UPDATE SET
          stage = excluded.stage,
          notes = COALESCE(NULLIF(excluded.notes, ''), crm_records.notes),
          offer_text = COALESCE(NULLIF(excluded.offer_text, ''), crm_records.offer_text),
          follow_up_date = COALESCE(excluded.follow_up_date, crm_records.follow_up_date),
          updated_at = excluded.updated_at
      `).run(businessId, stage, notes, offerText, followUp, now);

      const saved = db.prepare('SELECT * FROM crm_records WHERE business_id = ?').get(businessId) as
        | { id: number }
        | undefined;

      db.prepare(`
        INSERT INTO crm_interactions (crm_id, business_id, channel, direction, summary, outcome, created_at)
        VALUES (?, ?, 'crm', 'internal', ?, ?, ?)
      `).run(saved?.id ?? null, businessId, `Добавлен / обновлён этап: ${stage}`, notes || 'CRM entry updated', now);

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
      const rawStage = typeof req.body?.stage === 'string' ? req.body.stage : String(existing.stage);
      const stage = ALLOWED_CRM_STAGES.has(rawStage) ? rawStage : String(existing.stage);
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

      if (stage !== String(existing.stage)) {
        db.prepare(`
          INSERT INTO crm_interactions (crm_id, business_id, channel, direction, summary, outcome, created_at)
          VALUES (?, ?, 'crm', 'internal', ?, ?, ?)
        `).run(
          id,
          Number(existing.business_id),
          `Смена этапа: ${String(existing.stage)} → ${stage}`,
          notes || '',
          now,
        );
      }

      const updated = db.prepare('SELECT * FROM crm_records WHERE id = ?').get(id);
      res.json({ record: updated });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update CRM record' });
    }
  });

  app.get('/api/crm/:id/interactions', (req, res) => {
    try {
      const id = Number(req.params.id);
      const crm = db.prepare('SELECT business_id FROM crm_records WHERE id = ?').get(id) as
        | { business_id: number }
        | undefined;
      if (!crm) {
        res.status(404).json({ error: 'CRM record not found.' });
        return;
      }
      const interactions = db
        .prepare('SELECT * FROM crm_interactions WHERE business_id = ? ORDER BY id DESC')
        .all(crm.business_id);
      res.json({ interactions });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load interactions' });
    }
  });

  app.post('/api/crm/:id/interactions', (req, res) => {
    try {
      const id = Number(req.params.id);
      const crm = db.prepare('SELECT business_id FROM crm_records WHERE id = ?').get(id) as
        | { business_id: number }
        | undefined;
      if (!crm) {
        res.status(404).json({ error: 'CRM record not found.' });
        return;
      }
      const channel = typeof req.body?.channel === 'string' && req.body.channel.trim() ? req.body.channel.trim() : 'telegram';
      const direction = req.body?.direction === 'inbound' ? 'inbound' : 'outbound';
      const summary = typeof req.body?.summary === 'string' ? req.body.summary.trim() : '';
      const outcome = typeof req.body?.outcome === 'string' ? req.body.outcome.trim() : '';
      if (!summary) {
        res.status(400).json({ error: 'Interaction summary is required.' });
        return;
      }
      const now = new Date().toISOString();
      const info = db
        .prepare(`
          INSERT INTO crm_interactions (crm_id, business_id, channel, direction, summary, outcome, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `)
        .run(id, crm.business_id, channel, direction, summary, outcome, now);

      db.prepare('UPDATE crm_records SET updated_at = ? WHERE id = ?').run(now, id);
      const created = db
        .prepare('SELECT * FROM crm_interactions WHERE id = ?')
        .get(Number(info.lastInsertRowid));
      res.status(201).json({ interaction: created });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save interaction' });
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
      const savedProvider = parseAiProvider(getSetting(db, 'ai_provider', 'auto'), 'auto');
      const result = await generateMultiFormatOffers(db, crm.business_id, savedProvider);
      const combinedOffer = [
        `[Telegram / WhatsApp]\n${result.offers.telegram_message}`,
        `[Cold Email]\n${result.offers.cold_email}`,
        `[Tech Audit]\n${result.offers.tech_audit_summary}`,
        `[Detailed KP]\n${result.offers.detailed_proposal}`,
      ].join('\n\n---\n\n');
      const now = new Date().toISOString();
      db.prepare('UPDATE crm_records SET offer_text = ?, updated_at = ? WHERE id = ?').run(
        combinedOffer,
        now,
        id,
      );
      res.json({ offer_text: combinedOffer, offers: result.offers, provider: result.provider, model: result.model });
    } catch (err) {
      if (err instanceof AiServiceError) {
        res.status(err.status).json({ code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate offer' });
    }
  });

  // Real Reports & Binary XLSX/PDF Exports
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

  app.get('/api/export/xlsx', (req, res) => {
    try {
      const businesses = queryBusinesses(db, {
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        websiteStatus: typeof req.query.websiteStatus === 'string' ? req.query.websiteStatus : undefined,
        priorityTier: typeof req.query.priorityTier === 'string' ? req.query.priorityTier : undefined,
      });
      const buf = buildBusinessesXlsxBuffer(businesses);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="leadhunter-export-${new Date().toISOString().slice(0, 10)}.xlsx"`,
      );
      res.send(buf);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'XLSX export failed' });
    }
  });

  app.get('/api/export/pdf', async (req, res) => {
    try {
      const businesses = queryBusinesses(db, {
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        websiteStatus: typeof req.query.websiteStatus === 'string' ? req.query.websiteStatus : undefined,
        priorityTier: typeof req.query.priorityTier === 'string' ? req.query.priorityTier : undefined,
      });
      const buf = await buildDatabasePdfBuffer(db, businesses);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="leadhunter-report-${new Date().toISOString().slice(0, 10)}.pdf"`,
      );
      res.send(buf);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'PDF export failed' });
    }
  });

  app.get('/api/export/business/:id/pdf', async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid business ID.' });
        return;
      }
      const buf = await buildSingleBusinessPdfBuffer(db, id);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="company-${id}-dossier.pdf"`);
      res.send(buf);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Company PDF export failed' });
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

  // GeoLeadScraper Integration Status + Headless & Extension Scraping Jobs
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

  // Multi-Source Lead Engine routes
  app.get('/api/search/sources', async (req, res) => {
    try {
      const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const data = await engine.getAllSourcesStatus(refresh);
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to inspect search sources' });
    }
  });

  app.get('/api/search/batches', (_req, res) => {
    try {
      res.json({ batches: engine.listBatches() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load search batches' });
    }
  });

  app.post('/api/search/batches', (req, res) => {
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
      const result = engine.createBatch({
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

  app.get('/api/search/batches/:batchId/jobs', (req, res) => {
    try {
      res.json({ jobs: engine.listJobs(req.params.batchId) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load batch jobs' });
    }
  });

  app.post('/api/search/batches/:batchId/pause', (req, res) => {
    try {
      engine.pauseBatch(req.params.batchId);
      res.json({ paused: true, batches: engine.listBatches() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to pause batch' });
    }
  });

  app.post('/api/search/batches/:batchId/resume', (req, res) => {
    try {
      engine.resumeBatch(req.params.batchId);
      res.json({ resumed: true, batches: engine.listBatches() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to resume batch' });
    }
  });

  app.post('/api/search/batches/:batchId/cancel', async (req, res) => {
    try {
      await engine.cancelBatch(req.params.batchId);
      res.json({ cancelled: true, batches: engine.listBatches() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to cancel batch' });
    }
  });

  app.post('/api/search/batches/:batchId/retry', (req, res) => {
    try {
      const retried = engine.retryFailedInBatch(req.params.batchId);
      res.json({ retried, batches: engine.listBatches() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to retry batch jobs' });
    }
  });

  app.get('/api/search/engine-jobs/:id', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid engine job ID.' });
        return;
      }
      const details = engine.getJobDetails(id);
      if (!details.job) {
        res.status(404).json({ error: 'Engine job not found.' });
        return;
      }
      res.json(details);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load engine job details' });
    }
  });

  app.post('/api/import/chat-archive', (req, res) => {
    try {
      const body = req.body as {
        filename?: string;
        content?: string;
        platform?: ChatPlatform;
        city?: string;
        category?: string;
      };
      const filename = typeof body.filename === 'string' && body.filename.trim() ? body.filename.trim() : 'chat_export.txt';
      const content = typeof body.content === 'string' ? body.content : '';
      const allowedPlatforms: ChatPlatform[] = ['auto', 'whatsapp', 'telegram', 'signal', 'facebook', 'instagram'];
      const platform: ChatPlatform =
        body.platform && allowedPlatforms.includes(body.platform) ? body.platform : 'auto';
      const analysis = parseChatArchiveContent(
        filename,
        content,
        platform,
        typeof body.city === 'string' ? body.city.trim() : undefined,
        typeof body.category === 'string' ? body.category.trim() : undefined,
      );
      const summary = mergeAndImportLeads(db, null, analysis.leads);
      for (const bizId of summary.touchedBusinessIds) {
        recalculateBusinessScore(db, bizId);
      }
      logActivity(
        db,
        'success',
        'chat_import',
        `Chat archive (${analysis.platform}) imported: ${summary.imported} new, ${summary.duplicates} merged`,
      );
      res.status(201).json({
        platform: analysis.platform,
        totalMessages: analysis.totalMessages,
        uniqueSenders: analysis.uniqueSenders,
        summary,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to parse chat archive' });
    }
  });

  app.post('/api/search/headless', async (req, res) => {
    try {
      const body = req.body as {
        engine?: SearchEngine;
        city?: string;
        categories?: string[];
        limit?: number | null;
        queuePipeline?: boolean;
      };
      const searchEngine = body.engine;
      if (searchEngine !== 'overpass_osm' && searchEngine !== 'serper_maps' && searchEngine !== 'foursquare') {
        res.status(400).json({ error: 'Specify headless engine: overpass_osm | serper_maps | foursquare' });
        return;
      }
      const result = await runHeadlessCollectorJob(db, {
        engine: searchEngine,
        city: typeof body.city === 'string' ? body.city : '',
        categories: Array.isArray(body.categories) ? body.categories : [],
        limit: typeof body.limit === 'number' ? body.limit : 40,
      });
      const importedIds = result.results.flatMap((r) => r.commit.importedBusinessIds);
      const totalFound = result.results.reduce((acc, r) => acc + r.commit.detected, 0);
      const totalImported = result.results.reduce((acc, r) => acc + r.commit.imported, 0);
      const totalDuplicates = result.results.reduce((acc, r) => acc + r.commit.duplicates, 0);
      const totalErrors = result.results.reduce((acc, r) => acc + r.commit.errors, 0);
      const queuedTasks = body.queuePipeline !== false ? enqueuePipelineForBusinesses(db, importedIds) : 0;
      res.status(201).json({
        ...result,
        totalFound,
        totalImported,
        totalDuplicates,
        totalErrors,
        queuedTasks,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Headless collection failed' });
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

  // Automation Worker, Queue, Scheduled Jobs & Notifications
  app.get('/api/automation/status', (_req, res) => {
    try {
      res.json(getAutomationStatus(db));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load automation status' });
    }
  });

  app.post('/api/automation/worker/toggle', (req, res) => {
    try {
      const next =
        typeof req.body?.enabled === 'boolean' ? req.body.enabled : !isWorkerEnabled(db);
      setWorkerEnabled(db, next);
      res.json(getAutomationStatus(db));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to toggle worker' });
    }
  });

  app.post('/api/automation/tasks/retry-failed', (_req, res) => {
    try {
      const now = new Date().toISOString();
      const info = db
        .prepare(`
          UPDATE task_queue
          SET status = 'pending', attempts = 0, run_after = ?, last_error = NULL, updated_at = ?
          WHERE status = 'failed'
        `)
        .run(now, now);
      res.json({ retried: Number(info.changes) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Retry failed' });
    }
  });

  app.post('/api/automation/enqueue-batch', (req, res) => {
    try {
      const taskType = req.body?.taskType as TaskType | undefined;
      const validTypes: TaskType[] = [
        'audit_website',
        'enrich_contacts',
        'recalculate_score',
        'ai_analyze',
        'auto_pipeline_on_new_business',
      ];
      if (!taskType || !validTypes.includes(taskType)) {
        res.status(400).json({ error: 'Invalid batch taskType.' });
        return;
      }

      const limit = Math.min(Math.max(1, Number(req.body?.limit) || 25), 200);
      let rows: Array<{ id: number }> = [];

      if (taskType === 'audit_website') {
        rows = db
          .prepare('SELECT id FROM businesses WHERE website IS NOT NULL AND audit_score IS NULL ORDER BY id DESC LIMIT ?')
          .all(limit) as Array<{ id: number }>;
      } else if (taskType === 'ai_analyze') {
        rows = db
          .prepare(`
            SELECT id FROM businesses
            WHERE activity_status != 'closed_confirmed'
              AND NOT EXISTS (SELECT 1 FROM ai_analyses aa WHERE aa.business_id = businesses.id)
            ORDER BY COALESCE(lead_score, 0) DESC, id DESC
            LIMIT ?
          `)
          .all(limit) as Array<{ id: number }>;
      } else {
        rows = db
          .prepare('SELECT id FROM businesses ORDER BY id DESC LIMIT ?')
          .all(limit) as Array<{ id: number }>;
      }

      let queued = 0;
      db.exec('BEGIN');
      try {
        for (const r of rows) {
          enqueueTask(db, taskType, r.id);
          queued++;
        }
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }

      logActivity(db, 'info', 'worker', `Enqueued batch of ${queued} tasks (${taskType})`);
      res.status(201).json({ queued, taskType });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Batch enqueue failed' });
    }
  });

  app.get('/api/automation/schedules', (_req, res) => {
    try {
      const schedules = db.prepare('SELECT * FROM scheduled_jobs ORDER BY id DESC').all();
      res.json({ schedules });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load schedules' });
    }
  });

  app.post('/api/automation/schedules', (req, res) => {
    try {
      const body = req.body as {
        name?: string;
        engine?: SearchEngine;
        city?: string;
        categories?: string[];
        platform?: GeoPlatform;
        limit_count?: number;
        interval_minutes?: number;
        options?: Record<string, boolean>;
      };
      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : '';
      const city = typeof body.city === 'string' && body.city.trim() ? body.city.trim() : '';
      const categories = Array.isArray(body.categories) ? body.categories.filter(Boolean) : [];
      const engine: SearchEngine =
        body.engine && ['geoleadscraper', 'overpass_osm', 'serper_maps', 'foursquare'].includes(body.engine)
          ? body.engine
          : 'overpass_osm';
      if (!name || !city || categories.length === 0) {
        res.status(400).json({ error: 'Name, city, and at least one category are required.' });
        return;
      }
      const intervalMinutes = Math.max(5, Math.min(43200, Math.round(Number(body.interval_minutes) || 1440)));
      const limitCount = Math.max(5, Math.min(200, Math.round(Number(body.limit_count) || 40)));
      const platform: GeoPlatform =
        body.platform && ['google_maps', 'yandex_maps', 'gis'].includes(body.platform)
          ? body.platform
          : 'google_maps';

      const now = new Date();
      const nextRun = new Date(now.getTime() + intervalMinutes * 60_000).toISOString();
      const info = db
        .prepare(`
          INSERT INTO scheduled_jobs (
            name, engine, city, categories_json, platform, limit_count,
            interval_minutes, options_json, enabled, last_run_at, next_run_at,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, ?, ?)
        `)
        .run(
          name,
          engine,
          city,
          JSON.stringify(categories),
          platform,
          limitCount,
          intervalMinutes,
          JSON.stringify(body.options || { enrichMissingContacts: true, runWebsiteAudit: true, updateLeadScores: true }),
          nextRun,
          now.toISOString(),
          now.toISOString(),
        );
      const created = db.prepare('SELECT * FROM scheduled_jobs WHERE id = ?').get(Number(info.lastInsertRowid));
      res.status(201).json({ schedule: created });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create schedule' });
    }
  });

  app.patch('/api/automation/schedules/:id', (req, res) => {
    try {
      const id = Number(req.params.id);
      const existing = db.prepare('SELECT * FROM scheduled_jobs WHERE id = ?').get(id) as
        | { enabled: number }
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Schedule not found.' });
        return;
      }
      const nextEnabled =
        typeof req.body?.enabled === 'boolean' ? (req.body.enabled ? 1 : 0) : existing.enabled ? 0 : 1;
      db.prepare('UPDATE scheduled_jobs SET enabled = ?, updated_at = ? WHERE id = ?').run(
        nextEnabled,
        new Date().toISOString(),
        id,
      );
      res.json({ schedule: db.prepare('SELECT * FROM scheduled_jobs WHERE id = ?').get(id) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update schedule' });
    }
  });

  app.delete('/api/automation/schedules/:id', (req, res) => {
    try {
      const id = Number(req.params.id);
      db.prepare('DELETE FROM scheduled_jobs WHERE id = ?').run(id);
      res.json({ deleted: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete schedule' });
    }
  });

  app.post('/api/automation/schedules/:id/run-now', async (req, res) => {
    try {
      const id = Number(req.params.id);
      const result = await runScheduledJobNow(db, id);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to execute schedule' });
    }
  });

  app.post('/api/automation/test-telegram', async (_req, res) => {
    try {
      const result = await sendTelegramAlert(
        db,
        '✅ LeadHunter: тестовое уведомление Telegram подключено и работает.',
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Telegram test failed' });
    }
  });

  app.post('/api/automation/test-webhook', async (_req, res) => {
    try {
      const result = await sendWebhookEvent(db, 'test_connection', {
        app: 'LeadHunter',
        ok: true,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Webhook test failed' });
    }
  });

  // Encrypted Secrets Vault (Masked-only responses!)
  app.get('/api/settings/secrets', (_req, res) => {
    try {
      res.json({ secrets: listSecretsStatus(db) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to read secrets status' });
    }
  });

  app.put('/api/settings/secrets', async (req, res) => {
    try {
      const body = req.body as { secrets?: Record<string, string> };
      const updates = body?.secrets && typeof body.secrets === 'object' ? body.secrets : {};
      const verifiedEntries: Array<[SupportedSecretKey, string]> = [];

      for (const [keyName, value] of Object.entries(updates)) {
        if (!isSupportedSecretKey(keyName) || typeof value !== 'string') continue;
        const trimmed = value.trim();
        if (!trimmed) continue;
        const verifiedClean = await verifySecretConnection(keyName, trimmed);
        verifiedEntries.push([keyName, verifiedClean]);
      }

      if (verifiedEntries.length === 0) {
        res.status(400).json({ error: 'Укажите хотя бы один корректный ключ для сохранения.' });
        return;
      }

      for (const [keyName, verifiedClean] of verifiedEntries) {
        setEncryptedSecret(db, keyName, verifiedClean);
      }
      try {
        db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      } catch {
        // non-fatal if another connection holds a read lock
      }
      resetProviderState();
      logActivity(db, 'info', 'security', 'Verified and encrypted secrets updated via Settings UI');
      res.json({ secrets: listSecretsStatus(db), providers: getProviderAvailability(db) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to validate or save secrets' });
    }
  });

  app.delete('/api/settings/secrets/:keyName', (req, res) => {
    try {
      const { keyName } = req.params;
      if (!isSupportedSecretKey(keyName)) {
        res.status(400).json({ error: 'Unsupported secret key name.' });
        return;
      }
      deleteEncryptedSecret(db, keyName);
      try {
        db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      } catch {
        // non-fatal if another connection holds a read lock
      }
      resetProviderState();
      res.json({ secrets: listSecretsStatus(db), providers: getProviderAvailability(db) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete secret' });
    }
  });

  // Settings & Database Maintenance
  app.get('/api/settings', (_req, res) => {
    try {
      res.json(buildSettingsSnapshot(db));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load settings' });
    }
  });

  app.put('/api/settings', (req, res) => {
    try {
      const body = req.body as {
        workspaceName?: string;
        aiProvider?: string;
        aiModels?: Partial<Record<ConcreteAiProvider, string>>;
        weakWebsiteThreshold?: number;
        minAutoAiScore?: number;
        aiRpmDelayMs?: number;
        autoPipelineOnImport?: boolean;
        autoAiOnImport?: boolean;
        maxAutoAiPerDay?: number;
        workerEnabled?: boolean;
        scoringWeights?: {
          need?: number;
          commercial?: number;
          activity?: number;
          contactability?: number;
          priorityAMin?: number;
          priorityBMin?: number;
        };
        geoleadscraperBackendUrl?: string;
        geoleadscraperMcpPath?: string;
      };

      if (typeof body.workspaceName === 'string' && body.workspaceName.trim()) {
        setSetting(db, 'workspace_name', body.workspaceName.trim());
      }
      if (body.aiProvider && (ALLOWED_AI_PROVIDERS as string[]).includes(body.aiProvider)) {
        setSetting(db, 'ai_provider', body.aiProvider);
      }
      if (body.aiModels && typeof body.aiModels === 'object') {
        for (const prov of ['gemini', 'groq', 'openrouter', 'ollama'] as ConcreteAiProvider[]) {
          const val = body.aiModels[prov];
          if (typeof val === 'string' && val.trim()) {
            setSetting(db, `ai_model_${prov}`, val.trim());
          }
        }
      }
      if (
        typeof body.weakWebsiteThreshold === 'number' &&
        Number.isFinite(body.weakWebsiteThreshold) &&
        body.weakWebsiteThreshold >= 10 &&
        body.weakWebsiteThreshold <= 95
      ) {
        setSetting(db, 'weak_website_threshold', String(Math.round(body.weakWebsiteThreshold)));
      }
      if (
        typeof body.minAutoAiScore === 'number' &&
        Number.isFinite(body.minAutoAiScore) &&
        body.minAutoAiScore >= 0 &&
        body.minAutoAiScore <= 100
      ) {
        setSetting(db, 'min_auto_ai_score', String(Math.round(body.minAutoAiScore)));
      }
      if (
        typeof body.aiRpmDelayMs === 'number' &&
        Number.isFinite(body.aiRpmDelayMs) &&
        body.aiRpmDelayMs >= 500 &&
        body.aiRpmDelayMs <= 60000
      ) {
        setSetting(db, 'ai_rpm_delay_ms', String(Math.round(body.aiRpmDelayMs)));
      }
      if (typeof body.autoPipelineOnImport === 'boolean') {
        setSetting(db, 'auto_pipeline_on_import', body.autoPipelineOnImport ? '1' : '0');
      }
      if (typeof body.autoAiOnImport === 'boolean') {
        setSetting(db, 'auto_ai_on_import', body.autoAiOnImport ? '1' : '0');
      }
      if (
        typeof body.maxAutoAiPerDay === 'number' &&
        Number.isFinite(body.maxAutoAiPerDay) &&
        body.maxAutoAiPerDay >= 0 &&
        body.maxAutoAiPerDay <= 1000
      ) {
        setSetting(db, 'max_auto_ai_per_day', String(Math.round(body.maxAutoAiPerDay)));
      }
      if (typeof body.workerEnabled === 'boolean') {
        setWorkerEnabled(db, body.workerEnabled);
      }
      if (body.scoringWeights && typeof body.scoringWeights === 'object') {
        const w = body.scoringWeights;
        if (typeof w.need === 'number' && w.need >= 0) setSetting(db, 'score_weight_need', String(Math.round(w.need)));
        if (typeof w.commercial === 'number' && w.commercial >= 0) {
          setSetting(db, 'score_weight_commercial', String(Math.round(w.commercial)));
        }
        if (typeof w.activity === 'number' && w.activity >= 0) {
          setSetting(db, 'score_weight_activity', String(Math.round(w.activity)));
        }
        if (typeof w.contactability === 'number' && w.contactability >= 0) {
          setSetting(db, 'score_weight_contactability', String(Math.round(w.contactability)));
        }
        if (typeof w.priorityAMin === 'number' && w.priorityAMin >= 50 && w.priorityAMin <= 100) {
          setSetting(db, 'priority_a_min', String(Math.round(w.priorityAMin)));
        }
        if (typeof w.priorityBMin === 'number' && w.priorityBMin >= 20 && w.priorityBMin <= 99) {
          setSetting(db, 'priority_b_min', String(Math.round(w.priorityBMin)));
        }
      }
      if (typeof body.geoleadscraperBackendUrl === 'string' && body.geoleadscraperBackendUrl.trim()) {
        try {
          const parsed = new URL(body.geoleadscraperBackendUrl.trim());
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
      if (typeof body.geoleadscraperMcpPath === 'string') {
        setSetting(db, 'geoleadscraper_mcp_path', body.geoleadscraperMcpPath.trim());
      }

      res.json(buildSettingsSnapshot(db));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save settings' });
    }
  });

  app.get('/api/database/backup', (_req, res) => {
    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      const dbFile = getDbPath();
      if (!fs.existsSync(dbFile)) {
        res.status(404).json({ error: 'SQLite database file not found.' });
        return;
      }
      res.download(dbFile, `leadhunter-backup-${new Date().toISOString().slice(0, 10)}.db`);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Database backup failed' });
    }
  });

  app.post('/api/database/integrity-check', (_req, res) => {
    try {
      const rows = db.prepare('PRAGMA integrity_check').all() as Array<{ integrity_check: string }>;
      const result = rows.map((r) => r.integrity_check);
      const ok = result.length === 1 && result[0] === 'ok';
      const pageCount = (db.prepare('PRAGMA page_count').get() as { page_count: number }).page_count;
      const dbFile = getDbPath();
      const sizeBytes = fs.existsSync(dbFile) ? fs.statSync(dbFile).size : 0;
      res.json({ ok, result, pageCount, sizeBytes });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Integrity check failed' });
    }
  });

  registerOutreachRoutes(app, db);

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  // Vite middleware in dev or static dist in production
  const appRoot = process.env.LEADHUNTER_APP_ROOT
    ? path.resolve(process.env.LEADHUNTER_APP_ROOT)
    : process.cwd();
  const distPath = path.resolve(appRoot, 'dist');
  const isProd =
    process.env.NODE_ENV === 'production' && fs.existsSync(path.join(distPath, 'index.html'));

  let viteServer: { close: () => Promise<void> } | null = null;
  if (!options.skipVite) {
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
      viteServer = vite;
      app.use(vite.middlewares);
    }
  }

  const targetPort = options.port ?? (Number(process.env.PORT) || 3000);
  const targetHost = options.host ?? (process.env.HOST?.trim() || '0.0.0.0');

  const httpServer = await new Promise<Server>((resolve, reject) => {
    const srv = app.listen(targetPort, targetHost, () => resolve(srv));
    srv.once('error', reject);
  });

  const addr = httpServer.address();
  const boundPort =
    typeof addr === 'object' && addr !== null ? (addr as AddressInfo).port : targetPort;

  console.log(`LeadHunter server running on http://${targetHost}:${boundPort}`);

  const shutdown = () => {
    engine.shutdown();
    stopScheduler();
    stopWorker();
    stopSenderEngine();
    stopImapListener();
    stopTelegramBotPolling();
    if (viteServer) {
      const toClose = viteServer;
      viteServer = null;
      void toClose.close().catch(() => {
        // ignore close error during shutdown
      });
    }
    try {
      httpServer.closeAllConnections?.();
    } catch {
      // ignore if unsupported
    }
    try {
      httpServer.close();
    } catch {
      // ignore already closed
    }
    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } catch {
      // ignore checkpoint error during shutdown
    }
    closeDb();
  };

  return { port: boundPort, server: httpServer, shutdown };
}

if (process.env.LEADHUNTER_EMBEDDED !== '1') {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
