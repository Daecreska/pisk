/**
 * YandexMapsAdapter — Independent Implementation for LeadHunter
 *
 * Notice: No source code was copied from JoBroPy/Parser-of-Yandex-Maps because that
 * repository specifies no open-source license. This adapter uses the official
 * Yandex Search API for Business (Geosearch) or optional GeoLeadScraper MCP bridge.
 */
import type { DatabaseSync } from 'node:sqlite';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { getGeoLeadScraperBackendUrl, resolveMcpServerPath } from '../../geoleadscraper.ts';
import { getSecret } from '../../secrets.ts';
import { getRuntimeDiagnostics } from '../runtimeDiagnostics.ts';
import type { AdapterAvailability, AdapterSearchContext, LeadRecord } from '../types.ts';
import { BaseSourceAdapter } from './baseAdapter.ts';

interface YandexFeature {
  type?: string;
  geometry?: { type?: string; coordinates?: [number, number] };
  properties?: {
    name?: string;
    description?: string;
    CompanyMetaData?: {
      id?: string;
      name?: string;
      address?: string;
      url?: string;
      Phones?: Array<{ type?: string; formatted?: string }>;
      Categories?: Array<{ name?: string; class?: string }>;
      Hours?: { text?: string };
    };
  };
}

export class YandexMapsAdapter extends BaseSourceAdapter {
  readonly sourceId = 'yandex_maps' as const;
  readonly displayName = 'Yandex Maps';
  readonly license = 'Independent implementation (Yandex Geosearch API / GeoLeadScraper MIT ref)';
  readonly supportsProgress = true;
  readonly supportsCancel = true;

  private db: DatabaseSync;

  constructor(db: DatabaseSync) {
    super();
    this.db = db;
  }

  private getApiKey(): string {
    return getSecret(this.db, 'YANDEX_MAPS_API_KEY') ?? '';
  }

  async checkAvailability(): Promise<AdapterAvailability> {
    const apiKey = this.getApiKey();
    const diag = await getRuntimeDiagnostics(this.db);

    if (apiKey) {
      return {
        source: 'yandex_maps',
        name: 'Yandex Maps',
        status: 'connected',
        mode: 'Yandex Search API for Business (Geosearch) — autonomous',
        license: this.license,
        supportsProgress: true,
        supportsCancel: true,
        detail: 'YANDEX_MAPS_API_KEY configured. Autonomous business geosearch active.',
        limitations: [
          'Yandex Geosearch API returns up to 50 organizations per query (skip/results pagination).',
          'Independent implementation — no unlicensed third-party scraping code included.',
        ],
      };
    }

    if (diag.geoleadscraper.backendReachable && diag.geoleadscraper.mcpScriptPresent) {
      return {
        source: 'yandex_maps',
        name: 'Yandex Maps',
        status: 'not_verified',
        mode: 'GeoLeadScraper Bridge (requires Chrome Extension)',
        license: this.license,
        supportsProgress: false,
        supportsCancel: false,
        detail: 'YANDEX_MAPS_API_KEY not configured; GeoLeadScraper MCP requires active Chrome Extension.',
        limitations: [
          'Autonomous mode requires YANDEX_MAPS_API_KEY.',
          'Headless browser scraping of Yandex Maps is unstable and triggers SmartCaptcha.',
        ],
        instructions:
          'Configure YANDEX_MAPS_API_KEY in server secrets for stable, compliant Yandex Maps business search.',
      };
    }

    return {
      source: 'yandex_maps',
      name: 'Yandex Maps',
      status: 'not_verified',
      mode: 'Unconfigured (requires YANDEX_MAPS_API_KEY)',
      license: this.license,
      supportsProgress: true,
      supportsCancel: true,
      detail: 'YANDEX_MAPS_API_KEY is missing and no external browser extension bridge is running.',
      limitations: [
        'We do not include JoBroPy/Parser-of-Yandex-Maps code because it lacks an open-source license and its README notes headless instability / CAPTCHA issues.',
      ],
      instructions:
        'Set YANDEX_MAPS_API_KEY (Yandex Search API for Business) in environment secrets.',
    };
  }

  protected async executeSearch(
    ctx: AdapterSearchContext,
    signal: AbortSignal,
  ): Promise<LeadRecord[]> {
    const apiKey = this.getApiKey();
    if (apiKey) {
      return this.searchViaGeosearchApi(ctx, apiKey, signal);
    }

    const diag = await getRuntimeDiagnostics(this.db);
    if (diag.geoleadscraper.backendReachable && diag.geoleadscraper.mcpScriptPresent) {
      return this.searchViaGeoLeadScraperMcp(ctx, signal);
    }

    throw new Error(
      'Yandex Maps autonomous mode is not configured. Set YANDEX_MAPS_API_KEY in server environment secrets.',
    );
  }

