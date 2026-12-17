import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  AiServiceError,
  getProviderAvailability,
  runRealAiAnalysis,
  type AiProvider,
} from './aiAnalyzer.ts';
import { runRealWebsiteAudit, validatePublicHttpUrl } from './auditor.ts';
import { importGeoLeadScraperRecords } from './importer.ts';
import { detectChromiumBinary, identifyBrowserName } from './leadEngine/runtimeDiagnostics.ts';
import { getSetting } from './queries.ts';
import { recalculateBusinessScore } from './scoring.ts';
import { getSecret } from './secrets.ts';

export type GeoPlatform = 'google_maps' | 'yandex_maps' | 'gis';

export type SearchJobStatus =
  | 'initializing'
  | 'connecting'
  | 'waiting_extension'
  | 'collecting'
  | 'enriching'
  | 'importing'
  | 'post_processing'
  | 'completed'
  | 'partially_completed'
  | 'failed'
  | 'cancelled_waiting';

export interface SearchJobOptions {
  enrichMissingContacts: boolean;
  runWebsiteAudit: boolean;
  runAiAnalysis: boolean;
  updateLeadScores: boolean;
}

export interface SearchJobRow {
  id: number;
  batch_id: string;
  city: string;
  category: string;
  platform: GeoPlatform;
  query: string;
  requested_limit: number | null;
  external_job_id: string | null;
  transport: 'mcp' | 'http';
  status: SearchJobStatus;
  found_count: number;
  processed_count: number;
  imported_count: number;
  duplicate_count: number;
  error_count: number;
  options_json: string;
  post_process_summary: string | null;
  error_message: string | null;
  started_at: string;
  finished_at: string | null;
  updated_at: string;
}

export interface ComponentStatus {
  id:
    | 'express_backend'
    | 'sqlite'
    | 'geoleadscraper_backend'
    | 'mcp_connection'
    | 'chrome'
    | 'geoleadscraper_extension';
  name: string;
  status: 'connected' | 'disconnected' | 'unknown';
  detail: string;
  checkedAt: string;
  instructions?: string;
}

export interface IntegrationStatusPayload {
  backendUrl: string;
  mcpServerPath: string;
  checkedAt: string;
  components: ComponentStatus[];
}

const activeAborts = new Map<number, AbortController>();

export function getPlatformLabel(platform: GeoPlatform): string {
  switch (platform) {
    case 'yandex_maps':
      return 'Yandex Maps';
    case 'gis':
      return '2GIS';
    case 'google_maps':
    default:
      return 'Google Maps';
  }
}

export function buildSearchQuery(category: string, city: string): string {
  const cleanCat = category.trim();
  const cleanCity = city.trim();
  if (!cleanCat) return cleanCity;
  if (!cleanCity) return cleanCat;
  const hasCyrillic = /[\u0400-\u04FF]/.test(`${cleanCat} ${cleanCity}`);
  if (hasCyrillic) {
    return `${cleanCat}, ${cleanCity}`;
  }
  return `${cleanCat} in ${cleanCity}`;
}

export function getGeoLeadScraperBackendUrl(db: DatabaseSync): string {
  const saved = getSetting(db, 'geoleadscraper_backend_url', '');
  const raw = (saved || process.env.GEOLEADSCRAPER_API_URL || 'http://localhost:5050').trim();
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return 'http://localhost:5050';
    }
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return 'http://localhost:5050';
  }
}

export function resolveMcpServerPath(db: DatabaseSync): string {
  const saved = getSetting(db, 'geoleadscraper_mcp_path', '').trim();
  const resDir = process.env.LEADHUNTER_RESOURCES_DIR?.trim() || '';
  const appRoot = process.env.LEADHUNTER_APP_ROOT?.trim() || '';
  const candidates = [
    saved,
    process.env.GEOLEADSCRAPER_MCP_PATH?.trim() || '',
    appRoot ? path.join(appRoot, 'dist-server', 'geoleadscraper-mcp.mjs') : '',
    appRoot ? path.join(appRoot, 'server', 'geoleadscraper-mcp.mjs') : '',
    path.resolve(process.cwd(), 'server', 'geoleadscraper-mcp.mjs'),
    path.resolve(process.cwd(), 'dist-server', 'geoleadscraper-mcp.mjs'),
    resDir ? path.join(resDir, 'geoleadscraper-mcp.mjs') : '',
    path.resolve(process.cwd(), '../geoleadscraper/apps/api/mcp-server.mjs'),
    path.resolve(process.cwd(), 'geoleadscraper/apps/api/mcp-server.mjs'),
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return p;
    }
  }
  return path.resolve(appRoot || process.cwd(), 'server', 'geoleadscraper-mcp.mjs');
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit = {},
  timeoutMs = 3000,
): Promise<{ ok: boolean; status: number; data: T | null; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', ...(init.headers || {}) },
    });
    const text = await res.text();
    let data: T | null = null;
    try {
      data = text ? (JSON.parse(text) as T) : null;
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data, text };
  } finally {
    clearTimeout(timer);
  }
}

