import type { DatabaseSync } from 'node:sqlite';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { getGeoLeadScraperBackendUrl, resolveMcpServerPath } from '../../geoleadscraper.ts';
import { getSecret } from '../../secrets.ts';
import { getRuntimeDiagnostics } from '../runtimeDiagnostics.ts';
import type { AdapterAvailability, AdapterSearchContext, LeadRecord } from '../types.ts';
import { BaseSourceAdapter } from './baseAdapter.ts';

interface GooglePlaceItem {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  nationalPhoneNumber?: string;
  internationalPhoneNumber?: string;
  websiteUri?: string;
  rating?: number;
  userRatingCount?: number;
  location?: { latitude?: number; longitude?: number };
  regularOpeningHours?: { weekdayDescriptions?: string[] };
  googleMapsUri?: string;
  primaryTypeDisplayName?: { text?: string };
}

export class GoogleMapsAdapter extends BaseSourceAdapter {
  readonly sourceId = 'google_maps' as const;
  readonly displayName = 'Google Maps';
  readonly license = 'Google Places API (New) / GeoLeadScraper MIT reference';
  readonly supportsProgress = true;
  readonly supportsCancel = true;

  private db: DatabaseSync;

  constructor(db: DatabaseSync) {
    super();
    this.db = db;
  }

  private getPlacesApiKey(): string {
    return getSecret(this.db, 'GOOGLE_PLACES_API_KEY') ?? '';
  }

  async checkAvailability(): Promise<AdapterAvailability> {
    const apiKey = this.getPlacesApiKey();
    const diag = await getRuntimeDiagnostics(this.db);

    if (apiKey) {
      return {
        source: 'google_maps',
        name: 'Google Maps',
        status: 'connected',
        mode: 'Google Places API (New) — autonomous server-side',
        license: this.license,
        supportsProgress: true,
        supportsCancel: true,
        detail: 'GOOGLE_PLACES_API_KEY configured. Autonomous search works without Chrome or extensions.',
        limitations: [
          'Google Places Text Search API returns up to 20 results per page (max ~60 results per query).',
          'Usage incurs Google Cloud Places API billing charges per 1,000 requests.',
        ],
      };
    }

    if (diag.geoleadscraper.backendReachable && diag.geoleadscraper.mcpScriptPresent) {
      return {
        source: 'google_maps',
        name: 'Google Maps',
        status: 'not_verified',
        mode: 'GeoLeadScraper Bridge (requires active Chrome Extension)',
        license: this.license,
        supportsProgress: false,
        supportsCancel: false,
        detail: `GeoLeadScraper API reachable at ${diag.geoleadscraper.backendUrl}, but autonomous mode requires GOOGLE_PLACES_API_KEY.`,
        limitations: [
          'GeoLeadScraper MCP cannot scrape Google Maps autonomously without Chrome Extension claiming jobs.',
          'Configure GOOGLE_PLACES_API_KEY in server secrets for headless-free autonomous search.',
        ],
        instructions:
          'Add GOOGLE_PLACES_API_KEY in environment secrets for autonomous Google Maps collection, or keep Chrome open with GeoLeadScraper Extension.',
      };
    }

    return {
      source: 'google_maps',
      name: 'Google Maps',
      status: 'not_verified',
      mode: 'Unconfigured (requires GOOGLE_PLACES_API_KEY)',
      license: this.license,
      supportsProgress: true,
      supportsCancel: true,
      detail: 'GOOGLE_PLACES_API_KEY is not set and GeoLeadScraper backend is offline.',
      limitations: [
        'Headless scraping of Google Maps without extension/API violates platform terms and faces anti-bot checks.',
        'Official Google Places API (New) is required for autonomous server-side collection.',
      ],
      instructions:
        'Set GOOGLE_PLACES_API_KEY in Settings > Secrets (server-side env) to enable autonomous Google Maps lead search.',
    };
  }

  protected async executeSearch(
    ctx: AdapterSearchContext,
    signal: AbortSignal,
  ): Promise<LeadRecord[]> {
    const apiKey = this.getPlacesApiKey();
    if (apiKey) {
      return this.searchViaPlacesApi(ctx, apiKey, signal);
    }

    const diag = await getRuntimeDiagnostics(this.db);
    if (diag.geoleadscraper.backendReachable && diag.geoleadscraper.mcpScriptPresent) {
      return this.searchViaGeoLeadScraperMcp(ctx, signal);
    }

    throw new Error(
      'Google Maps autonomous mode is not configured. Set GOOGLE_PLACES_API_KEY in server environment secrets.',
    );
  }

