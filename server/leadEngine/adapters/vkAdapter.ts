/**
 * VKAdapter — LeadHunter Multi-Source Engine
 *
 * Reference & attribution:
 * - Official VK API client pattern inspired by python273/vk_api
 *   (Apache License 2.0: https://github.com/python273/vk_api).
 * - Uses official VK REST API (v5.199) with server-side VK_ACCESS_TOKEN ONLY.
 * - Never requests or stores personal user passwords, never collects private messages
 *   or personal user profiles; only searches public business communities.
 */
import type { DatabaseSync } from 'node:sqlite';
import { getSecret } from '../../secrets.ts';
import type { AdapterAvailability, AdapterSearchContext, LeadRecord } from '../types.ts';
import { BaseSourceAdapter } from './baseAdapter.ts';

interface VkGroupItem {
  id: number;
  name?: string;
  screen_name?: string;
  is_closed?: number;
  type?: string;
  verified?: number;
  activity?: string;
  status?: string;
  description?: string;
  site?: string;
  members_count?: number;
  city?: { id?: number; title?: string };
  country?: { id?: number; title?: string };
  addresses?: {
    is_enabled?: boolean;
    main_address?: {
      address?: string;
      phone?: string;
      latitude?: number;
      longitude?: number;
      work_info_status?: string;
    };
  };
  contacts?: Array<{
    user_id?: number;
    desc?: string;
    phone?: string;
    email?: string;
  }>;
  links?: Array<{ url?: string; name?: string; desc?: string }>;
}

const COUNTRY_IDS: Record<string, number> = {
  russia: 1,
  россия: 1,
  belarus: 3,
  беларусь: 3,
  kazakhstan: 4,
  казахстан: 4,
  ukraine: 2,
};

export class VKAdapter extends BaseSourceAdapter {
  readonly sourceId = 'vk' as const;
  readonly displayName = 'VK Communities';
  readonly license = 'Apache-2.0 (python273/vk_api reference) / Official VK API';
  readonly supportsProgress = true;
  readonly supportsCancel = true;

  private db: DatabaseSync;

  constructor(db: DatabaseSync) {
    super();
    this.db = db;
  }

  private getToken(): string {
    return getSecret(this.db, 'VK_ACCESS_TOKEN') ?? '';
  }

  async checkAvailability(): Promise<AdapterAvailability> {
    const token = this.getToken();
    if (!token) {
      return {
        source: 'vk',
        name: 'VK Communities',
        status: 'not_verified',
        mode: 'Unconfigured (requires VK_ACCESS_TOKEN)',
        license: this.license,
        supportsProgress: true,
        supportsCancel: true,
        detail: 'VK_ACCESS_TOKEN is not configured in server secrets.',
        limitations: [
          'Searches ONLY public business communities via official VK API (groups.search, groups.getById, wall.get).',
          'Never accepts personal passwords and never scrapes private messages or personal profiles.',
        ],
        instructions:
          'Add an official VK service/access token as VK_ACCESS_TOKEN in server environment secrets.',
      };
    }

    return {
      source: 'vk',
      name: 'VK Communities',
      status: 'connected',
      mode: 'Official VK API v5.199 (server-side)',
      license: this.license,
      supportsProgress: true,
      supportsCancel: true,
      detail: 'VK_ACCESS_TOKEN configured. Ready to search public business communities.',
      limitations: [
        'Respects VK API rate limit (3 requests/sec).',
        'Collects only public community metadata, verified status, public contacts, and latest public post timestamp.',
      ],
    };
  }

