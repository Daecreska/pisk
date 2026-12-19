/**
 * TwoGisAdapter — LeadHunter Multi-Source Engine
 *
 * Reference & attribution:
 * - Official 2GIS Catalog API 3.0 (autonomous server-side access via TWOGIS_API_KEY)
 * - Optional headless worker compatible with Eroloft/parser-2gis-new & interlark/parser-2gis
 *   (LGPL-3.0 License: https://github.com/Eroloft/parser-2gis-new).
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { getSecret } from '../../secrets.ts';
import { findPythonExecutable, getRuntimeDiagnostics } from '../runtimeDiagnostics.ts';
import type { AdapterAvailability, AdapterSearchContext, LeadRecord } from '../types.ts';
import { BaseSourceAdapter, registerChildProcess } from './baseAdapter.ts';

interface TwoGisApiItem {
  id?: string;
  name?: string;
  name_ex?: { primary?: string; extension?: string };
  address_name?: string;
  full_name?: string;
  point?: { lat?: number; lon?: number };
  rubrics?: Array<{ name?: string }>;
  adm_div?: Array<{ type?: string; name?: string }>;
  reviews?: { general_rating?: number; general_review_count?: number };
  schedule?: Record<string, unknown>;
  contact_groups?: Array<{
    contacts?: Array<{
      type?: string;
      text?: string;
      value?: string;
      url?: string;
    }>;
  }>;
}

export class TwoGisAdapter extends BaseSourceAdapter {
  readonly sourceId = '2gis' as const;
  readonly displayName = '2GIS';
  readonly license = 'LGPL-3.0 (parser-2gis-new reference) / 2GIS Catalog API';
  readonly supportsProgress = true;
  readonly supportsCancel = true;

  private db: DatabaseSync;

  constructor(db: DatabaseSync) {
    super();
    this.db = db;
  }

  private getApiKey(): string {
    return getSecret(this.db, 'TWOGIS_API_KEY') ?? '';
  }

  async checkAvailability(): Promise<AdapterAvailability> {
    const apiKey = this.getApiKey();
    const diag = await getRuntimeDiagnostics(this.db);

    if (apiKey) {
      return {
        source: '2gis',
        name: '2GIS',
        status: 'connected',
        mode: '2GIS Catalog API 3.0 — autonomous server-side',
        license: this.license,
        supportsProgress: true,
        supportsCancel: true,
        detail: 'TWOGIS_API_KEY configured. Direct catalog search active without Chromium.',
        limitations: [
          '2GIS Catalog API 3.0 pagination returns up to 10-50 items per page depending on plan.',
        ],
      };
    }

    if (diag.python.available && diag.python.modules.parser_2gis && diag.chromium.available) {
      return {
        source: '2gis',
        name: '2GIS',
        status: 'connected',
        mode: 'parser-2gis-new Headless Chromium Worker (LGPL-3.0)',
        license: this.license,
        supportsProgress: false,
        supportsCancel: true,
        detail: `Python parser_2gis + Chromium detected (${diag.chromium.executablePath}).`,
        limitations: [
          'Uses headless Chromium worker; subject to 2GIS page rate limits and regional coverage.',
        ],
      };
    }

    return {
      source: '2gis',
      name: '2GIS',
      status: 'not_verified',
      mode: 'Unconfigured (requires TWOGIS_API_KEY or parser_2gis + Chromium)',
      license: this.license,
      supportsProgress: true,
      supportsCancel: true,
      detail:
        'TWOGIS_API_KEY is not set, and local headless worker dependencies (parser_2gis + Chromium) are not installed.',
      limitations: [
        'Headless 2GIS scraping requires Chromium (~400 MB) and parser-2gis Python package (LGPL-3.0).',
        'Recommended lightweight alternative: set TWOGIS_API_KEY for official 2GIS Places API.',
      ],
      instructions:
        'Set TWOGIS_API_KEY in server secrets for official 2GIS Catalog API, or install Python parser-2gis + Chromium for headless worker mode.',
    };
  }

  protected async executeSearch(
    ctx: AdapterSearchContext,
    signal: AbortSignal,
  ): Promise<LeadRecord[]> {
    const apiKey = this.getApiKey();
    if (apiKey) {
      return this.searchViaCatalogApi(ctx, apiKey, signal);
    }

    const diag = await getRuntimeDiagnostics(this.db);
    if (diag.python.available && diag.python.modules.parser_2gis && diag.chromium.available) {
      return this.searchViaHeadlessWorker(ctx, signal);
    }

    throw new Error(
      '2GIS source is not configured in this environment. Set TWOGIS_API_KEY or install parser_2gis + Chromium.',
    );
  }

  private async resolveRegionId(city: string, apiKey: string, signal: AbortSignal): Promise<string | null> {
    if (!city.trim()) return null;
    try {
      const url = new URL('https://catalog.api.2gis.com/2.0/region/search');
      url.searchParams.set('q', city.trim());
      url.searchParams.set('key', apiKey);
      const res = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        result?: { items?: Array<{ id?: string | number; name?: string }> };
      };
      const first = json.result?.items?.[0];
      return first?.id ? String(first.id) : null;
    } catch {
      return null;
    }
  }

  private async searchViaCatalogApi(
    ctx: AdapterSearchContext,
    apiKey: string,
    signal: AbortSignal,
  ): Promise<LeadRecord[]> {
    const targetLimit = Math.min(Math.max(1, ctx.limit), 200);
    const regionId = await this.resolveRegionId(ctx.city, apiKey, signal);
    ctx.onLog(
      `2GIS Catalog API: searching "${ctx.category || ctx.query}" in ${ctx.city}${regionId ? ` (region_id=${regionId})` : ''}`,
    );

    const collected: LeadRecord[] = [];
    const pageSize = 10; // 2GIS public/standard Catalog API 3.0 allows up to 10-50 depending on tier; 10 is universally accepted
    const maxPages = Math.ceil(targetLimit / pageSize);

    for (let page = 1; page <= maxPages && collected.length < targetLimit; page++) {
      if (signal.aborted) throw new Error('Search cancelled by user.');

      const url = new URL('https://catalog.api.2gis.com/3.0/items');
      url.searchParams.set('q', regionId ? ctx.category || ctx.query : ctx.query);
      if (regionId) url.searchParams.set('region_id', regionId);
      url.searchParams.set('type', 'branch');
      url.searchParams.set('page', String(page));
      url.searchParams.set('page_size', String(pageSize));
      url.searchParams.set(
        'fields',
        'items.contact_groups,items.reviews,items.point,items.schedule,items.rubrics,items.address,items.adm_div,items.name_ex',
      );
      url.searchParams.set('key', apiKey);

      const res = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) });
      if (!res.ok) {
        const txt = await res.text();
        throw new Error(`2GIS API HTTP ${res.status}: ${txt.slice(0, 200)}`);
      }

      const payload = (await res.json()) as {
        meta?: { code?: number; error?: { message?: string } };
        result?: { total?: number; items?: TwoGisApiItem[] };
      };
      if (payload.meta?.code && payload.meta.code >= 400) {
        throw new Error(`2GIS API error ${payload.meta.code}: ${payload.meta.error?.message || 'request failed'}`);
      }

      const items = payload.result?.items || [];
      if (items.length === 0) break;

      const now = new Date().toISOString();
      for (const item of items) {
        const name = item.name_ex?.primary || item.name || '';
        if (!name.trim()) continue;

        let phone: string | null = null;
        let email: string | null = null;
        let website: string | null = null;
        const socials: string[] = [];

        for (const grp of item.contact_groups || []) {
          for (const c of grp.contacts || []) {
            if (c.type === 'phone' && !phone) {
              phone = c.text || c.value || null;
            } else if (c.type === 'email' && !email) {
              email = c.value || c.text || null;
            } else if (c.type === 'website' && !website && c.url) {
              website = c.url.split('?')[0];
            } else if (c.url) {
              socials.push(c.url.split('?')[0]);
            }
          }
        }

        const cityName =
          item.adm_div?.find((d) => d.type === 'city')?.name || ctx.city || null;
        const address = item.address_name || item.full_name || null;
        const lat = typeof item.point?.lat === 'number' ? item.point.lat : null;
        const lng = typeof item.point?.lon === 'number' ? item.point.lon : null;
        const itemUrl = item.id ? `https://2gis.ru/firm/${item.id}` : null;

        const provenance: Record<string, string> = { name: '2gis' };
        if (address) provenance.address = '2gis';
        if (phone) provenance.phone = '2gis';
        if (email) provenance.email = '2gis';
        if (website) provenance.website = '2gis';
        if (lat !== null && lng !== null) provenance.coordinates = '2gis';

        collected.push({
          source: '2gis',
          source_record_id: item.id ? String(item.id) : null,
          source_url: itemUrl,
          name: name.trim(),
          business_type: item.rubrics?.map((r) => r.name).filter(Boolean).join(', ') || ctx.category || null,
          description: item.name_ex?.extension || null,
          country: ctx.country || null,
          city: cityName,
          address,
          latitude: lat,
          longitude: lng,
          phone,
          email,
          website,
          social_links: Array.from(new Set(socials)),
          rating: typeof item.reviews?.general_rating === 'number' ? item.reviews.general_rating : null,
          review_count:
            typeof item.reviews?.general_review_count === 'number' ? item.reviews.general_review_count : null,
          opening_hours: item.schedule ? JSON.stringify(item.schedule) : null,
          seller_type: 'Business Listing',
          listing_type: '2GIS Catalog Item',
          discovered_at: now,
          last_seen_at: now,
          verification_status: 'verified',
          field_provenance: provenance,
        });
      }

      ctx.onProgress({
        phase: 'collecting',
        current: collected.length,
        total: Math.min(targetLimit, payload.result?.total || targetLimit),
        indeterminate: false,
      });

      if (items.length < pageSize) break;
      await new Promise((r) => setTimeout(r, 350));
    }

    return collected.slice(0, targetLimit);
  }

  private async searchViaHeadlessWorker(
    ctx: AdapterSearchContext,
    signal: AbortSignal,
  ): Promise<LeadRecord[]> {
    const resDir = process.env.LEADHUNTER_RESOURCES_DIR?.trim() || '';
    const candidates = [
      resDir ? path.join(resDir, 'workers', 'twogis_worker.py') : '',
      path.resolve(process.cwd(), 'server', 'workers', 'twogis_worker.py'),
    ].filter(Boolean);
    const workerPath = candidates.find((p) => fs.existsSync(p));
    if (!workerPath) {
      throw new Error('2GIS headless worker script not found.');
    }

    const py = await findPythonExecutable();
    if (!py) {
      throw new Error('Python executable (python3/python/py) not found on PATH.');
    }
    const pyArgs =
      py.bin === 'py'
        ? ['-3', workerPath, '--city', ctx.city, '--query', ctx.category || ctx.query, '--limit', String(ctx.limit)]
        : [workerPath, '--city', ctx.city, '--query', ctx.category || ctx.query, '--limit', String(ctx.limit)];
    ctx.onLog(`Spawning isolated parser-2gis-new headless worker (${py.bin}) for "${ctx.query}"...`);
    return new Promise<LeadRecord[]>((resolve, reject) => {
      let settled = false;
      const child = spawn(py.bin, pyArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
      registerChildProcess(ctx.jobId, child);

      const finish = (err: Error | null, rows?: LeadRecord[]) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        if (err) reject(err);
        else resolve(rows || []);
      };

      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => (stdout += chunk.toString()));
      child.stderr.on('data', (chunk) => {
        const line = chunk.toString().trim();
        if (line) {
          stderr += line + '\n';
          ctx.onLog(`[2GIS worker] ${line}`);
        }
      });

      const onAbort = () => {
        child.kill('SIGTERM');
        finish(new Error('2GIS search cancelled by user.'));
      };
      signal.addEventListener('abort', onAbort, { once: true });

      const timer = setTimeout(() => {
        child.kill('SIGTERM');
        finish(new Error('2GIS headless worker timed out after 180s.'));
      }, 180_000);

      child.once('error', (spawnErr) => {
        finish(new Error(`Failed to spawn 2GIS worker (${py.bin}): ${spawnErr.message}`));
      });

      child.once('exit', (code) => {
        if (code !== 0) {
          finish(new Error(`2GIS worker exited with code ${code}: ${stderr.slice(-300)}`));
          return;
        }
        try {
          const parsed = JSON.parse(stdout) as LeadRecord[];
          finish(null, Array.isArray(parsed) ? parsed : []);
        } catch (err) {
          finish(new Error(`Invalid JSON from 2GIS worker: ${err instanceof Error ? err.message : String(err)}`));
        }
      });
    });
  }
}
