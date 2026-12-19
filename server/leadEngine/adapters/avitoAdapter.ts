/**
 * AvitoAdapter — LeadHunter Multi-Source Engine
 *
 * Reference & attribution:
 * - eminsk/avito-sdk (MIT License: https://github.com/eminsk/avito-sdk)
 *   URL builders, item model schema, and commercial seller filtering (`user=2`).
 * - Strictly complies with platform rules: NO TLS fingerprint spoofing, NO proxy rotation,
 *   and NO CAPTCHA/anti-bot bypasses.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { findPythonExecutable, getRuntimeDiagnostics } from '../runtimeDiagnostics.ts';
import type { AdapterAvailability, AdapterSearchContext, LeadRecord, SellerType } from '../types.ts';
import { BaseSourceAdapter, registerChildProcess } from './baseAdapter.ts';

const AVITO_REGION_SLUGS: Record<string, string> = {
  москва: 'moskva',
  moscow: 'moskva',
  'санкт-петербург': 'sankt-peterburg',
  'saint petersburg': 'sankt-peterburg',
  spb: 'sankt-peterburg',
  россия: 'rossiya',
  новосибирск: 'novosibirsk',
  екатеринбург: 'ekaterinburg',
  казань: 'kazan',
  'нижний новгород': 'nizhniy_novgorod',
  краснодар: 'krasnodar',
  самара: 'samara',
  уфа: 'ufa',
  'ростов-на-дону': 'rostov-na-donu',
  воронеж: 'voronezh',
  минск: 'rossiya', // Avito operates primarily in Russia
};

export function buildAvitoSearchUrl(query: string, city: string, page = 1): string {
  const slug = AVITO_REGION_SLUGS[city.trim().toLowerCase()] || 'rossiya';
  const url = new URL(`https://www.avito.ru/${slug}`);
  if (query.trim()) url.searchParams.set('q', query.trim());
  // user=2 filters for company/commercial listings as defined in avito-sdk url.py (only_company=True)
  url.searchParams.set('user', '2');
  if (page > 1) url.searchParams.set('p', String(page));
  return url.toString();
}

export function classifyAvitoSeller(raw: {
  isCompany?: boolean;
  sellerTypeLabel?: string;
  sellerName?: string;
  category?: string;
  title?: string;
}): { sellerType: SellerType; verificationStatus: 'verified' | 'unverified' | 'not_verified' } {
  const label = (raw.sellerTypeLabel || '').toLowerCase();
  const title = (raw.title || '').toLowerCase();
  const cat = (raw.category || '').toLowerCase();
  const name = (raw.sellerName || '').toLowerCase();

  if (label.includes('магазин') || label.includes('store') || label.includes('shop')) {
    return { sellerType: 'Store', verificationStatus: 'verified' };
  }
  if (
    cat.includes('услуг') ||
    cat.includes('предложени') ||
    title.includes('услуг') ||
    title.includes('ремонт') ||
    title.includes('монтаж') ||
    title.includes('сервис')
  ) {
    return {
      sellerType: 'Service Provider',
      verificationStatus: raw.isCompany ? 'verified' : 'unverified',
    };
  }
  if (
    raw.isCompany ||
    label.includes('компан') ||
    label.includes('организац') ||
    /\b(ооо|ип|зао|оао|студия|центр|сервис|мастерская|салон|клиника)\b/i.test(name)
  ) {
    return { sellerType: 'Business Seller', verificationStatus: 'verified' };
  }
  if (label.includes('частн') || label.includes('private')) {
    return { sellerType: 'Unknown Seller Type', verificationStatus: 'not_verified' };
  }
  return { sellerType: 'Business Listing', verificationStatus: 'unverified' };
}

export class AvitoAdapter extends BaseSourceAdapter {
  readonly sourceId = 'avito' as const;
  readonly displayName = 'Avito';
  readonly license = 'MIT (eminsk/avito-sdk reference)';
  readonly supportsProgress = true;
  readonly supportsCancel = true;

  private db: DatabaseSync;

  constructor(db: DatabaseSync) {
    super();
    this.db = db;
  }

  async checkAvailability(): Promise<AdapterAvailability> {
    const diag = await getRuntimeDiagnostics(this.db);
    const hasOfficial = diag.secretsStatus.avitoApiConfigured;
    const hasPythonSdk = diag.python.available && diag.python.modules.avito_sdk;

    if (hasPythonSdk) {
      return {
        source: 'avito',
        name: 'Avito',
        status: 'connected',
        mode: 'avito-sdk Python Worker (MIT, rate-limited, no bypass)',
        license: this.license,
        supportsProgress: false,
        supportsCancel: true,
        detail: 'Python avito_sdk installed. Uses polite rate-limited commercial search (user=2).',
        limitations: [
          'Avito primarily covers Russian regions; non-RU cities may yield 0 or fallback to Russia.',
          'Anti-bot/CAPTCHA responses (HTTP 403/429) stop collection cleanly without bypass.',
        ],
      };
    }

    if (hasOfficial) {
      return {
        source: 'avito',
        name: 'Avito',
        status: 'not_verified',
        mode: 'Credentials saved (Official OAuth2 search API not implemented)',
        license: this.license,
        supportsProgress: false,
        supportsCancel: true,
        detail:
          'AVITO_CLIENT_ID / AVITO_CLIENT_SECRET are stored, but official Avito OAuth2 API does not provide a public marketplace search endpoint for arbitrary B2B listings in this adapter.',
        limitations: [
          'Public HTTP check falls back to polite single-page access and stops cleanly on HTTP 403/429 or CAPTCHA.',
          'For autonomous commercial listing search, install Python avito_sdk (MIT) or use OpenStreetMap / 2GIS / Yandex Maps.',
        ],
        instructions:
          'Install Python avito_sdk (and Playwright if required by your environment) to enable the isolated Avito worker.',
      };
    }

    return {
      source: 'avito',
      name: 'Avito',
      status: 'not_verified',
      mode: 'Polite Public Commercial Check (no avito-sdk Python package)',
      license: this.license,
      supportsProgress: true,
      supportsCancel: true,
      detail:
        'Python avito_sdk package is not installed. Public HTTP access is subject to Avito firewall/429.',
      limitations: [
        'Avito blocks automated server HTTP requests with HTTP 403/429; LeadHunter does not bypass Avito protections.',
        'Private individuals are never treated as confirmed organizations.',
      ],
      instructions:
        'Install Python avito-sdk for commercial listing collection, or use OpenStreetMap / 2GIS / Yandex Maps.',
    };
  }

  protected async executeSearch(
    ctx: AdapterSearchContext,
    signal: AbortSignal,
  ): Promise<LeadRecord[]> {
    const diag = await getRuntimeDiagnostics(this.db);

    if (diag.python.available && diag.python.modules.avito_sdk) {
      return this.searchViaPythonWorker(ctx, signal);
    }

    // Polite single-page public commercial check (user=2) without any TLS spoofing or proxy rotation
    const searchUrl = buildAvitoSearchUrl(ctx.category || ctx.query, ctx.city, 1);
    ctx.onLog(`Avito polite HTTP commercial check: ${searchUrl}`);

    const res = await fetch(searchUrl, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      headers: {
        'User-Agent': 'LeadHunterBot/1.0 (compliant B2B research)',
        Accept: 'text/html,application/json;q=0.9',
        'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8',
      },
    });

    if (res.status === 403 || res.status === 429) {
      throw new Error(
        `Avito returned HTTP ${res.status} (rate limit / firewall protection). Stopped cleanly without bypassing platform restrictions.`,
      );
    }
    if (!res.ok) {
      throw new Error(`Avito HTTP ${res.status}`);
    }

    const html = await res.text();
    if (/captcha|firewall|доступ ограничен/i.test(html)) {
      throw new Error(
        'Avito requested CAPTCHA / access verification. Stopped cleanly without bypassing protection.',
      );
    }

    const items = extractAvitoJsonItems(html, ctx);
    ctx.onLog(`Avito parsed ${items.length} commercial listing records.`);
    return items.slice(0, ctx.limit);
  }

  private async searchViaPythonWorker(
    ctx: AdapterSearchContext,
    signal: AbortSignal,
  ): Promise<LeadRecord[]> {
    const resDir = process.env.LEADHUNTER_RESOURCES_DIR?.trim() || '';
    const candidates = [
      resDir ? path.join(resDir, 'workers', 'avito_worker.py') : '',
      path.resolve(process.cwd(), 'server', 'workers', 'avito_worker.py'),
    ].filter(Boolean);
    const workerPath = candidates.find((p) => fs.existsSync(p));
    if (!workerPath) {
      throw new Error('Avito Python worker script not found.');
    }
    const py = await findPythonExecutable();
    if (!py) {
      throw new Error('Python executable (python3/python/py) not found on PATH.');
    }
    const pyArgs =
      py.bin === 'py'
        ? ['-3', workerPath, '--query', ctx.category || ctx.query, '--city', ctx.city, '--limit', String(ctx.limit)]
        : [workerPath, '--query', ctx.category || ctx.query, '--city', ctx.city, '--limit', String(ctx.limit)];
    ctx.onLog(`Running isolated avito-sdk Python worker (${py.bin}) for "${ctx.category || ctx.query}"...`);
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
      child.stdout.on('data', (c) => (stdout += c.toString()));
      child.stderr.on('data', (c) => {
        const line = c.toString().trim();
        if (line) {
          stderr += line + '\n';
          ctx.onLog(`[Avito worker] ${line}`);
        }
      });

      const onAbort = () => {
        child.kill('SIGTERM');
        finish(new Error('Avito search cancelled by user.'));
      };
      signal.addEventListener('abort', onAbort, { once: true });

      const timer = setTimeout(() => {
        child.kill('SIGTERM');
        finish(new Error('Avito Python worker timed out after 120s.'));
      }, 120_000);

      child.once('error', (spawnErr) => {
        finish(new Error(`Failed to spawn Avito worker (${py.bin}): ${spawnErr.message}`));
      });

      child.once('exit', (code) => {
        if (code !== 0) {
          finish(new Error(`Avito worker failed (exit ${code}): ${stderr.slice(-300)}`));
          return;
        }
        try {
          const rows = JSON.parse(stdout) as LeadRecord[];
          finish(null, Array.isArray(rows) ? rows : []);
        } catch (err) {
          finish(new Error(`Invalid JSON from Avito worker: ${err instanceof Error ? err.message : String(err)}`));
        }
      });
    });
  }
}

export function extractAvitoJsonItems(html: string, ctx: AdapterSearchContext): LeadRecord[] {
  const now = new Date().toISOString();
  const out: LeadRecord[] = [];
  // Look for embedded __initialData__ JSON blocks safely without executing scripts
  const m = html.match(/window\.__initialData__\s*=\s*"([^"]+)"/);
  if (!m) return out;
  try {
    const decoded = decodeURIComponent(m[1]);
    const parsed = JSON.parse(decoded) as Record<string, unknown>;
    const visit = (node: unknown) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        node.forEach(visit);
        return;
      }
      const obj = node as Record<string, unknown>;
      if (typeof obj.id === 'number' && typeof obj.title === 'string' && typeof obj.urlPath === 'string') {
        const title = obj.title.trim();
        const url = `https://www.avito.ru${obj.urlPath}`;
        const sellerObj = (obj.iva && typeof obj.iva === 'object' ? obj.iva : {}) as Record<string, unknown>;
        const sellerName = typeof sellerObj.UserInfoStep === 'string' ? sellerObj.UserInfoStep : undefined;
        const { sellerType, verificationStatus } = classifyAvitoSeller({
          isCompany: Boolean(obj.isCompany),
          sellerName,
          category: ctx.category,
          title,
        });

        out.push({
          source: 'avito',
          source_record_id: String(obj.id),
          source_url: url,
          name: sellerName || title,
          business_type: ctx.category || null,
          description: typeof obj.description === 'string' ? obj.description : title,
          country: 'Russia',
          city: ctx.city || null,
          address: typeof obj.location === 'string' ? obj.location : null,
          latitude: null,
          longitude: null,
          phone: null,
          email: null,
          website: null,
          social_links: [url],
          rating: null,
          review_count: null,
          opening_hours: null,
          seller_type: sellerType,
          listing_type: 'Avito Commercial Listing',
          discovered_at: now,
          last_seen_at: now,
          verification_status: verificationStatus,
          field_provenance: { name: 'avito', source_url: 'avito' },
        });
        return;
      }
      Object.values(obj).forEach(visit);
    };
    visit(parsed);
  } catch {
    return [];
  }
  return out;
}