  private async callVk<T>(
    method: string,
    params: Record<string, string | number>,
    token: string,
    signal: AbortSignal,
  ): Promise<T> {
    const url = `https://api.vk.com/method/${method}`;
    const body = new URLSearchParams();
    body.set('v', '5.199');
    body.set('access_token', token);
    for (const [k, v] of Object.entries(params)) {
      body.set(k, String(v));
    }

    const res = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: body.toString(),
    });
    if (!res.ok) {
      throw new Error(`VK API HTTP ${res.status} on ${method}`);
    }
    const json = (await res.json()) as {
      response?: T;
      error?: { error_code?: number; error_msg?: string };
    };
    if (json.error) {
      throw new Error(`VK API error ${json.error.error_code}: ${json.error.error_msg}`);
    }
    if (json.response === undefined) {
      throw new Error(`Empty response from VK API ${method}`);
    }
    return json.response;
  }

  private async resolveCityId(
    city: string,
    country: string,
    token: string,
    signal: AbortSignal,
  ): Promise<number | undefined> {
    const cleanCity = city.trim();
    if (!cleanCity) return undefined;
    const countryId = COUNTRY_IDS[country.trim().toLowerCase()] ?? 1;
    try {
      const res = await this.callVk<{ items?: Array<{ id: number; title: string }> }>(
        'database.getCities',
        { country_id: countryId, q: cleanCity, count: 3 },
        token,
        signal,
      );
      return res.items?.[0]?.id;
    } catch {
      return undefined;
    }
  }

  protected async executeSearch(
    ctx: AdapterSearchContext,
    signal: AbortSignal,
  ): Promise<LeadRecord[]> {
    const token = this.getToken();
    if (!token) {
      throw new Error(
        'VK API is not configured. Set VK_ACCESS_TOKEN (official access token) in server secrets.',
      );
    }

    const targetLimit = Math.min(Math.max(1, ctx.limit), 100);
    const cityId = await this.resolveCityId(ctx.city, ctx.country, token, signal);
    await new Promise((r) => setTimeout(r, 360));

    const searchParams: Record<string, string | number> = {
      q: ctx.category ? `${ctx.category} ${ctx.city}`.trim() : ctx.query,
      type: 'group,page',
      count: targetLimit,
    };
    if (cityId) searchParams.city_id = cityId;

    ctx.onLog(`VK API groups.search: "${searchParams.q}"${cityId ? ` (city_id=${cityId})` : ''}`);

    const searchRes = await this.callVk<{ items?: Array<{ id: number }> }>(
      'groups.search',
      searchParams,
      token,
      signal,
    );
    const groupIds = (searchRes.items || []).map((g) => g.id).slice(0, targetLimit);
    if (groupIds.length === 0) {
      return [];
    }

    await new Promise((r) => setTimeout(r, 360));

    const details = await this.callVk<VkGroupItem[] | { groups?: VkGroupItem[] }>(
      'groups.getById',
      {
        group_ids: groupIds.join(','),
        fields: 'description,contacts,links,site,city,country,activity,verified,members_count,addresses,status',
      },
      token,
      signal,
    );

    const groups = Array.isArray(details) ? details : details.groups || [];
    const now = new Date().toISOString();
    const out: LeadRecord[] = [];

    // Check public activity on up to 20 communities politely within rate limit
    for (let i = 0; i < groups.length; i++) {
      if (signal.aborted) throw new Error('VK search cancelled by user.');
      const g = groups[i];
      if (!g.name?.trim() || g.is_closed === 2) continue;

      let lastPostDate: string | null = null;
      if (i < 20) {
        try {
          await new Promise((r) => setTimeout(r, 360));
          const wall = await this.callVk<{ items?: Array<{ date?: number }> }>(
            'wall.get',
            { owner_id: -g.id, count: 2 },
            token,
            signal,
          );
          const ts = wall.items?.[0]?.date;
          if (typeof ts === 'number' && ts > 0) {
            lastPostDate = new Date(ts * 1000).toISOString();
          }
        } catch {
          // Wall may be disabled by community settings; proceed with group info
        }
      }

      const publicContact = (g.contacts || []).find((c) => c.phone || c.email);
      const phone = g.addresses?.main_address?.phone || publicContact?.phone || null;
      const email = publicContact?.email || null;
      const website = g.site?.trim() || null;
      const communityUrl = g.screen_name
        ? `https://vk.com/${g.screen_name}`
        : `https://vk.com/club${g.id}`;

      const socialLinks = [
        communityUrl,
        ...(g.links || []).map((l) => l.url).filter((u): u is string => Boolean(u)),
      ];

      const address = g.addresses?.main_address?.address || null;
      const lat =
        typeof g.addresses?.main_address?.latitude === 'number'
          ? g.addresses.main_address.latitude
          : null;
      const lng =
        typeof g.addresses?.main_address?.longitude === 'number'
          ? g.addresses.main_address.longitude
          : null;

      const provenance: Record<string, string> = { name: 'vk', source_url: 'vk' };
      if (address) provenance.address = 'vk';
      if (phone) provenance.phone = 'vk';
      if (email) provenance.email = 'vk';
      if (website) provenance.website = 'vk';
      if (g.description) provenance.description = 'vk';

      out.push({
        source: 'vk',
        source_record_id: String(g.id),
        source_url: communityUrl,
        name: g.name.trim(),
        business_type: g.activity || ctx.category || null,
        description: [g.status, g.description].filter(Boolean).join(' — ').slice(0, 600) || null,
        country: g.country?.title || ctx.country || null,
        city: g.city?.title || ctx.city || null,
        address,
        latitude: lat,
        longitude: lng,
        phone,
        email,
        website,
        social_links: Array.from(new Set(socialLinks)),
        rating: null,
        review_count: typeof g.members_count === 'number' ? g.members_count : null,
        opening_hours: null,
        seller_type: 'Business Seller',
        listing_type: 'VK Public Community',
        discovered_at: now,
        last_seen_at: lastPostDate || now,
        verification_status: g.verified === 1 ? 'verified' : 'unverified',
        field_provenance: provenance,
      });

      ctx.onProgress({
        phase: 'collecting',
        current: out.length,
        total: groups.length,
        indeterminate: false,
      });
    }

    return out;
  }
}
