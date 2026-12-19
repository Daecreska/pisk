import type { DatabaseSync } from 'node:sqlite';
import { AiServiceError, getProviderAvailability, runRealAiAnalysis, type AiProvider } from '../aiAnalyzer.ts';
import { fetchWithSsrfRedirectGuard, runRealWebsiteAudit, validatePublicHttpUrl } from '../auditor.ts';
import { getSetting } from '../queries.ts';
import { recalculateBusinessScore } from '../scoring.ts';
import { AvitoAdapter } from './adapters/avitoAdapter.ts';
import { buildUnifiedQuery, terminateAllWorkerProcesses } from './adapters/baseAdapter.ts';
import { ChatImportAdapter } from './adapters/chatImportAdapter.ts';
import { GoogleMapsAdapter } from './adapters/googleMapsAdapter.ts';
import { OpenStreetMapAdapter } from './adapters/openStreetMapAdapter.ts';
import { TwoGisAdapter } from './adapters/twoGisAdapter.ts';
import { VKAdapter } from './adapters/vkAdapter.ts';
import { YandexMapsAdapter } from './adapters/yandexMapsAdapter.ts';
import { mergeAndImportLeads } from './deduplicator.ts';
import { getRuntimeDiagnostics } from './runtimeDiagnostics.ts';
import type {
  AdapterAvailability,
  BatchOptions,
  LeadRecord,
  SourceAdapter,
  SourceId,
  SourceJobStatus,
} from './types.ts';

