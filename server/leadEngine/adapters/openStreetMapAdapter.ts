/**
 * OpenStreetMapAdapter — LeadHunter Zero-Config Multi-Source Engine
 *
 * Uses open public OpenStreetMap services (Nominatim bounded tag/POI search,
 * Overpass API, and Photon) under ODbL. Works immediately out of the box with
 * ZERO API keys, ZERO Chrome/Brave extensions, and ZERO external GeoLeadScraper backend.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { AdapterAvailability, AdapterSearchContext, LeadRecord } from '../types.ts';
import { BaseSourceAdapter } from './baseAdapter.ts';

interface NominatimItem {
  osm_type?: string;
  osm_id?: number;
  display_name?: string;
  lat?: string;
  lon?: string;
  boundingbox?: [string, string, string, string];
  name?: string;
  namedetails?: Record<string, string>;
  extratags?: Record<string, string>;
  address?: Record<string, string>;
}

interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_type?: string;
    osm_id?: number;
    name?: string;
    street?: string;
    housenumber?: string;
    city?: string;
    country?: string;
    osm_key?: string;
    osm_value?: string;
  };
}

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

const USER_AGENT = 'LeadHunterDesktop/1.0 (B2B OpenStreetMap lookup)';

interface CategoryOsmMapping {
  patterns: string[];
  nominatimTags: string[];
  overpassClauses: string[];
  singularHint: string;
}

const CATEGORY_OSM_MAPPINGS: CategoryOsmMapping[] = [
  {
    patterns: ['барбер', 'barber'],
    nominatimTags: ['[shop=hairdresser]'],
    overpassClauses: ['["shop"="hairdresser"]'],
    singularHint: 'барбершоп',
  },
  {
    patterns: ['салон красоты', 'красот', 'beauty', 'парикмахер'],
    nominatimTags: ['[shop=beauty]', '[shop=hairdresser]'],
    overpassClauses: ['["shop"~"beauty|hairdresser|cosmetics|massage"]'],
    singularHint: 'салон красоты',
  },
  {
    patterns: ['стоматолог', 'dentist', 'зубн'],
    nominatimTags: ['[amenity=dentist]', '[healthcare=dentist]'],
    overpassClauses: ['["amenity"="dentist"]', '["healthcare"="dentist"]'],
    singularHint: 'стоматология',
  },
  {
    patterns: ['автосервис', 'сто', 'auto repair', 'car repair', 'шиномонтаж'],
    nominatimTags: ['[shop=car_repair]'],
    overpassClauses: ['["shop"="car_repair"]'],
    singularHint: 'автосервис',
  },
  {
    patterns: ['автомойк', 'car wash'],
    nominatimTags: ['[amenity=car_wash]'],
    overpassClauses: ['["amenity"="car_wash"]'],
    singularHint: 'автомойка',
  },
  {
    patterns: ['химчист', 'прачеч', 'laundry', 'dry clean'],
    nominatimTags: ['[shop=dry_cleaning]', '[shop=laundry]'],
    overpassClauses: ['["shop"~"dry_cleaning|laundry"]'],
    singularHint: 'химчистка',
  },
  {
    patterns: ['ресторан', 'restaurant'],
    nominatimTags: ['[amenity=restaurant]'],
    overpassClauses: ['["amenity"="restaurant"]'],
    singularHint: 'ресторан',
  },
  {
    patterns: ['кафе', 'кофе', 'cafe', 'coffee'],
    nominatimTags: ['[amenity=cafe]', '[amenity=fast_food]'],
    overpassClauses: ['["amenity"~"cafe|fast_food"]'],
    singularHint: 'кафе',
  },
  {
    patterns: ['фитнес', 'спортзал', 'тренажер', 'fitness', 'gym'],
    nominatimTags: ['[leisure=fitness_centre]', '[leisure=sports_centre]'],
    overpassClauses: ['["leisure"~"fitness_centre|sports_centre"]'],
    singularHint: 'фитнес',
  },
  {
    patterns: ['строител', 'ремонт квартир', 'construction'],
    nominatimTags: ['[office=construction_company]', '[office=architect]'],
    overpassClauses: ['["office"~"construction_company|architect"]', '["craft"~"builder|roofer"]'],
    singularHint: 'строительная компания',
  },
  {
    patterns: ['мебел', 'furniture'],
    nominatimTags: ['[shop=furniture]', '[craft=carpenter]'],
    overpassClauses: ['["shop"="furniture"]', '["craft"="carpenter"]'],
    singularHint: 'мебель',
  },
  {
    patterns: ['гостиниц', 'отел', 'хостел', 'hotel', 'hostel'],
    nominatimTags: ['[tourism=hotel]', '[tourism=hostel]'],
    overpassClauses: ['["tourism"~"hotel|hostel|motel|guest_house"]'],
    singularHint: 'гостиница',
  },
  {
    patterns: ['магазин', 'shop', 'store'],
    nominatimTags: ['[shop=supermarket]', '[shop=convenience]', '[shop=clothes]'],
    overpassClauses: ['["shop"]["name"]'],
    singularHint: 'магазин',
  },
  {
    patterns: ['юридич', 'адвокат', 'нотариус', 'lawyer', 'legal'],
    nominatimTags: ['[office=lawyer]', '[office=notary]'],
    overpassClauses: ['["office"~"lawyer|notary"]'],
    singularHint: 'юрист',
  },
  {
    patterns: ['недвижим', 'риелт', 'real estate'],
    nominatimTags: ['[office=estate_agent]'],
    overpassClauses: ['["office"="estate_agent"]'],
    singularHint: 'недвижимость',
  },
  {
    patterns: ['медицин', 'клиник', 'clinic', 'hospital', 'доктор', 'врач'],
    nominatimTags: ['[amenity=clinic]', '[amenity=doctors]'],
    overpassClauses: ['["amenity"~"clinic|doctors|hospital"]'],
    singularHint: 'медицинский центр',
  },
  {
    patterns: ['ветеринар', 'vet', 'зооклин'],
    nominatimTags: ['[amenity=veterinary]'],
    overpassClauses: ['["amenity"="veterinary"]'],
    singularHint: 'ветеринарная клиника',
  },
  {
    patterns: ['образоват', 'курсы', 'школ', 'учебн', 'education', 'school'],
    nominatimTags: ['[amenity=language_school]', '[amenity=school]', '[amenity=driving_school]'],
    overpassClauses: ['["amenity"~"language_school|training|driving_school|school"]'],
    singularHint: 'учебный центр',
  },
];

function findMapping(category: string, query: string): CategoryOsmMapping | null {
  const normalized = `${category} ${query}`.toLowerCase();
  for (const m of CATEGORY_OSM_MAPPINGS) {
    if (m.patterns.some((p) => normalized.includes(p))) return m;
  }
  return null;
}

function normalizeUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const first = raw.split(/[;,]/)[0]?.trim() ?? '';
  if (!first) return null;
  const withProto = /^https?:\/\//i.test(first) ? first : `https://${first}`;
  try {
    const u = new URL(withProto);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.toString();
    return null;
  } catch {
    return null;
  }
}

function normalizePhone(raw: string | undefined): string | null {
  if (!raw) return null;
  const first = raw.split(/[;,]/)[0]?.trim() ?? '';
  return first.length >= 5 ? first : null;
}

function normalizeSocial(platform: string, raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const handle = trimmed.replace(/^@/, '');
  if (!handle) return null;
  if (platform === 'instagram') return `https://instagram.com/${handle}`;
  if (platform === 'vk') return `https://vk.com/${handle}`;
  if (platform === 'telegram') return `https://t.me/${handle}`;
  if (platform === 'facebook') return `https://facebook.com/${handle}`;
  return null;
}

function formatOsmAddress(tags: Record<string, string>, fallbackCity: string): string | null {
  const full = tags['addr:full']?.trim();
  if (full) return full;
  const street = tags['addr:street']?.trim() || tags['addr:place']?.trim() || '';
  const house = tags['addr:housenumber']?.trim() || '';
  const city = tags['addr:city']?.trim() || fallbackCity;
  const streetPart = [street, house].filter(Boolean).join(', ');
  const combined = [streetPart, city].filter(Boolean).join(', ');
  return combined || null;
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new Error('Search cancelled by user.'));
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(new Error('Search cancelled by user.'));
      },
      { once: true },
    );
  });
}

export class OpenStreetMapAdapter extends BaseSourceAdapter {
  readonly sourceId = 'openstreetmap' as const;
  readonly displayName = 'OpenStreetMap (Zero-Config)';
  readonly license = 'ODbL (OpenStreetMap Nominatim + Overpass + Photon)';
  readonly supportsProgress = true;
  readonly supportsCancel = true;

  private db: DatabaseSync;

  constructor(db: DatabaseSync) {
    super();
    this.db = db;
  }

  async checkAvailability(): Promise<AdapterAvailability> {
    void this.db;
    return {
      source: 'openstreetmap',
      name: 'OpenStreetMap (Zero-Config)',
      status: 'connected',
      mode: 'Built-in OpenStreetMap — без API-ключей, Chrome и GeoLeadScraper',
      license: this.license,
      supportsProgress: true,
      supportsCancel: true,
      detail:
        'Работает сразу из коробки через открытый каталог OpenStreetMap (Nominatim + Overpass + Photon). Находит реальные компании, адреса, телефоны, сайты и соцсети.',
      limitations: [
        'Полнота телефонов и сайтов зависит от наполненности OpenStreetMap в выбранном городе.',
        'Для ещё большего охвата можно дополнительно подключить ключи Google Places, 2GIS или Яндекс.',
      ],
    };
  }

  private mapNominatimItem(
    item: NominatimItem,
    ctx: AdapterSearchContext,
    now: string,
  ): LeadRecord | null {
    const tags = item.extratags ?? {};
    const name = (item.name || item.namedetails?.name || item.namedetails?.['name:ru'] || '').trim();
    if (!name) return null;

    const osmType =
      item.osm_type === 'node' || item.osm_type === 'way' || item.osm_type === 'relation'
        ? item.osm_type
        : 'node';
    const recId = item.osm_id ? `osm_${osmType}_${item.osm_id}` : `osm_nom_${name}`;

    const phone = normalizePhone(tags.phone || tags['contact:phone'] || tags['contact:mobile']);
    const email = (tags.email || tags['contact:email'] || '').split(/[;,]/)[0]?.trim() || null;
    const website = normalizeUrl(tags.website || tags['contact:website'] || tags.url);
    const lat = item.lat ? Number(item.lat) : null;
    const lng = item.lon ? Number(item.lon) : null;
    const road = item.address?.road || '';
    const house = item.address?.house_number || '';
    const cityVal = item.address?.city || item.address?.town || ctx.city || null;
    const addr =
      [road && house ? `${road}, ${house}` : road, cityVal].filter(Boolean).join(', ') ||
      item.display_name ||
      null;
    const hours = tags.opening_hours?.trim() || null;

    const socials = [
      normalizeSocial('instagram', tags['contact:instagram']),
      normalizeSocial('vk', tags['contact:vk']),
      normalizeSocial('telegram', tags['contact:telegram']),
      normalizeSocial('facebook', tags['contact:facebook']),
    ].filter((s): s is string => Boolean(s));

    const prov: Record<string, string> = { name: 'openstreetmap' };
    if (addr) prov.address = 'openstreetmap';
    if (phone) prov.phone = 'openstreetmap';
    if (email) prov.email = 'openstreetmap';
    if (website) prov.website = 'openstreetmap';
    if (hours) prov.opening_hours = 'openstreetmap';
    if (Number.isFinite(lat) && Number.isFinite(lng)) prov.coordinates = 'openstreetmap';
    if (socials.length > 0) prov.social_links = 'openstreetmap';

    return {
      source: 'openstreetmap',
      source_record_id: recId,
      source_url: item.osm_id ? `https://www.openstreetmap.org/${osmType}/${item.osm_id}` : null,
      name,
      business_type: ctx.category || 'Company',
      description: tags.description?.trim() || null,
      country: ctx.country || item.address?.country || null,
      city: cityVal,
      address: addr,
      latitude: Number.isFinite(lat) ? lat : null,
      longitude: Number.isFinite(lng) ? lng : null,
      phone,
      email,
      website,
      social_links: socials,
      rating: null,
      review_count: null,
      opening_hours: hours,
      seller_type: 'Business Listing',
      listing_type: 'place',
      discovered_at: now,
      last_seen_at: now,
      verification_status: 'verified',
      field_provenance: prov,
    };
  }

  protected async executeSearch(
    ctx: AdapterSearchContext,
    signal: AbortSignal,
  ): Promise<LeadRecord[]> {
    const targetLimit = Math.min(Math.max(1, ctx.limit), 200);
    const locationQuery = [ctx.city, ctx.country].filter(Boolean).join(', ');
    ctx.onLog(`OpenStreetMap: определение границ "${locationQuery}"...`);
    ctx.onProgress({ phase: 'resolving_city', current: 0, total: targetLimit, indeterminate: true });

    const nomCityUrl = new URL('https://nominatim.openstreetmap.org/search');
    nomCityUrl.searchParams.set('q', locationQuery);
    nomCityUrl.searchParams.set('format', 'jsonv2');
    nomCityUrl.searchParams.set('limit', '1');
    nomCityUrl.searchParams.set('addressdetails', '1');

    const nomRes = await fetch(nomCityUrl, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', 'Accept-Language': 'ru,en' },
    });
    if (!nomRes.ok) {
      throw new Error(`Nominatim HTTP ${nomRes.status} while resolving "${locationQuery}"`);
    }
    const nomData = (await nomRes.json()) as NominatimItem[];
    const cityPlace = nomData[0];

    let viewbox: string | null = null;
    let areaFilter = '';
    let centerLat: number | null = cityPlace?.lat ? Number(cityPlace.lat) : null;
    let centerLon: number | null = cityPlace?.lon ? Number(cityPlace.lon) : null;

    if (cityPlace?.boundingbox?.length === 4) {
      const [south, north, west, east] = cityPlace.boundingbox;
      viewbox = `${west},${north},${east},${south}`;
      areaFilter = `(${south},${west},${north},${east})`;
      ctx.onLog(`OpenStreetMap: область найдена (${cityPlace.display_name || locationQuery})`);
    }

    const collected: LeadRecord[] = [];
    const seenIds = new Set<string>();
    const now = new Date().toISOString();
    const mapping = findMapping(ctx.category, ctx.query);

    const pushLead = (lead: LeadRecord | null) => {
      if (!lead || collected.length >= targetLimit) return;
      const key = lead.source_record_id || `${lead.name}::${lead.address ?? ''}`;
      if (seenIds.has(key)) return;
      seenIds.add(key);
      collected.push(lead);
    };

    // Phase 1: Fast Nominatim bounded [tag] queries (returns up to 40 per tag with phones/websites/addresses)
    const nomQueries: string[] = [];
    if (mapping) {
      nomQueries.push(...mapping.nominatimTags);
      nomQueries.push(mapping.singularHint);
    } else if (ctx.category || ctx.query) {
      nomQueries.push(ctx.category || ctx.query);
    }

    for (const qText of nomQueries) {
      if (collected.length >= targetLimit) break;
      await delay(1050, signal);
      const url = new URL('https://nominatim.openstreetmap.org/search');
      url.searchParams.set('q', viewbox ? qText : `${qText} ${locationQuery}`.trim());
      if (viewbox) {
        url.searchParams.set('viewbox', viewbox);
        url.searchParams.set('bounded', '1');
      }
      url.searchParams.set('format', 'jsonv2');
      url.searchParams.set('addressdetails', '1');
      url.searchParams.set('extratags', '1');
      url.searchParams.set('namedetails', '1');
      url.searchParams.set('limit', String(Math.min(40, targetLimit - collected.length + 10)));

      try {
        ctx.onLog(`Nominatim: запрос "${qText}" в ${ctx.city}...`);
        const res = await fetch(url, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
          headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', 'Accept-Language': 'ru,en' },
        });
        if (!res.ok) {
          ctx.onLog(`Nominatim HTTP ${res.status} (${qText})`);
          continue;
        }
        const items = (await res.json()) as NominatimItem[];
        for (const item of items) {
          pushLead(this.mapNominatimItem(item, ctx, now));
        }
        ctx.onProgress({
          phase: 'collecting',
          current: collected.length,
          total: targetLimit,
          indeterminate: false,
        });
        ctx.onLog(`Nominatim "${qText}": всего собрано ${collected.length}`);
      } catch (err) {
        if (signal.aborted) throw err;
        ctx.onLog(`Nominatim error (${qText}): ${err instanceof Error ? err.message : 'failed'}`);
      }
    }

    // Phase 2: Overpass API if we still need more leads and have a bounding box + tag clauses
    if (collected.length < targetLimit && areaFilter && mapping && mapping.overpassClauses.length > 0) {
      const clause = mapping.overpassClauses[0];
      const overpassQuery = `[out:json][timeout:12];nwr${clause}${areaFilter};out center ${targetLimit};`;

      for (const endpoint of OVERPASS_ENDPOINTS) {
        if (signal.aborted) throw new Error('Search cancelled by user.');
        try {
          const host = new URL(endpoint).hostname;
          ctx.onLog(`Overpass (${host}): добираем лиды...`);
          const res = await fetch(endpoint, {
            method: 'POST',
            signal: AbortSignal.any([signal, AbortSignal.timeout(13_000)]),
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
              'User-Agent': USER_AGENT,
              Accept: 'application/json',
            },
            body: `data=${encodeURIComponent(overpassQuery)}`,
          });

          const text = await res.text();
          if (!res.ok || !text.trim().startsWith('{')) {
            ctx.onLog(`Overpass (${host}): HTTP ${res.status} или не-JSON ответ, пробуем следующее зеркало`);
            continue;
          }

          const payload = JSON.parse(text) as { elements?: OverpassElement[] };
          const elements = payload.elements ?? [];
          if (elements.length === 0) {
            ctx.onLog(`Overpass (${host}): 0 объектов, пробуем следующее зеркало`);
            continue;
          }
          for (const el of elements) {
            if (collected.length >= targetLimit) break;
            const tags = el.tags ?? {};
            const name = (tags.name || tags['name:ru'] || tags['name:en'] || '').trim();
            if (!name) continue;
            const phone = normalizePhone(tags.phone || tags['contact:phone'] || tags['contact:mobile']);
            const email = (tags.email || tags['contact:email'] || '').split(/[;,]/)[0]?.trim() || null;
            const website = normalizeUrl(tags.website || tags['contact:website'] || tags.url);
            const address = formatOsmAddress(tags, ctx.city);
            const lat = el.lat ?? el.center?.lat ?? null;
            const lng = el.lon ?? el.center?.lon ?? null;
            const hours = tags.opening_hours?.trim() || null;

            const socials = [
              normalizeSocial('instagram', tags['contact:instagram']),
              normalizeSocial('vk', tags['contact:vk']),
              normalizeSocial('telegram', tags['contact:telegram']),
              normalizeSocial('facebook', tags['contact:facebook']),
            ].filter((s): s is string => Boolean(s));

            const prov: Record<string, string> = { name: 'openstreetmap' };
            if (address) prov.address = 'openstreetmap';
            if (phone) prov.phone = 'openstreetmap';
            if (email) prov.email = 'openstreetmap';
            if (website) prov.website = 'openstreetmap';
            if (hours) prov.opening_hours = 'openstreetmap';
            if (lat !== null && lng !== null) prov.coordinates = 'openstreetmap';
            if (socials.length > 0) prov.social_links = 'openstreetmap';

            pushLead({
              source: 'openstreetmap',
              source_record_id: `osm_${el.type}_${el.id}`,
              source_url: `https://www.openstreetmap.org/${el.type}/${el.id}`,
              name,
              business_type: ctx.category || tags.shop || tags.amenity || 'Company',
              description: tags.description?.trim() || null,
              country: ctx.country || tags['addr:country'] || null,
              city: tags['addr:city']?.trim() || ctx.city || null,
              address,
              latitude: lat,
              longitude: lng,
              phone,
              email,
              website,
              social_links: socials,
              rating: null,
              review_count: null,
              opening_hours: hours,
              seller_type: 'Business Listing',
              listing_type: 'place',
              discovered_at: now,
              last_seen_at: now,
              verification_status: 'verified',
              field_provenance: prov,
            });
          }
          ctx.onProgress({
            phase: 'collecting',
            current: collected.length,
            total: targetLimit,
            indeterminate: false,
          });
          break;
        } catch (err) {
          if (signal.aborted) throw err;
          const host = new URL(endpoint).hostname;
          ctx.onLog(`Overpass (${host}) error: ${err instanceof Error ? err.message : 'failed'}`);
        }
      }
    }

    // Phase 3: Photon Komoot fast fallback if still below target for custom queries
    if (collected.length < Math.min(5, targetLimit)) {
      try {
        const photonUrl = new URL('https://photon.komoot.io/api/');
        photonUrl.searchParams.set('q', `${mapping?.singularHint || ctx.category || ctx.query} ${ctx.city}`.trim());
        photonUrl.searchParams.set('limit', String(Math.min(25, targetLimit)));
        if (Number.isFinite(centerLat) && Number.isFinite(centerLon)) {
          photonUrl.searchParams.set('lat', String(centerLat));
          photonUrl.searchParams.set('lon', String(centerLon));
        }
        const pRes = await fetch(photonUrl, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
          headers: { 'User-Agent': USER_AGENT },
        });
        if (pRes.ok) {
          const pData = (await pRes.json()) as { features?: PhotonFeature[] };
          for (const f of pData.features ?? []) {
            if (collected.length >= targetLimit) break;
            const props = f.properties;
            const name = props?.name?.trim();
            if (!name) continue;
            const osmType =
              props?.osm_type === 'N' ? 'node' : props?.osm_type === 'W' ? 'way' : props?.osm_type === 'R' ? 'relation' : 'node';
            const recId = props?.osm_id ? `osm_${osmType}_${props.osm_id}` : `osm_photon_${name}`;
            const street = [props?.street, props?.housenumber].filter(Boolean).join(', ');
            const addr = [street, props?.city || ctx.city].filter(Boolean).join(', ') || null;
            const coords = f.geometry?.coordinates;
            pushLead({
              source: 'openstreetmap',
              source_record_id: recId,
              source_url: props?.osm_id ? `https://www.openstreetmap.org/${osmType}/${props.osm_id}` : null,
              name,
              business_type: ctx.category || 'Company',
              description: null,
              country: ctx.country || props?.country || null,
              city: props?.city || ctx.city || null,
              address: addr,
              latitude: coords && coords.length === 2 ? coords[1] : null,
              longitude: coords && coords.length === 2 ? coords[0] : null,
              phone: null,
              email: null,
              website: null,
              social_links: [],
              rating: null,
              review_count: null,
              opening_hours: null,
              seller_type: 'Business Listing',
              listing_type: 'place',
              discovered_at: now,
              last_seen_at: now,
              verification_status: 'verified',
              field_provenance: { name: 'openstreetmap', ...(addr ? { address: 'openstreetmap' } : {}) },
            });
          }
        }
      } catch (err) {
        if (signal.aborted) throw err;
        ctx.onLog(`Photon fallback error: ${err instanceof Error ? err.message : 'failed'}`);
      }
    }

    ctx.onProgress({ phase: 'completed', current: collected.length, total: targetLimit, indeterminate: false });
    return collected;
  }
}