  private async searchViaPlacesApi(
    ctx: AdapterSearchContext,
    apiKey: string,
    signal: AbortSignal,
  ): Promise<LeadRecord[]> {
    const targetLimit = Math.min(Math.max(1, ctx.limit), 60);
    const collected: LeadRecord[] = [];
    let pageToken: string | undefined;
    let page = 0;

    ctx.onLog(`Google Places API (New): querying "${ctx.query}" (target max ${targetLimit})`);

    while (collected.length < targetLimit && page < 3) {
      if (signal.aborted) throw new Error('Search cancelled by user.');
      page++;
      const pageSize = Math.min(20, targetLimit - collected.length);
      const body: Record<string, unknown> = {
        textQuery: ctx.query,
        pageSize,
        languageCode: /[\u0400-\u04FF]/.test(ctx.query) ? 'ru' : 'en',
      };
      if (pageToken) body.pageToken = pageToken;

      const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': [
            'places.id',
            'places.displayName',
            'places.formattedAddress',
            'places.nationalPhoneNumber',
            'places.internationalPhoneNumber',
            'places.websiteUri',
            'places.rating',
            'places.userRatingCount',
            'places.location',
            'places.regularOpeningHours.weekdayDescriptions',
            'places.googleMapsUri',
            'places.primaryTypeDisplayName',
            'nextPageToken',
          ].join(','),
        },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Google Places API HTTP ${res.status}: ${errText.slice(0, 240)}`);
      }

      const data = (await res.json()) as {
        places?: GooglePlaceItem[];
        nextPageToken?: string;
      };

      const now = new Date().toISOString();
      const places = Array.isArray(data.places) ? data.places : [];
      for (const p of places) {
        const name = p.displayName?.text?.trim();
        if (!name) continue;
        const phone = p.internationalPhoneNumber || p.nationalPhoneNumber || null;
        const hours = p.regularOpeningHours?.weekdayDescriptions?.join('; ') || null;
        const lat = typeof p.location?.latitude === 'number' ? p.location.latitude : null;
        const lng = typeof p.location?.longitude === 'number' ? p.location.longitude : null;

        const provenance: Record<string, string> = { name: 'google_maps' };
        if (p.formattedAddress) provenance.address = 'google_maps';
        if (phone) provenance.phone = 'google_maps';
        if (p.websiteUri) provenance.website = 'google_maps';
        if (hours) provenance.opening_hours = 'google_maps';
        if (lat !== null && lng !== null) provenance.coordinates = 'google_maps';

        collected.push({
          source: 'google_maps',
          source_record_id: p.id || null,
          source_url: p.googleMapsUri || null,
          name,
          business_type: p.primaryTypeDisplayName?.text || ctx.category || null,
          description: null,
          country: ctx.country || null,
          city: ctx.city || null,
          address: p.formattedAddress || null,
          latitude: lat,
          longitude: lng,
          phone,
          email: null,
          website: p.websiteUri || null,
          social_links: [],
          rating: typeof p.rating === 'number' ? p.rating : null,
          review_count: typeof p.userRatingCount === 'number' ? p.userRatingCount : null,
          opening_hours: hours,
          seller_type: 'Business Listing',
          listing_type: 'Google Maps Place',
          discovered_at: now,
          last_seen_at: now,
          verification_status: 'verified',
          field_provenance: provenance,
        });
      }

      ctx.onProgress({
        phase: 'collecting',
        current: collected.length,
        total: targetLimit,
        indeterminate: false,
      });

      pageToken = data.nextPageToken;
      if (!pageToken || places.length === 0) break;
      await new Promise((r) => setTimeout(r, 400));
    }

    ctx.onLog(`Google Places API returned ${collected.length} businesses.`);
    return collected;
  }

  private async searchViaGeoLeadScraperMcp(
    ctx: AdapterSearchContext,
    signal: AbortSignal,
  ): Promise<LeadRecord[]> {
    const backendUrl = getGeoLeadScraperBackendUrl(this.db);
    const mcpPath = resolveMcpServerPath(this.db);
    ctx.onLog(`Using GeoLeadScraper MCP bridge at ${backendUrl} (waiting for Extension)...`);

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
    const client = new Client({ name: 'leadhunter-multi-engine', version: '1.0.0' });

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
              platform: 'google_maps',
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
      if (rec.isError) throw new Error(txt || 'GeoLeadScraper MCP returned error');

      const parsed = JSON.parse(txt) as { data?: Array<Record<string, unknown>> };
      const now = new Date().toISOString();
      return (parsed.data || []).map((item) => {
        const name = String(item.title || item.name || '').trim();
        const phone = item.phone ? String(item.phone) : null;
        const website = item.website ? String(item.website) : null;
        const address = item.address ? String(item.address) : null;
        const provenance: Record<string, string> = { name: 'google_maps' };
        if (address) provenance.address = 'google_maps';
        if (phone) provenance.phone = 'google_maps';
        if (website) provenance.website = 'google_maps';

        return {
          source: 'google_maps',
          source_record_id: item.place_id ? String(item.place_id) : null,
          source_url: item.maps_url ? String(item.maps_url) : null,
          name,
          business_type: item.categories ? String(item.categories) : ctx.category || null,
          description: null,
          country: ctx.country || null,
          city: item.municipality ? String(item.municipality) : ctx.city || null,
          address,
          latitude: typeof item.latitude === 'number' ? item.latitude : null,
          longitude: typeof item.longitude === 'number' ? item.longitude : null,
          phone,
          email: item.email ? String(item.email) : null,
          website,
          social_links: [],
          rating: typeof item.rating === 'number' ? item.rating : null,
          review_count: typeof item.review_count === 'number' ? item.review_count : null,
          opening_hours: item.opening_hours ? String(item.opening_hours) : null,
          seller_type: 'Business Listing',
          listing_type: 'Google Maps Place',
          discovered_at: now,
          last_seen_at: now,
          verification_status: 'verified',
          field_provenance: provenance,
        };
      });
    } finally {
      await client.close().catch(() => undefined);
      await transport.close().catch(() => undefined);
    }
  }
}