  private async searchViaGeosearchApi(
    ctx: AdapterSearchContext,
    apiKey: string,
    signal: AbortSignal,
  ): Promise<LeadRecord[]> {
    const targetLimit = Math.min(Math.max(1, ctx.limit), 50);
    const url = new URL('https://search-maps.yandex.ru/v1/');
    url.searchParams.set('apikey', apiKey);
    url.searchParams.set('text', ctx.query);
    url.searchParams.set('type', 'biz');
    url.searchParams.set('lang', /[\u0400-\u04FF]/.test(ctx.query) ? 'ru_RU' : 'en_US');
    url.searchParams.set('results', String(targetLimit));

    ctx.onLog(`Yandex Geosearch API: querying "${ctx.query}" (results=${targetLimit})`);

    const res = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Yandex Geosearch API HTTP ${res.status}: ${text.slice(0, 220)}`);
    }

    const data = (await res.json()) as {
      type?: string;
      features?: YandexFeature[];
    };
    if (!data || !Array.isArray(data.features)) {
      throw new Error('Invalid GeoJSON response from Yandex Geosearch API.');
    }

    const now = new Date().toISOString();
    const out: LeadRecord[] = [];
    for (const feat of data.features) {
      const meta = feat.properties?.CompanyMetaData;
      const name = (meta?.name || feat.properties?.name || '').trim();
      if (!name) continue;

      const phone = meta?.Phones?.[0]?.formatted || null;
      const address = meta?.address || feat.properties?.description || null;
      const website = meta?.url || null;
      const coords = feat.geometry?.coordinates;
      const lng = Array.isArray(coords) && typeof coords[0] === 'number' ? coords[0] : null;
      const lat = Array.isArray(coords) && typeof coords[1] === 'number' ? coords[1] : null;
      const orgUrl = meta?.id ? `https://yandex.ru/maps/org/${meta.id}/` : null;

      const provenance: Record<string, string> = { name: 'yandex_maps' };
      if (address) provenance.address = 'yandex_maps';
      if (phone) provenance.phone = 'yandex_maps';
      if (website) provenance.website = 'yandex_maps';
      if (lat !== null && lng !== null) provenance.coordinates = 'yandex_maps';
      if (meta?.Hours?.text) provenance.opening_hours = 'yandex_maps';

      out.push({
        source: 'yandex_maps',
        source_record_id: meta?.id || null,
        source_url: orgUrl,
        name,
        business_type:
          meta?.Categories?.map((c) => c.name).filter(Boolean).join(', ') || ctx.category || null,
        description: null,
        country: ctx.country || null,
        city: ctx.city || null,
        address,
        latitude: lat,
        longitude: lng,
        phone,
        email: null,
        website,
        social_links: [],
        rating: null,
        review_count: null,
        opening_hours: meta?.Hours?.text || null,
        seller_type: 'Business Listing',
        listing_type: 'Yandex Maps Organization',
        discovered_at: now,
        last_seen_at: now,
        verification_status: 'verified',
        field_provenance: provenance,
      });
    }

    ctx.onProgress({
      phase: 'collecting',
      current: out.length,
      total: out.length,
      indeterminate: false,
    });

    return out;
  }

  private async searchViaGeoLeadScraperMcp(
    ctx: AdapterSearchContext,
    signal: AbortSignal,
  ): Promise<LeadRecord[]> {
    const backendUrl = getGeoLeadScraperBackendUrl(this.db);
    const mcpPath = resolveMcpServerPath(this.db);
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
    const client = new Client({ name: 'leadhunter-yandex-mcp', version: '1.0.0' });
    const abortPromise = new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('Search cancelled by user.')), {
        once: true,
      });
    });

    try {
      await client.connect(transport);
      const res = await Promise.race([
        client.callTool(
          {
            name: 'collect_maps',
            arguments: {
              platform: 'yandex_maps',
              query: ctx.query,
              limit: ctx.limit,
              extract_contacts: false,
              timeout_seconds: 180,
            },
          },
          undefined,
          { timeout: 190_000 },
        ),
        abortPromise,
      ]);

      const rec = res as { isError?: boolean; content?: Array<{ type?: string; text?: string }> };
      const txt = (rec.content || [])
        .filter((c) => c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text!)
        .join('\n');
      if (rec.isError) throw new Error(txt || 'GeoLeadScraper MCP failed');

      const parsed = JSON.parse(txt) as { data?: Array<Record<string, unknown>> };
      const now = new Date().toISOString();
      return (parsed.data || []).map((item) => ({
        source: 'yandex_maps',
        source_record_id: item.place_id ? String(item.place_id) : null,
        source_url: item.maps_url ? String(item.maps_url) : null,
        name: String(item.title || item.name || '').trim(),
        business_type: item.categories ? String(item.categories) : ctx.category || null,
        description: null,
        country: ctx.country || null,
        city: item.municipality ? String(item.municipality) : ctx.city || null,
        address: item.address ? String(item.address) : null,
        latitude: typeof item.latitude === 'number' ? item.latitude : null,
        longitude: typeof item.longitude === 'number' ? item.longitude : null,
        phone: item.phone ? String(item.phone) : null,
        email: item.email ? String(item.email) : null,
        website: item.website ? String(item.website) : null,
        social_links: [],
        rating: typeof item.rating === 'number' ? item.rating : null,
        review_count: typeof item.review_count === 'number' ? item.review_count : null,
        opening_hours: item.opening_hours ? String(item.opening_hours) : null,
        seller_type: 'Business Listing',
        listing_type: 'Yandex Maps Organization',
        discovered_at: now,
        last_seen_at: now,
        verification_status: 'verified',
        field_provenance: { name: 'yandex_maps' },
      }));
    } finally {
      await client.close().catch(() => undefined);
      await transport.close().catch(() => undefined);
    }
  }
}