export class MultiSourceEngine {
  private db: DatabaseSync;
  private adapters: Map<SourceId, SourceAdapter>;
  private runningControllers = new Map<number, AbortController>();
  private pumping = false;
  private initialized = false;
  private stopped = false;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.adapters = new Map<SourceId, SourceAdapter>([
      ['openstreetmap', new OpenStreetMapAdapter(db)],
      ['google_maps', new GoogleMapsAdapter(db)],
      ['2gis', new TwoGisAdapter(db)],
      ['yandex_maps', new YandexMapsAdapter(db)],
      ['avito', new AvitoAdapter(db)],
      ['vk', new VKAdapter(db)],
      ['chat_import', new ChatImportAdapter()],
    ]);
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    for (const adapter of this.adapters.values()) {
      await adapter.initialize();
    }
    this.recoverInterruptedJobs();
    this.initialized = true;
  }

  recoverInterruptedJobs(): number {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(`
        UPDATE source_jobs
        SET status = 'interrupted',
            error_message = COALESCE(error_message, 'Interrupted by server restart. Click Resume to continue.'),
            updated_at = ?
        WHERE status IN ('initializing', 'connecting', 'collecting', 'importing', 'post_processing')
      `)
      .run(now);

    this.db
      .prepare(`
        UPDATE search_batches
        SET status = 'interrupted', updated_at = ?
        WHERE status = 'running'
      `)
      .run(now);

    return Number(res.changes);
  }

  getAdapter(source: SourceId): SourceAdapter | undefined {
    return this.adapters.get(source);
  }

  async getAllSourcesStatus(forceRefresh = false) {
    const diagnostics = await getRuntimeDiagnostics(this.db, forceRefresh);
    const sources: AdapterAvailability[] = [];
    for (const adapter of this.adapters.values()) {
      sources.push(await adapter.checkAvailability());
    }
    return { diagnostics, sources };
  }

  createBatch(input: {
    countries: string[];
    cities: string[];
    categories: string[];
    sources: SourceId[];
    perSourceLimit?: number;
    totalLimit?: number | null;
    maxConcurrency?: number;
    options: BatchOptions;
  }): { batchId: string; totalJobs: number } {
    const cities = input.cities.map((c) => c.trim()).filter(Boolean);
    const categories = input.categories.map((c) => c.trim()).filter(Boolean);
    const countries = input.countries.map((c) => c.trim()).filter(Boolean);
    const validSources = input.sources.filter(
      (s): s is SourceId => s !== 'chat_import' && this.adapters.has(s),
    );

    if (cities.length === 0) throw new Error('Выберите или введите хотя бы один город.');
    if (categories.length === 0) throw new Error('Выберите хотя бы одну категорию бизнеса.');
    if (validSources.length === 0) throw new Error('Выберите хотя бы один активный источник поиска.');

    const perSourceLimit = Math.min(Math.max(1, Math.round(input.perSourceLimit ?? 30)), 500);
    const totalLimit =
      typeof input.totalLimit === 'number' && Number.isFinite(input.totalLimit) && input.totalLimit > 0
        ? Math.min(Math.round(input.totalLimit), 50000)
        : null;
    const maxConcurrency = Math.min(Math.max(1, Math.round(input.maxConcurrency ?? 2)), 5);

    const countryList = countries.length > 0 ? countries : [''];
    const batchId = `msbatch_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date().toISOString();

    const combinations: Array<{
      country: string;
      city: string;
      category: string;
      source: SourceId;
    }> = [];
    for (const country of countryList) {
      for (const city of cities) {
        for (const category of categories) {
          for (const source of validSources) {
            combinations.push({ country, city, category, source });
          }
        }
      }
    }

    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(`
          INSERT INTO search_batches (
            batch_id, countries_json, cities_json, categories_json, sources_json,
            per_source_limit, total_limit, max_concurrency, options_json, status,
            total_jobs, created_at, started_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, ?, ?)
        `)
        .run(
          batchId,
          JSON.stringify(countries),
          JSON.stringify(cities),
          JSON.stringify(categories),
          JSON.stringify(validSources),
          perSourceLimit,
          totalLimit,
          maxConcurrency,
          JSON.stringify(input.options),
          combinations.length,
          now,
          now,
          now,
        );

      const insertJob = this.db.prepare(`
        INSERT INTO source_jobs (
          batch_id, source, country, city, category, query, requested_limit,
          status, supports_cancel, supports_progress, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?)
      `);

      const insertItem = this.db.prepare(`
        INSERT INTO search_batch_items (
          batch_id, source_job_id, source, country, city, category, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'queued', ?)
      `);

      for (const combo of combinations) {
        const adapter = this.adapters.get(combo.source)!;
        const query = buildUnifiedQuery(combo.category, combo.city, combo.country);
        const info = insertJob.run(
          batchId,
          combo.source,
          combo.country,
          combo.city,
          combo.category,
          query,
          perSourceLimit,
          adapter.supportsCancel ? 1 : 0,
          adapter.supportsProgress ? 1 : 0,
          now,
        );
        const jobId = Number(info.lastInsertRowid);
        insertItem.run(
          batchId,
          jobId,
          combo.source,
          combo.country,
          combo.city,
          combo.category,
          now,
        );
      }

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    void this.pumpQueue();
    return { batchId, totalJobs: combinations.length };
  }

  private async pumpQueue(): Promise<void> {
    if (this.pumping || this.stopped) return;
    this.pumping = true;
    try {
      while (!this.stopped) {
        const activeBatches = this.db
          .prepare("SELECT batch_id, max_concurrency FROM search_batches WHERE status = 'running'")
          .all() as Array<{ batch_id: string; max_concurrency: number }>;

        const maxConc =
          activeBatches.length > 0
            ? Math.max(...activeBatches.map((b) => b.max_concurrency || 2))
            : 2;

        if (this.runningControllers.size >= maxConc) {
          await new Promise((r) => setTimeout(r, 250));
          continue;
        }

        const nextJob = this.db
          .prepare(`
            SELECT sj.*
            FROM source_jobs sj
            JOIN search_batches sb ON sb.batch_id = sj.batch_id
            WHERE sj.status = 'queued' AND sb.status = 'running'
            ORDER BY sj.id ASC
            LIMIT 1
          `)
          .get() as
          | {
              id: number;
              batch_id: string;
              source: SourceId;
              country: string;
              city: string;
              category: string;
              query: string;
              requested_limit: number;
            }
          | undefined;

        if (!nextJob) {
          if (this.runningControllers.size === 0) break;
          await new Promise((r) => setTimeout(r, 250));
          continue;
        }

        const ctrl = new AbortController();
        this.runningControllers.set(nextJob.id, ctrl);
        void this.executeSingleJob(nextJob, ctrl);
      }
    } finally {
      this.pumping = false;
    }
  }

  private updateJob(
    jobId: number,
    patch: Partial<{
      status: SourceJobStatus;
      progress_current: number | null;
      progress_total: number | null;
      found_count: number;
      imported_count: number;
      duplicate_count: number;
      error_count: number;
      duration_ms: number;
      post_process_summary: string | null;
      error_message: string | null;
      started_at: string;
      finished_at: string | null;
    }>,
  ): void {
    const fields = ['updated_at = ?'];
    const params: Array<string | number | null> = [new Date().toISOString()];
    const push = (col: string, val: string | number | null | undefined) => {
      if (val !== undefined) {
        fields.push(`${col} = ?`);
        params.push(val);
      }
    };
    push('status', patch.status);
    push('progress_current', patch.progress_current);
    push('progress_total', patch.progress_total);
    push('found_count', patch.found_count);
    push('imported_count', patch.imported_count);
    push('duplicate_count', patch.duplicate_count);
    push('error_count', patch.error_count);
    push('duration_ms', patch.duration_ms);
    push('post_process_summary', patch.post_process_summary);
    push('error_message', patch.error_message);
    push('started_at', patch.started_at);
    push('finished_at', patch.finished_at);
    params.push(jobId);

    this.db.prepare(`UPDATE source_jobs SET ${fields.join(', ')} WHERE id = ?`).run(...params);
    if (patch.status) {
      this.db
        .prepare('UPDATE search_batch_items SET status = ? WHERE source_job_id = ?')
        .run(patch.status, jobId);
    }
  }

  private refreshBatchStats(batchId: string): void {
    const batch = this.db
      .prepare('SELECT * FROM search_batches WHERE batch_id = ?')
      .get(batchId) as { status: string; total_jobs: number; started_at: string | null } | undefined;
    if (!batch) return;

    const agg = this.db
      .prepare(`
        SELECT
          SUM(CASE WHEN status IN ('completed', 'partially_completed') THEN 1 ELSE 0 END) AS completed_jobs,
          SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_jobs,
          SUM(CASE WHEN status IN ('queued', 'initializing', 'connecting', 'collecting', 'importing', 'post_processing') THEN 1 ELSE 0 END) AS active_jobs,
          SUM(CASE WHEN status = 'paused' THEN 1 ELSE 0 END) AS paused_jobs,
          SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_jobs,
          SUM(found_count) AS found_count,
          SUM(imported_count) AS imported_count,
          SUM(duplicate_count) AS duplicate_count,
          SUM(error_count) AS error_count
        FROM source_jobs
        WHERE batch_id = ?
      `)
      .get(batchId) as Record<string, number | null>;

    const now = new Date().toISOString();
    let nextStatus = batch.status;
    let finishedAt: string | null = null;

    if ((agg.active_jobs ?? 0) === 0 && batch.status !== 'paused') {
      if ((agg.paused_jobs ?? 0) > 0) {
        nextStatus = 'paused';
      } else if ((agg.cancelled_jobs ?? 0) === batch.total_jobs) {
        nextStatus = 'cancelled';
        finishedAt = now;
      } else if ((agg.failed_jobs ?? 0) === batch.total_jobs) {
        nextStatus = 'failed';
        finishedAt = now;
      } else if ((agg.failed_jobs ?? 0) > 0 || (agg.cancelled_jobs ?? 0) > 0) {
        nextStatus = 'partially_completed';
        finishedAt = now;
      } else {
        nextStatus = 'completed';
        finishedAt = now;
      }
    }

    this.db
      .prepare(`
        UPDATE search_batches SET
          status = ?, completed_jobs = ?, failed_jobs = ?,
          found_count = ?, imported_count = ?, duplicate_count = ?, error_count = ?,
          finished_at = COALESCE(?, finished_at), updated_at = ?
        WHERE batch_id = ?
      `)
      .run(
        nextStatus,
        agg.completed_jobs ?? 0,
        agg.failed_jobs ?? 0,
        agg.found_count ?? 0,
        agg.imported_count ?? 0,
        agg.duplicate_count ?? 0,
        agg.error_count ?? 0,
        finishedAt,
        now,
        batchId,
      );
  }

  private async executeSingleJob(
    job: {
      id: number;
      batch_id: string;
      source: SourceId;
      country: string;
      city: string;
      category: string;
      query: string;
      requested_limit: number;
    },
    ctrl: AbortController,
  ): Promise<void> {
    const startMs = Date.now();
    const startedAt = new Date().toISOString();
    const logs: string[] = [];

    const runInfo = this.db
      .prepare(`
        INSERT INTO source_runs (source_job_id, source, transport, status, logs_json, started_at)
        VALUES (?, ?, 'adapter', 'running', '[]', ?)
      `)
      .run(job.id, job.source, startedAt);
    const runId = Number(runInfo.lastInsertRowid);

    const appendLog = (msg: string) => {
      logs.push(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);
      this.db
        .prepare('UPDATE source_runs SET logs_json = ? WHERE id = ?')
        .run(JSON.stringify(logs.slice(-60)), runId);
    };

    try {
      const batchRow = this.db
        .prepare('SELECT options_json, total_limit, imported_count FROM search_batches WHERE batch_id = ?')
        .get(job.batch_id) as
        | { options_json: string; total_limit: number | null; imported_count: number }
        | undefined;

      if (batchRow?.total_limit && batchRow.imported_count >= batchRow.total_limit) {
        this.updateJob(job.id, {
          status: 'completed',
          post_process_summary: `Skipped: batch total_limit (${batchRow.total_limit}) already reached.`,
          started_at: startedAt,
          finished_at: new Date().toISOString(),
          duration_ms: Date.now() - startMs,
        });
        return;
      }

      const options = (batchRow ? JSON.parse(batchRow.options_json) : {}) as Partial<BatchOptions>;
      const adapter = this.adapters.get(job.source);
      if (!adapter) {
        throw new Error(`No adapter registered for source: ${job.source}`);
      }

      this.updateJob(job.id, { status: 'initializing', started_at: startedAt, error_message: null });
      const availability = await adapter.checkAvailability();
      appendLog(`Adapter check: ${availability.mode} (status=${availability.status})`);

      this.updateJob(job.id, { status: 'collecting' });
      const effectiveLimit = batchRow?.total_limit
        ? Math.min(job.requested_limit, Math.max(1, batchRow.total_limit - batchRow.imported_count))
        : job.requested_limit;

      let collected: LeadRecord[] = await adapter.startSearch({
        jobId: job.id,
        country: job.country,
        city: job.city,
        category: job.category,
        query: job.query,
        limit: effectiveLimit,
        signal: ctrl.signal,
        onLog: appendLog,
        onProgress: (p) => {
          this.updateJob(job.id, {
            progress_current: p.current,
            progress_total: p.total,
          });
        },
      });

      if (batchRow?.total_limit) {
        const remaining = Math.max(0, batchRow.total_limit - batchRow.imported_count);
        collected = collected.slice(0, remaining);
      }

      // Optional Contact Enrichment from company's own public website (within SSRF redirect guard)
      const summaryParts: string[] = [];
      if (options.enrichMissingContacts && collected.length > 0 && !ctrl.signal.aborted) {
        let enriched = 0;
        for (const lead of collected.slice(0, 25)) {
          if (ctrl.signal.aborted) break;
          if (!lead.website || (lead.email && lead.phone)) continue;
          try {
            const { response: resp } = await fetchWithSsrfRedirectGuard(lead.website, {
              timeoutMs: 4500,
              maxRedirects: 4,
              headers: { 'User-Agent': 'LeadHunterEnricher/1.0' },
            });
            if (!resp.ok) continue;
            const rawHtml = await resp.text();
            const html = rawHtml.slice(0, 512 * 1024);
            if (!lead.email) {
              const mailMatch = html.match(/mailto:([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i);
              if (mailMatch) {
                lead.email = mailMatch[1].toLowerCase();
                lead.field_provenance.email = 'website_enrichment';
                enriched++;
              }
            }
            if (!lead.phone) {
              const telMatch = html.match(/tel:([+\d()\s\-]{7,20})/i);
              if (telMatch) {
                lead.phone = telMatch[1].trim();
                lead.field_provenance.phone = 'website_enrichment';
                enriched++;
              }
            }
          } catch {
            // Skip unreachable or private sites safely
          }
        }
        if (enriched > 0) summaryParts.push(`Contacts enriched: ${enriched}`);
      }

      // Deduplicate & Import into SQLite businesses + business_sources
      this.updateJob(job.id, { status: 'importing', found_count: collected.length });
      const importRes = mergeAndImportLeads(this.db, job.id, collected);
      appendLog(
        `SQLite merge: found=${importRes.found}, new=${importRes.imported}, deduped=${importRes.duplicates}, errors=${importRes.errors}`,
      );

      this.updateJob(job.id, {
        found_count: importRes.found,
        imported_count: importRes.imported,
        duplicate_count: importRes.duplicates,
        error_count: importRes.errors,
      });

      // Post-processing: Website Audit -> AI Analysis & Lead Scoring
      const targetBizIds = importRes.touchedBusinessIds;
      const warnings: string[] = [];

      if (
        targetBizIds.length > 0 &&
        (options.runWebsiteAudit || options.runAiAnalysis || options.updateLeadScores) &&
        !ctrl.signal.aborted
      ) {
        this.updateJob(job.id, { status: 'post_processing' });

        if (options.runWebsiteAudit) {
          const threshold = Number(getSetting(this.db, 'weak_website_threshold', '60')) || 60;
          let audited = 0;
          for (const bizId of targetBizIds) {
            if (ctrl.signal.aborted) break;
            const biz = this.db
              .prepare('SELECT website, audit_score FROM businesses WHERE id = ?')
              .get(bizId) as { website: string | null; audit_score: number | null } | undefined;
            if (!biz?.website || biz.audit_score !== null) continue;
            try {
              await validatePublicHttpUrl(biz.website);
              await runRealWebsiteAudit(this.db, bizId, threshold);
              audited++;
            } catch {
              // Skip unreachable/restricted sites
            }
          }
          summaryParts.push(`Audited: ${audited}`);
        }

        if (options.updateLeadScores) {
          let scored = 0;
          for (const bizId of targetBizIds) {
            if (ctrl.signal.aborted) break;
            try {
              recalculateBusinessScore(this.db, bizId);
              scored++;
            } catch (scoreErr) {
              warnings.push(scoreErr instanceof Error ? scoreErr.message : 'Score update error');
            }
          }
          summaryParts.push(`Scored: ${scored}`);
        }

        if (options.runAiAnalysis) {
          const provider = getSetting(this.db, 'ai_provider', 'auto') as AiProvider;
          const avail = getProviderAvailability(this.db);
          const configured =
            provider === 'auto'
              ? avail.geminiConfigured ||
                avail.groqConfigured ||
                avail.openrouterConfigured ||
                avail.ollamaConfigured
              : provider === 'gemini'
                ? avail.geminiConfigured
                : provider === 'groq'
                  ? avail.groqConfigured
                  : provider === 'openrouter'
                    ? avail.openrouterConfigured
                    : avail.ollamaConfigured;
          if (!configured) {
            warnings.push(`AI (${provider}) skipped: API key not configured.`);
          } else {
            let analyzed = 0;
            const cap = Math.min(targetBizIds.length, 10);
            for (let i = 0; i < cap; i++) {
              if (ctrl.signal.aborted) break;
              const bizId = targetBizIds[i];
              const exists = this.db
                .prepare('SELECT id FROM ai_analyses WHERE business_id = ? LIMIT 1')
                .get(bizId);
              if (exists) continue;
              try {
                await runRealAiAnalysis(this.db, bizId, provider);
                analyzed++;
                await new Promise((r) => setTimeout(r, 350));
              } catch (aiErr) {
                if (aiErr instanceof AiServiceError && aiErr.code === 'RATE_LIMIT') {
                  warnings.push('AI rate limit reached during batch.');
                  break;
                }
                warnings.push(aiErr instanceof Error ? aiErr.message : 'AI error');
                break;
              }
            }
            summaryParts.push(`AI analyzed: ${analyzed}`);
          }
        }
      }

      const finalStatus: SourceJobStatus =
        warnings.length > 0 || importRes.errors > 0 ? 'partially_completed' : 'completed';

      this.updateJob(job.id, {
        status: finalStatus,
        post_process_summary: summaryParts.length > 0 ? summaryParts.join(' · ') : null,
        error_message: warnings.length > 0 ? warnings.join(' | ') : null,
        finished_at: new Date().toISOString(),
        duration_ms: Date.now() - startMs,
      });

      this.db
        .prepare('UPDATE source_runs SET status = ?, logs_json = ?, finished_at = ? WHERE id = ?')
        .run(finalStatus, JSON.stringify(logs.slice(-60)), new Date().toISOString(), runId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isCancelled = ctrl.signal.aborted || /cancelled/i.test(msg);
      const status: SourceJobStatus = isCancelled ? 'cancelled' : 'failed';
      appendLog(`Error: ${msg}`);

      this.db
        .prepare('INSERT INTO source_errors (source_job_id, source, error_code, message, occurred_at) VALUES (?, ?, ?, ?, ?)')
        .run(job.id, job.source, status.toUpperCase(), msg, new Date().toISOString());

      this.updateJob(job.id, {
        status,
        error_count: 1,
        error_message: msg,
        finished_at: new Date().toISOString(),
        duration_ms: Date.now() - startMs,
      });

      this.db
        .prepare('UPDATE source_runs SET status = ?, logs_json = ?, finished_at = ? WHERE id = ?')
        .run(status, JSON.stringify(logs.slice(-60)), new Date().toISOString(), runId);
    } finally {
      this.runningControllers.delete(job.id);
      if (!this.stopped) {
        this.refreshBatchStats(job.batch_id);
      }
    }
  }

  pauseBatch(batchId: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare("UPDATE search_batches SET status = 'paused', updated_at = ? WHERE batch_id = ?")
      .run(now, batchId);
    this.db
      .prepare("UPDATE source_jobs SET status = 'paused', updated_at = ? WHERE batch_id = ? AND status = 'queued'")
      .run(now, batchId);
    this.db
      .prepare("UPDATE search_batch_items SET status = 'paused' WHERE batch_id = ? AND status = 'queued'")
      .run(batchId);
  }

  resumeBatch(batchId: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare("UPDATE search_batches SET status = 'running', updated_at = ? WHERE batch_id = ?")
      .run(now, batchId);
    this.db
      .prepare("UPDATE source_jobs SET status = 'queued', error_message = NULL, updated_at = ? WHERE batch_id = ? AND status IN ('paused', 'interrupted')")
      .run(now, batchId);
    this.db
      .prepare("UPDATE search_batch_items SET status = 'queued' WHERE batch_id = ? AND status IN ('paused', 'interrupted')")
      .run(batchId);
    void this.pumpQueue();
  }

  async cancelBatch(batchId: string): Promise<void> {
    const now = new Date().toISOString();
    this.db
      .prepare("UPDATE source_jobs SET status = 'cancelled', finished_at = ?, updated_at = ? WHERE batch_id = ? AND status IN ('queued', 'paused', 'interrupted')")
      .run(now, now, batchId);

    const active = this.db
      .prepare("SELECT id, source FROM source_jobs WHERE batch_id = ? AND status IN ('initializing', 'connecting', 'collecting', 'importing', 'post_processing')")
      .all(batchId) as Array<{ id: number; source: SourceId }>;

    for (const job of active) {
      const ctrl = this.runningControllers.get(job.id);
      if (ctrl) ctrl.abort();
      const adapter = this.adapters.get(job.source);
      if (adapter) await adapter.cancelSearch(job.id);
    }

    this.db
      .prepare("UPDATE search_batches SET status = 'cancelled', finished_at = ?, updated_at = ? WHERE batch_id = ?")
      .run(now, now, batchId);
    this.refreshBatchStats(batchId);
  }

  retryFailedInBatch(batchId: string): number {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(`
        UPDATE source_jobs
        SET status = 'queued', error_count = 0, error_message = NULL, finished_at = NULL, updated_at = ?
        WHERE batch_id = ? AND status IN ('failed', 'cancelled', 'interrupted')
      `)
      .run(now, batchId);
    if (Number(res.changes) > 0) {
      this.db
        .prepare("UPDATE search_batches SET status = 'running', finished_at = NULL, updated_at = ? WHERE batch_id = ?")
        .run(now, batchId);
      void this.pumpQueue();
    }
    return Number(res.changes);
  }

  listBatches() {
    return this.db
      .prepare('SELECT * FROM search_batches ORDER BY id DESC LIMIT 40')
      .all();
  }

  listJobs(batchId?: string) {
    if (batchId) {
      return this.db
        .prepare('SELECT * FROM source_jobs WHERE batch_id = ? ORDER BY id ASC')
        .all(batchId);
    }
    return this.db
      .prepare('SELECT * FROM source_jobs ORDER BY id DESC LIMIT 120')
      .all();
  }

  getJobDetails(jobId: number) {
    const job = this.db.prepare('SELECT * FROM source_jobs WHERE id = ?').get(jobId);
    const runs = this.db
      .prepare('SELECT * FROM source_runs WHERE source_job_id = ? ORDER BY id DESC')
      .all(jobId);
    const errors = this.db
      .prepare('SELECT * FROM source_errors WHERE source_job_id = ? ORDER BY id DESC')
      .all(jobId);
    return { job, runs, errors };
  }

  shutdown(): void {
    this.stopped = true;
    for (const ctrl of this.runningControllers.values()) {
      ctrl.abort();
    }
    terminateAllWorkerProcesses();
  }
}