async function withMcpClient<T>(
  backendUrl: string,
  mcpPath: string,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  if (!fs.existsSync(mcpPath)) {
    throw new Error(`MCP server script not found at ${mcpPath}`);
  }
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [mcpPath],
    env: {
      PATH: process.env.PATH || '',
      NODE_ENV: process.env.NODE_ENV || 'development',
      BACKEND_URL: backendUrl,
      ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
    },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'leadhunter-backend', version: '1.0.0' });
  try {
    await client.connect(transport);
    return await fn(client);
  } finally {
    await client.close().catch(() => undefined);
    await transport.close().catch(() => undefined);
  }
}



export async function checkIntegrationStatus(
  db: DatabaseSync,
): Promise<IntegrationStatusPayload> {
  const checkedAt = new Date().toISOString();
  const backendUrl = getGeoLeadScraperBackendUrl(db);
  const mcpServerPath = resolveMcpServerPath(db);
  const components: ComponentStatus[] = [];

  // 1. Express Backend
  components.push({
    id: 'express_backend',
    name: 'Express backend',
    status: 'connected',
    detail: 'Express API server active on port 3000',
    checkedAt,
  });

  // 2. SQLite
  try {
    const row = db.prepare('SELECT COUNT(*) AS cnt FROM businesses').get() as { cnt: number };
    components.push({
      id: 'sqlite',
      name: 'SQLite',
      status: 'connected',
      detail: `Database accessible (${row.cnt} businesses stored)`,
      checkedAt,
    });
  } catch (err) {
    components.push({
      id: 'sqlite',
      name: 'SQLite',
      status: 'disconnected',
      detail: err instanceof Error ? err.message : 'SQLite check failed',
      checkedAt,
    });
  }

  // 3. GeoLeadScraper Backend (http://localhost:5050/)
  let backendUp = false;
  let recentJobs: Array<{ id: string; status: string; updatedAt?: number; createdAt?: number }> = [];
  try {
    const health = await fetchJsonWithTimeout<{ status?: string; service?: string }>(
      `${backendUrl}/`,
      {},
      2500,
    );
    if (health.ok && health.data?.service === 'geoleadscraper-api') {
      backendUp = true;
      components.push({
        id: 'geoleadscraper_backend',
        name: 'GeoLeadScraper backend',
        status: 'connected',
        detail: `Reachable at ${backendUrl} (${health.data.service})`,
        checkedAt,
      });
    } else if (health.ok) {
      backendUp = true;
      components.push({
        id: 'geoleadscraper_backend',
        name: 'GeoLeadScraper backend',
        status: 'connected',
        detail: `HTTP ${health.status} at ${backendUrl}`,
        checkedAt,
      });
    } else {
      components.push({
        id: 'geoleadscraper_backend',
        name: 'GeoLeadScraper backend',
        status: 'disconnected',
        detail: `Unexpected HTTP ${health.status} at ${backendUrl}`,
        checkedAt,
        instructions:
          'Запустите GeoLeadScraper API: cd apps/api && pnpm --filter mapscan_api start:dev (порт 5050).',
      });
    }
  } catch (err) {
    components.push({
      id: 'geoleadscraper_backend',
      name: 'GeoLeadScraper backend (опционально)',
      status: 'disconnected',
      detail: `Внешний мост ${backendUrl} не запущен. Он не обязателен — OpenStreetMap (Zero-Config) и API-адаптеры работают сразу без него.`,
      checkedAt,
      instructions:
        'Нужен только если вы хотите собирать карты через расширение браузера вместо встроенного OpenStreetMap или API-ключей.',
    });
  }

  // 4. MCP Connection (via @modelcontextprotocol/sdk StdioClientTransport -> mcp-server.mjs)
  try {
    const toolNames = await withMcpClient(backendUrl, mcpServerPath, async (client) => {
      const listed = await client.listTools();
      return listed.tools.map((t) => t.name);
    });
    const expected = ['collect_maps', 'extract_website_contacts', 'list_jobs'];
    const hasAll = expected.every((name) => toolNames.includes(name));
    components.push({
      id: 'mcp_connection',
      name: 'MCP connection',
      status: hasAll ? 'connected' : 'disconnected',
      detail: hasAll
        ? `Stdio MCP active (${path.basename(mcpServerPath)} · tools: ${toolNames.join(', ')})`
        : `Missing expected MCP tools (found: ${toolNames.join(', ')})`,
      checkedAt,
      instructions: hasAll
        ? undefined
        : 'Проверьте путь к mcp-server.mjs в Settings или переменную GEOLEADSCRAPER_MCP_PATH.',
    });
  } catch (err) {
    components.push({
      id: 'mcp_connection',
      name: 'MCP connection',
      status: 'disconnected',
      detail: err instanceof Error ? err.message : 'MCP handshake failed',
      checkedAt,
      instructions:
        'Убедитесь, что mcp-server.mjs существует и @modelcontextprotocol/sdk установлен на сервере.',
    });
  }

  // 5. Chromium-based browser check (Brave, Chrome, Edge, Chromium)
  const chromeExec = await detectChromiumBinary();
  if (backendUp) {
    try {
      const jobsRes = await fetchJsonWithTimeout<
        Array<{ id: string; status: string; updatedAt?: number; createdAt?: number }>
      >(`${backendUrl}/v1/jobs`, {}, 2000);
      if (jobsRes.ok && Array.isArray(jobsRes.data)) {
        recentJobs = jobsRes.data;
      }
    } catch {
      // ignore
    }
  }

  const thirtyMinAgo = Date.now() - 30 * 60 * 1000;
  const activeOrRecentClaimed = recentJobs.find(
    (j) =>
      (j.status === 'running' || j.status === 'done' || j.status === 'error') &&
      (!j.updatedAt || j.updatedAt >= thirtyMinAgo),
  );

  if (chromeExec) {
    const browserName = identifyBrowserName(chromeExec);
    components.push({
      id: 'chrome',
      name: `Browser (${browserName})`,
      status: 'connected',
      detail: `${browserName} найден (${chromeExec})`,
      checkedAt,
    });
  } else if (activeOrRecentClaimed) {
    components.push({
      id: 'chrome',
      name: 'Browser (Chrome / Brave / Edge)',
      status: 'connected',
      detail: 'External Chromium browser observed claiming GeoLeadScraper jobs',
      checkedAt,
    });
  } else {
    components.push({
      id: 'chrome',
      name: 'Browser (Chrome / Brave / Edge)',
      status: 'disconnected',
      detail: 'Локальный Chrome, Brave или Edge не обнаружен на этом хосте (для встроенного поиска браузер не нужен).',
      checkedAt,
      instructions:
        'Для встроенного OpenStreetMap и REST API браузер не требуется. В Windows-версии Brave / Chrome / Edge определяются автоматически.',
    });
  }

  // 6. GeoLeadScraper Extension (only verifiable honestly via job claim activity or backend state)
  if (!backendUp) {
    components.push({
      id: 'geoleadscraper_extension',
      name: 'GeoLeadScraper Extension',
      status: 'disconnected',
      detail: 'Cannot verify extension polling while GeoLeadScraper backend is disconnected',
      checkedAt,
      instructions:
        '1) Запустите backend на localhost:5050. 2) В Chrome откройте chrome://extensions, загрузите GeoLeadScraper (apps/extension/dist) и в Settings расширения укажите Backend URL = http://localhost:5050.',
    });
  } else if (activeOrRecentClaimed) {
    components.push({
      id: 'geoleadscraper_extension',
      name: 'GeoLeadScraper Extension',
      status: 'connected',
      detail: `Extension active: job ${activeOrRecentClaimed.id.slice(0, 8)} (${activeOrRecentClaimed.status})`,
      checkedAt,
    });
  } else {
    const stalePending = recentJobs.find(
      (j) => j.status === 'pending' && j.createdAt && Date.now() - j.createdAt > 20_000,
    );
    components.push({
      id: 'geoleadscraper_extension',
      name: 'GeoLeadScraper Extension',
      status: stalePending ? 'disconnected' : 'unknown',
      detail: stalePending
        ? `Job ${stalePending.id.slice(0, 8)} has been pending >20s without extension claim`
        : 'GeoLeadScraper API exposes no heartbeat endpoint; polling is confirmed when a job is claimed',
      checkedAt,
      instructions:
        'Убедитесь, что Chrome открыт, расширение GeoLeadScraper включено и в его Settings указан Backend URL: http://localhost:5050.',
    });
  }

  return {
    backendUrl,
    mcpServerPath,
    checkedAt,
    components,
  };
}

function updateSearchJob(
  db: DatabaseSync,
  jobId: number,
  patch: Partial<{
    external_job_id: string | null;
    transport: 'mcp' | 'http';
    status: SearchJobStatus;
    found_count: number;
    processed_count: number;
    imported_count: number;
    duplicate_count: number;
    error_count: number;
    post_process_summary: string | null;
    error_message: string | null;
    finished_at: string | null;
  }>,
): void {
  const fields: string[] = ['updated_at = ?'];
  const params: Array<string | number | null> = [new Date().toISOString()];

  const push = (col: string, val: string | number | null | undefined) => {
    if (val !== undefined) {
      fields.push(`${col} = ?`);
      params.push(val);
    }
  };

  push('external_job_id', patch.external_job_id);
  push('transport', patch.transport);
  push('status', patch.status);
  push('found_count', patch.found_count);
  push('processed_count', patch.processed_count);
  push('imported_count', patch.imported_count);
  push('duplicate_count', patch.duplicate_count);
  push('error_count', patch.error_count);
  push('post_process_summary', patch.post_process_summary);
  push('error_message', patch.error_message);
  push('finished_at', patch.finished_at);

  params.push(jobId);
  db.prepare(`UPDATE search_jobs SET ${fields.join(', ')} WHERE id = ?`).run(...params);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const hostOf = (u: unknown): string | null => {
  if (!u || typeof u !== 'string') return null;
  try {
    return new URL(u.startsWith('http') ? u : `https://${u}`).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
};

function parseMcpTextJson<T>(result: unknown): T {
  const rec = (result && typeof result === 'object' ? result : {}) as {
    isError?: unknown;
    content?: Array<{ type?: string; text?: string }>;
  };
  const blocks = Array.isArray(rec.content) ? rec.content : [];
  const text = blocks
    .filter((c) => c.type === 'text' && typeof c.text === 'string')
    .map((c) => c.text as string)
    .join('\n');
  if (rec.isError) {
    throw new Error(text || 'MCP tool returned an error');
  }
  return JSON.parse(text) as T;
}

async function enrichRecordsViaMcp(
  backendUrl: string,
  mcpPath: string,
  records: Array<Record<string, unknown>>,
): Promise<{ records: Array<Record<string, unknown>>; enrichedCount: number; warning?: string }> {
  const sites = [
    ...new Set(
      records
        .map((r) => (typeof r.website === 'string' ? r.website.trim() : ''))
        .filter(Boolean),
    ),
  ];
  if (sites.length === 0) {
    return { records, enrichedCount: 0 };
  }

  const byHost = new Map<
    string,
    { url?: string; email?: string; emails?: string[]; phones?: string[]; socials?: string[] }
  >();
  let warning: string | undefined;

  try {
    await withMcpClient(backendUrl, mcpPath, async (client) => {
      for (let i = 0; i < sites.length; i += 20) {
        const urls = sites.slice(i, i + 20);
        const res = await client.callTool(
          { name: 'extract_website_contacts', arguments: { urls } },
          undefined,
          { timeout: 120_000 },
        );
        const parsed = parseMcpTextJson<{
          data?: Array<{
            url?: string;
            email?: string;
            emails?: string[];
            phones?: string[];
            socials?: string[];
          }>;
        }>(res);
        for (const item of parsed.data || []) {
          const host = hostOf(item.url);
          if (host) byHost.set(host, item);
        }
      }
    });
  } catch (err) {
    warning = `Enrichment warning: ${err instanceof Error ? err.message : 'failed'}`;
    return { records, enrichedCount: 0, warning };
  }

  let enrichedCount = 0;
  const merged = records.map((r) => {
    const h = hostOf(r.website);
    if (!h) return r;
    const c = byHost.get(h);
    if (!c) return r;
    const hasNew =
      (!r.email && (c.email || (c.emails && c.emails.length > 0))) ||
      (!r.phone && !r.phones && c.phones && c.phones.length > 0) ||
      (!r.socials && c.socials && c.socials.length > 0);
    if (hasNew) enrichedCount++;
    return {
      ...r,
      email: r.email || c.email || (c.emails && c.emails[0]) || undefined,
      emails: c.emails || r.emails,
      phones: c.phones && c.phones.length > 0 ? c.phones.join(', ') : r.phones,
      socials: c.socials && c.socials.length > 0 ? c.socials.join(', ') : r.socials,
    };
  });

  return { records: merged, enrichedCount, warning };
}

async function runSingleScrapeJob(db: DatabaseSync, jobId: number): Promise<void> {
  const abortController = new AbortController();
  activeAborts.set(jobId, abortController);

  const row = db.prepare('SELECT * FROM search_jobs WHERE id = ?').get(jobId) as SearchJobRow | undefined;
  if (!row) {
    activeAborts.delete(jobId);
    return;
  }

  const options = JSON.parse(row.options_json) as SearchJobOptions;
  const backendUrl = getGeoLeadScraperBackendUrl(db);
  const mcpPath = resolveMcpServerPath(db);

  try {
    updateSearchJob(db, jobId, { status: 'connecting', error_message: null });

    // 1. Check GeoLeadScraper Backend availability before creating job
    try {
      const health = await fetchJsonWithTimeout<{ status?: string; service?: string }>(
        `${backendUrl}/`,
        {},
        3000,
      );
      if (!health.ok) {
        throw new Error(`HTTP ${health.status}`);
      }
    } catch (err) {
      updateSearchJob(db, jobId, {
        status: 'failed',
        error_message: `GeoLeadScraper backend недоступен (${backendUrl}): ${
          err instanceof Error ? err.message : 'connection failed'
        }. Проверьте раздел Integration Status.`,
        finished_at: new Date().toISOString(),
      });
      return;
    }

    if (abortController.signal.aborted) {
      updateSearchJob(db, jobId, {
        status: 'cancelled_waiting',
        finished_at: new Date().toISOString(),
      });
      return;
    }

    // 2. Dispatch real job via MCP collect_maps (and monitor live job status safely via GET /v1/jobs)
    updateSearchJob(db, jobId, { status: 'waiting_extension' });

    const timeoutSeconds = Number(getSetting(db, 'geoleadscraper_timeout_seconds', '300')) || 300;
    const jobCreatedAfter = Date.now() - 2000;
    let collectedData: Array<Record<string, unknown>> = [];
    let externalJobId: string | null = null;
    let usedTransport: 'mcp' | 'http' = 'mcp';

    const monitorAbort = new AbortController();
    const monitorLoop = (async () => {
      while (!monitorAbort.signal.aborted && !abortController.signal.aborted) {
        await sleep(2000);
        if (monitorAbort.signal.aborted || abortController.signal.aborted) break;
        try {
          if (externalJobId) {
            const jRes = await fetchJsonWithTimeout<{
              id: string;
              status: string;
              results?: number;
            }>(`${backendUrl}/v1/jobs/${externalJobId}`, {}, 2000);
            if (jRes.ok && jRes.data) {
              if (jRes.data.status === 'running') {
                updateSearchJob(db, jobId, {
                  status: 'collecting',
                  found_count: jRes.data.results ?? 0,
                });
              }
            }
          } else {
            const listRes = await fetchJsonWithTimeout<
              Array<{
                id: string;
                platform: string;
                query: string;
                status: string;
                results?: number;
                createdAt?: number;
              }>
            >(`${backendUrl}/v1/jobs`, {}, 2000);
            if (listRes.ok && Array.isArray(listRes.data)) {
              const match = listRes.data.find(
                (j) =>
                  j.platform === row.platform &&
                  j.query === row.query &&
                  (!j.createdAt || j.createdAt >= jobCreatedAfter),
              );
              if (match) {
                externalJobId = match.id;
                updateSearchJob(db, jobId, {
                  external_job_id: match.id,
                  status: match.status === 'running' ? 'collecting' : 'waiting_extension',
                });
              }
            }
          }
        } catch {
          // ignore transient poll failures while MCP call is running
        }
      }
    })();

    try {
      const mcpResult = await Promise.race([
        withMcpClient(backendUrl, mcpPath, async (client) => {
          const res = await client.callTool(
            {
              name: 'collect_maps',
              arguments: {
                platform: row.platform,
                query: row.query,
                limit: row.requested_limit ?? undefined,
                extract_contacts: false,
                timeout_seconds: timeoutSeconds,
              },
            },
            undefined,
            { timeout: (timeoutSeconds + 15) * 1000 },
          );
          return parseMcpTextJson<{
            jobId: string;
            results: number;
            data: Array<Record<string, unknown>>;
          }>(res);
        }),
        new Promise<never>((_, reject) => {
          abortController.signal.addEventListener(
            'abort',
            () => reject(new Error('USER_STOPPED_WAITING')),
            { once: true },
          );
        }),
      ]);

      externalJobId = mcpResult.jobId || externalJobId;
      collectedData = Array.isArray(mcpResult.data) ? mcpResult.data : [];
    } catch (mcpErr) {
      if (mcpErr instanceof Error && mcpErr.message === 'USER_STOPPED_WAITING') {
        monitorAbort.abort();
        await monitorLoop.catch(() => undefined);
        updateSearchJob(db, jobId, {
          status: 'cancelled_waiting',
          error_message:
            'Ожидание остановлено в LeadHunter. API GeoLeadScraper не поддерживает удалённую отмену уже созданной задачи; если вкладка открыта в Chrome, закройте её вручную.',
          finished_at: new Date().toISOString(),
        });
        return;
      }

      // If MCP stdio spawn failed before reaching backend, record failure unless it's strictly a local MCP binary issue
      const message = mcpErr instanceof Error ? mcpErr.message : 'MCP execution failed';
      if (
        message.includes('Timed out waiting for results') ||
        message.includes('Collection failed') ||
        message.includes('Could not reach the backend')
      ) {
        monitorAbort.abort();
        await monitorLoop.catch(() => undefined);
        updateSearchJob(db, jobId, {
          status: 'failed',
          error_message: message,
          finished_at: new Date().toISOString(),
        });
        return;
      }

      // Fallback directly to verified GeoLeadScraper REST job API if MCP stdio couldn't spawn
      usedTransport = 'http';
      updateSearchJob(db, jobId, { transport: 'http' });
      const created = await fetchJsonWithTimeout<{ id: string }>(
        `${backendUrl}/v1/jobs`,
        {
          method: 'POST',
          body: JSON.stringify({
            platform: row.platform,
            query: row.query,
            limit: row.requested_limit ?? undefined,
            extractContacts: false,
          }),
        },
        5000,
      );
      if (!created.ok || !created.data?.id) {
        monitorAbort.abort();
        await monitorLoop.catch(() => undefined);
        updateSearchJob(db, jobId, {
          status: 'failed',
          error_message: `GeoLeadScraper job creation failed (${created.status}): ${created.text}`,
          finished_at: new Date().toISOString(),
        });
        return;
      }

      externalJobId = created.data.id;
      updateSearchJob(db, jobId, { external_job_id: externalJobId });
      const deadline = Date.now() + timeoutSeconds * 1000;
      let doneData: Array<Record<string, unknown>> | null = null;
      while (Date.now() < deadline) {
        if (abortController.signal.aborted) {
          monitorAbort.abort();
          updateSearchJob(db, jobId, {
            status: 'cancelled_waiting',
            error_message:
              'Ожидание остановлено в LeadHunter. GeoLeadScraper API не поддерживает отмену задач на сервере.',
            finished_at: new Date().toISOString(),
          });
          return;
        }
        await sleep(2500);
        const poll = await fetchJsonWithTimeout<{
          status: string;
          data?: Array<Record<string, unknown>>;
          error?: string;
        }>(`${backendUrl}/v1/jobs/${externalJobId}`, {}, 3000);
        if (!poll.ok || !poll.data) continue;
        if (poll.data.status === 'running') {
          updateSearchJob(db, jobId, { status: 'collecting' });
        } else if (poll.data.status === 'done') {
          doneData = Array.isArray(poll.data.data) ? poll.data.data : [];
          break;
        } else if (poll.data.status === 'error') {
          throw new Error(poll.data.error || 'GeoLeadScraper job failed');
        }
      }
      if (doneData === null) {
        throw new Error(
          'Timed out waiting for Chrome Extension to claim and complete the GeoLeadScraper job.',
        );
      }
      collectedData = doneData;
    } finally {
      monitorAbort.abort();
      await monitorLoop.catch(() => undefined);
    }

    updateSearchJob(db, jobId, {
      external_job_id: externalJobId,
      transport: usedTransport,
      found_count: collectedData.length,
    });

    const warnings: string[] = [];

    // 3. Optional contact enrichment via MCP extract_website_contacts
    if (options.enrichMissingContacts && collectedData.length > 0 && !abortController.signal.aborted) {
      updateSearchJob(db, jobId, { status: 'enriching' });
      const enriched = await enrichRecordsViaMcp(backendUrl, mcpPath, collectedData);
      collectedData = enriched.records;
      if (enriched.warning) warnings.push(enriched.warning);
    }

    // 4. Real automatic import into SQLite businesses table (with dedupe & normalization)
    updateSearchJob(db, jobId, { status: 'importing' });
    const commit = importGeoLeadScraperRecords(db, collectedData, {
      source: `GeoLeadScraper (${getPlatformLabel(row.platform)})`,
      city: row.city,
      category: row.category,
    });

    updateSearchJob(db, jobId, {
      found_count: commit.detected,
      processed_count: commit.detected,
      imported_count: commit.imported,
      duplicate_count: commit.duplicates,
      error_count: commit.errors,
    });

    // 5. Optional post-processing pipeline: Website Audit -> AI Analysis -> Lead Scoring
    const summaryParts: string[] = [];
    if (
      commit.importedBusinessIds.length > 0 &&
      (options.runWebsiteAudit || options.runAiAnalysis || options.updateLeadScores) &&
      !abortController.signal.aborted
    ) {
      updateSearchJob(db, jobId, { status: 'post_processing' });

      if (options.runWebsiteAudit) {
        const threshold = Number(getSetting(db, 'weak_website_threshold', '60')) || 60;
        let audited = 0;
        for (const bizId of commit.importedBusinessIds) {
          if (abortController.signal.aborted) break;
          const biz = db
            .prepare('SELECT website, audit_score FROM businesses WHERE id = ?')
            .get(bizId) as { website: string | null; audit_score: number | null } | undefined;
          if (!biz?.website || biz.audit_score !== null) continue;
          try {
            await validatePublicHttpUrl(biz.website);
            await runRealWebsiteAudit(db, bizId, threshold);
            audited++;
          } catch {
            // URL unreachable or blocked SSRF; audit skipped cleanly
          }
        }
        summaryParts.push(`Website audits: ${audited}`);
      }

      if (options.updateLeadScores) {
        for (const bizId of commit.importedBusinessIds) {
          recalculateBusinessScore(db, bizId);
        }
        summaryParts.push(`Scores recalculated: ${commit.importedBusinessIds.length}`);
      }

      if (options.runAiAnalysis) {
        const savedProvider = getSetting(db, 'ai_provider', 'auto') as AiProvider;
        const avail = getProviderAvailability(db);
        const hasOllama = Boolean(getSecret(db, 'OLLAMA_BASE_URL'));
        const activeConfigured =
          savedProvider === 'auto'
            ? avail.geminiConfigured || avail.groqConfigured || avail.openrouterConfigured || hasOllama
            : savedProvider === 'gemini'
              ? avail.geminiConfigured
              : savedProvider === 'groq'
                ? avail.groqConfigured
                : savedProvider === 'openrouter'
                  ? avail.openrouterConfigured
                  : hasOllama;

        if (!activeConfigured) {
          warnings.push(
            `AI Analysis (${savedProvider}) пропущен: API ключ не настроен в Settings.`,
          );
        } else {
          const maxAiBatch = Math.min(commit.importedBusinessIds.length, 15);
          let analyzed = 0;
          for (let i = 0; i < maxAiBatch; i++) {
            if (abortController.signal.aborted) break;
            const bizId = commit.importedBusinessIds[i];
            const existingAnalysis = db
              .prepare('SELECT id FROM ai_analyses WHERE business_id = ? LIMIT 1')
              .get(bizId);
            if (existingAnalysis) continue;
            try {
              await runRealAiAnalysis(db, bizId, savedProvider);
              analyzed++;
              await sleep(400);
            } catch (aiErr) {
              if (aiErr instanceof AiServiceError && aiErr.code === 'RATE_LIMIT') {
                warnings.push(`AI rate limit reached after ${analyzed} companies.`);
                break;
              }
              warnings.push(
                aiErr instanceof Error ? aiErr.message : 'AI analysis error during batch',
              );
              break;
            }
          }
          if (commit.importedBusinessIds.length > maxAiBatch) {
            warnings.push(
              `AI Analysis limited to first ${maxAiBatch} companies per run to protect API quota.`,
            );
          }
          summaryParts.push(`AI analyzed: ${analyzed}`);
        }
      }
    }

    const finalStatus: SearchJobStatus =
      commit.errors > 0 || warnings.length > 0 ? 'partially_completed' : 'completed';

    updateSearchJob(db, jobId, {
      status: finalStatus,
      post_process_summary: summaryParts.length > 0 ? summaryParts.join(' · ') : null,
      error_message: warnings.length > 0 ? warnings.join(' | ') : null,
      finished_at: new Date().toISOString(),
    });
  } catch (err) {
    updateSearchJob(db, jobId, {
      status: 'failed',
      error_message: err instanceof Error ? err.message : 'Scraping job failed',
      finished_at: new Date().toISOString(),
    });
  } finally {
    activeAborts.delete(jobId);
  }
}

export function startSearchBatch(
  db: DatabaseSync,
  input: {
    city: string;
    categories: string[];
    platform: GeoPlatform;
    limit?: number | null;
    customQuery?: string;
    options: SearchJobOptions;
  },
): { batchId: string; jobs: SearchJobRow[] } {
  const city = input.city.trim();
  const categories = input.categories.map((c) => c.trim()).filter(Boolean);
  if (!city) {
    throw new Error('Укажите город или регион.');
  }
  if (categories.length === 0) {
    throw new Error('Выберите хотя бы одну категорию бизнеса.');
  }
  if (!['google_maps', 'yandex_maps', 'gis'].includes(input.platform)) {
    throw new Error('Указан недопустимый источник карт.');
  }

  const limit =
    typeof input.limit === 'number' && Number.isFinite(input.limit)
      ? Math.min(Math.max(1, Math.round(input.limit)), 10000)
      : null;

  const batchId = `batch_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const now = new Date().toISOString();
  const insert = db.prepare(`
    INSERT INTO search_jobs (
      batch_id, city, category, platform, query, requested_limit,
      external_job_id, transport, status, found_count, processed_count,
      imported_count, duplicate_count, error_count, options_json,
      post_process_summary, error_message, started_at, finished_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, NULL, 'mcp', 'initializing', 0, 0, 0, 0, 0, ?, NULL, NULL, ?, NULL, ?)
  `);

  const createdIds: number[] = [];
  for (let i = 0; i < categories.length; i++) {
    const category = categories[i];
    const query =
      categories.length === 1 && input.customQuery && input.customQuery.trim()
        ? input.customQuery.trim()
        : buildSearchQuery(category, city);
    const info = insert.run(
      batchId,
      city,
      category,
      input.platform,
      query,
      limit,
      JSON.stringify(input.options),
      now,
      now,
    );
    createdIds.push(Number(info.lastInsertRowid));
  }

  // Run jobs sequentially in background so Chrome Extension handles one map tab at a time cleanly
  void (async () => {
    for (const id of createdIds) {
      await runSingleScrapeJob(db, id);
    }
  })();

  const placeholders = createdIds.map(() => '?').join(',');
  const jobs = db
    .prepare(`SELECT * FROM search_jobs WHERE id IN (${placeholders}) ORDER BY id ASC`)
    .all(...createdIds) as unknown as SearchJobRow[];

  return { batchId, jobs };
}

export function stopWaitingOnJob(db: DatabaseSync, jobId: number): boolean {
  const controller = activeAborts.get(jobId);
  if (controller) {
    controller.abort();
    return true;
  }
  const row = db.prepare('SELECT status FROM search_jobs WHERE id = ?').get(jobId) as
    | { status: SearchJobStatus }
    | undefined;
  if (
    row &&
    ['initializing', 'connecting', 'waiting_extension', 'collecting', 'enriching'].includes(
      row.status,
    )
  ) {
    updateSearchJob(db, jobId, {
      status: 'cancelled_waiting',
      error_message:
        'Ожидание остановлено пользователем. GeoLeadScraper API не поддерживает отмену уже отправленного задания.',
      finished_at: new Date().toISOString(),
    });
    return true;
  }
  return false;
}
