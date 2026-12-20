import type { DatabaseSync } from 'node:sqlite';
import { logActivity } from './db.ts';
import { importGeoLeadScraperRecords, type ImportCommitResult } from './importer.ts';
import { recalculateBusinessScore } from './scoring.ts';
import { getSecret } from './secrets.ts';

export type SearchEngine =
  | 'geoleadscraper'
  | 'overpass_osm'
  | 'serper_maps'
  | 'foursquare';

const CATEGORY_TO_OSM_TAGS: Array<{ match: RegExp; tags: Array<[string, string]> }> = [
  { match: /барбер|barber|салон красоты|beauty|hairdresser/i, tags: [['shop', 'hairdresser'], ['shop', 'beauty']] },
  { match: /стоматолог|dent/i, tags: [['amenity', 'dentist'], ['healthcare', 'dentist']] },
  { match: /автосервис|auto|repair/i, tags: [['shop', 'car_repair']] },
  { match: /автомойк|car_wash/i, tags: [['amenity', 'car_wash']] },
  { match: /химчист|dry_clean|laundry/i, tags: [['shop', 'dry_cleaning'], ['shop', 'laundry']] },
  { match: /ресторан|restaurant/i, tags: [['amenity', 'restaurant']] },
  { match: /кафе|cafe|coffee/i, tags: [['amenity', 'cafe']] },
  { match: /фитнес|fitness|gym/i, tags: [['leisure', 'fitness_centre'], ['sport', 'fitness']] },
  { match: /гостиниц|hotel/i, tags: [['tourism', 'hotel'], ['tourism', 'guest_house']] },
  { match: /магазин|shop|retail/i, tags: [['shop', 'supermarket'], ['shop', 'convenience']] },
  { match: /юрид|law|lawyer/i, tags: [['office', 'lawyer']] },
  { match: /недвижим|real_estate|estate/i, tags: [['office', 'estate_agent']] },
  { match: /мед|clinic|hospital/i, tags: [['amenity', 'clinic'], ['healthcare', 'clinic']] },
  { match: /ветеринар|vet/i, tags: [['amenity', 'veterinary']] },
  { match: /образов|school|training/i, tags: [['amenity', 'school'], ['amenity', 'training']] },
];

function resolveOsmTagFilters(category: string): Array<[string, string]> {
  for (const entry of CATEGORY_TO_OSM_TAGS) {
    if (entry.match.test(category)) {
      return entry.tags;
    }
  }
  return [];
}

export interface CityBounds {
  south: number;
  west: number;
  north: number;
  east: number;
  lat: number;
  lon: number;
  displayName: string;
  provider: 'nominatim' | 'photon' | 'open-meteo';
}

const CITY_BOUNDS_CACHE = new Map<string, { bounds: CityBounds; expiresAt: number }>();
const CITY_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
let lastNominatimRequestAt = 0;

const OSM_USER_AGENT = 'LeadHunter/2.0 (B2B OpenStreetMap lookup; desktop app)';

function boundsFromPoint(lat: number, lon: number, deltaLat = 0.12, deltaLon = 0.15) {
  return {
    south: lat - deltaLat,
    north: lat + deltaLat,
    west: lon - deltaLon,
    east: lon + deltaLon,
    lat,
    lon,
  };
}

function combineSignal(external: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return external ? AbortSignal.any([external, timeout]) : timeout;
}

async function waitForNominatimSlot(signal?: AbortSignal): Promise<void> {
  const elapsed = Date.now() - lastNominatimRequestAt;
  const waitMs = 1100 - elapsed;
  if (waitMs > 0) {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, waitMs);
      signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject(new Error('Search cancelled by user.'));
        },
        { once: true },
      );
    });
  }
  lastNominatimRequestAt = Date.now();
}

export async function geocodeCityBounds(
  city: string,
  options: { signal?: AbortSignal; forceRefresh?: boolean } = {},
): Promise<CityBounds> {
  const trimmed = city.trim();
  if (!trimmed) {
    throw new Error('Укажите город или регион.');
  }
  const cacheKey = trimmed.toLowerCase();
  if (!options.forceRefresh) {
    const cached = CITY_BOUNDS_CACHE.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.bounds;
    }
  }

  const errors: string[] = [];

  // 1) Primary: OpenStreetMap Nominatim (polite 1.1s spacing)
  try {
    await waitForNominatimSlot(options.signal);
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&addressdetails=1&q=${encodeURIComponent(trimmed)}`;
    const res = await fetch(url, {
      signal: combineSignal(options.signal, 10_000),
      headers: {
        'User-Agent': OSM_USER_AGENT,
        Accept: 'application/json',
        'Accept-Language': 'ru,en',
      },
    });
    if (!res.ok) {
      errors.push(`Nominatim HTTP ${res.status}`);
    } else {
      const items = (await res.json()) as Array<{
        lat: string;
        lon: string;
        display_name?: string;
        boundingbox?: [string, string, string, string];
      }>;
      const first = items[0];
      if (first) {
        const lat = Number(first.lat);
        const lon = Number(first.lon);
        const bb = first.boundingbox;
        const rect =
          bb && bb.length === 4
            ? {
                south: Number(bb[0]),
                north: Number(bb[1]),
                west: Number(bb[2]),
                east: Number(bb[3]),
                lat,
                lon,
              }
            : boundsFromPoint(lat, lon);
        const result: CityBounds = {
          ...rect,
          displayName: first.display_name || trimmed,
          provider: 'nominatim',
        };
        CITY_BOUNDS_CACHE.set(cacheKey, { bounds: result, expiresAt: Date.now() + CITY_CACHE_TTL_MS });
        return result;
      }
      errors.push('Nominatim: город не найден');
    }
  } catch (err) {
    if (options.signal?.aborted) throw err;
    errors.push(`Nominatim: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 2) Fallback: Photon (preferring place:city -> place:town -> unconstrained settlement match)
  const photonQueries = [
    `https://photon.komoot.io/api/?q=${encodeURIComponent(trimmed)}&osm_tag=place:city&limit=3`,
    `https://photon.komoot.io/api/?q=${encodeURIComponent(trimmed)}&osm_tag=place:town&limit=3`,
    `https://photon.komoot.io/api/?q=${encodeURIComponent(trimmed)}&limit=5`,
  ];
  for (const photonUrl of photonQueries) {
    try {
      const res = await fetch(photonUrl, {
        signal: combineSignal(options.signal, 10_000),
        headers: {
          'User-Agent': OSM_USER_AGENT,
          Accept: 'application/json',
        },
      });
      if (!res.ok) {
        errors.push(`Photon HTTP ${res.status}`);
        break;
      }
      const data = (await res.json()) as {
        features?: Array<{
          geometry?: { coordinates?: [number, number] };
          properties?: {
            name?: string;
            country?: string;
            osm_value?: string;
            type?: string;
            extent?: [number, number, number, number];
          };
        }>;
      };
      const features = data.features ?? [];
      const best =
        features.find((f) => f.properties?.type === 'city' || f.properties?.osm_value === 'city') ??
        features.find((f) => f.properties?.type === 'town' || f.properties?.osm_value === 'town') ??
        (photonUrl.includes('osm_tag=') ? features[0] : features.find((f) => f.properties?.osm_value !== 'street'));

      const coords = best?.geometry?.coordinates;
      if (best && coords && coords.length === 2) {
        const lon = Number(coords[0]);
        const lat = Number(coords[1]);
        const ext = best.properties?.extent; // [west, north, east, south]
        const rect =
          ext && ext.length === 4
            ? {
                west: Number(ext[0]),
                north: Number(ext[1]),
                east: Number(ext[2]),
                south: Number(ext[3]),
                lat,
                lon,
              }
            : boundsFromPoint(lat, lon);
        const result: CityBounds = {
          ...rect,
          displayName: [best.properties?.name || trimmed, best.properties?.country].filter(Boolean).join(', '),
          provider: 'photon',
        };
        CITY_BOUNDS_CACHE.set(cacheKey, { bounds: result, expiresAt: Date.now() + CITY_CACHE_TTL_MS });
        return result;
      }
    } catch (err) {
      if (options.signal?.aborted) throw err;
      errors.push(`Photon: ${err instanceof Error ? err.message : String(err)}`);
      break;
    }
  }

  // 3) Fallback: Open-Meteo Geocoding (independent of OSM infrastructure)
  try {
    const meteoName = trimmed.split(',')[0]?.trim() || trimmed;
    const meteoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(meteoName)}&count=5&language=ru`;
    const res = await fetch(meteoUrl, {
      signal: combineSignal(options.signal, 10_000),
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      errors.push(`Open-Meteo HTTP ${res.status}`);
    } else {
      const data = (await res.json()) as {
        results?: Array<{
          name?: string;
          country?: string;
          latitude: number;
          longitude: number;
          population?: number;
        }>;
      };
      const sorted = [...(data.results ?? [])].sort(
        (a, b) => (b.population ?? 0) - (a.population ?? 0),
      );
      const best = sorted[0];
      if (best && Number.isFinite(best.latitude) && Number.isFinite(best.longitude)) {
        const result: CityBounds = {
          ...boundsFromPoint(best.latitude, best.longitude),
          displayName: [best.name || trimmed, best.country].filter(Boolean).join(', '),
          provider: 'open-meteo',
        };
        CITY_BOUNDS_CACHE.set(cacheKey, { bounds: result, expiresAt: Date.now() + CITY_CACHE_TTL_MS });
        return result;
      }
      errors.push('Open-Meteo: город не найден');
    }
  } catch (err) {
    if (options.signal?.aborted) throw err;
    errors.push(`Open-Meteo: ${err instanceof Error ? err.message : String(err)}`);
  }

  throw new Error(
    `Не удалось определить координаты города "${trimmed}". ${errors.join(' | ')}. Проверьте интернет/VPN или попробуйте латинское название (например, Minsk).`,
  );
}

export function clearCityBoundsCache(): void {
  CITY_BOUNDS_CACHE.clear();
  lastNominatimRequestAt = 0;
}

export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

function escapeOverpassRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\"]/g, '\\$&').trim();
}

function clampSearchBounds(bounds: CityBounds, maxSpanDeg = 0.5): CityBounds {
  const latSpan = bounds.north - bounds.south;
  const lonSpan = bounds.east - bounds.west;
  if (latSpan <= maxSpanDeg && lonSpan <= maxSpanDeg) {
    return bounds;
  }
  return {
    ...bounds,
    ...boundsFromPoint(bounds.lat, bounds.lon, 0.16, 0.2),
  };
}

async function fallbackCollectViaNominatim(
  city: string,
  category: string,
  bounds: CityBounds,
  tags: Array<[string, string]>,
  cap: number,
): Promise<Array<Record<string, unknown>>> {
  const viewbox = `${bounds.west},${bounds.north},${bounds.east},${bounds.south}`;
  const queries = tags.length > 0 ? tags.map(([k, v]) => `[${k}=${v}]`) : [category];
  const collected: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();

  for (const qText of queries) {
    if (collected.length >= cap) break;
    try {
      await waitForNominatimSlot();
      const url = new URL('https://nominatim.openstreetmap.org/search');
      url.searchParams.set('q', qText);
      url.searchParams.set('viewbox', viewbox);
      url.searchParams.set('bounded', '1');
      url.searchParams.set('format', 'jsonv2');
      url.searchParams.set('addressdetails', '1');
      url.searchParams.set('extratags', '1');
      url.searchParams.set('namedetails', '1');
      url.searchParams.set('limit', String(Math.min(40, cap - collected.length + 10)));

      const res = await fetch(url, {
        signal: AbortSignal.timeout(12_000),
        headers: {
          'User-Agent': OSM_USER_AGENT,
          Accept: 'application/json',
          'Accept-Language': 'ru,en',
        },
      });
      if (!res.ok) continue;
      const items = (await res.json()) as Array<{
        osm_type?: string;
        osm_id?: number;
        name?: string;
        namedetails?: Record<string, string>;
        lat?: string;
        lon?: string;
        address?: Record<string, string>;
        extratags?: Record<string, string>;
      }>;
      for (const item of items) {
        if (collected.length >= cap) break;
        const name = (item.name || item.namedetails?.name || item.namedetails?.['name:ru'] || '').trim();
        if (!name) continue;
        const osmType =
          item.osm_type === 'node' || item.osm_type === 'way' || item.osm_type === 'relation'
            ? item.osm_type
            : 'node';
        const placeId = item.osm_id ? `osm_${osmType}_${item.osm_id}` : `osm_nom_${name}`;
        if (seen.has(placeId)) continue;
        seen.add(placeId);
        const t = item.extratags ?? {};
        const street = [item.address?.road, item.address?.house_number].filter(Boolean).join(' ');
        const cityName = item.address?.city || item.address?.town || city;
        collected.push({
          place_id: placeId,
          title: name,
          categories: category,
          address: street || cityName,
          municipality: cityName,
          phone: t.phone || t['contact:phone'] || t['contact:mobile'] || null,
          email: t.email || t['contact:email'] || null,
          website: t.website || t['contact:website'] || t.url || '',
          opening_hours: t.opening_hours || null,
          latitude: item.lat ? Number(item.lat) : null,
          longitude: item.lon ? Number(item.lon) : null,
          socials: t['contact:instagram'] || t['contact:telegram'] || t['contact:vk'] || null,
          maps_url: item.osm_id ? `https://www.openstreetmap.org/${osmType}/${item.osm_id}` : null,
        });
      }
    } catch {
      // try next tag or Photon fallback
    }
  }
  return collected;
}

async function fallbackCollectViaPhoton(
  city: string,
  category: string,
  bounds: CityBounds,
  cap: number,
): Promise<Array<Record<string, unknown>>> {
  try {
    const photonUrl = new URL('https://photon.komoot.io/api/');
    photonUrl.searchParams.set('q', `${category} ${city}`.trim());
    photonUrl.searchParams.set('limit', String(Math.min(30, cap)));
    photonUrl.searchParams.set('lat', String(bounds.lat));
    photonUrl.searchParams.set('lon', String(bounds.lon));
    const res = await fetch(photonUrl, {
      signal: AbortSignal.timeout(10_000),
      headers: { 'User-Agent': OSM_USER_AGENT, Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      features?: Array<{
        geometry?: { coordinates?: [number, number] };
        properties?: {
          osm_type?: string;
          osm_id?: number;
          name?: string;
          street?: string;
          housenumber?: string;
          city?: string;
        };
      }>;
    };
    const out: Array<Record<string, unknown>> = [];
    const seen = new Set<string>();
    for (const f of data.features ?? []) {
      if (out.length >= cap) break;
      const p = f.properties;
      const name = p?.name?.trim();
      if (!name) continue;
      const osmType =
        p?.osm_type === 'N' ? 'node' : p?.osm_type === 'W' ? 'way' : p?.osm_type === 'R' ? 'relation' : 'node';
      const placeId = p?.osm_id ? `osm_${osmType}_${p.osm_id}` : `osm_photon_${name}`;
      if (seen.has(placeId)) continue;
      seen.add(placeId);
      const street = [p?.street, p?.housenumber].filter(Boolean).join(' ');
      const coords = f.geometry?.coordinates;
      out.push({
        place_id: placeId,
        title: name,
        categories: category,
        address: street || p?.city || city,
        municipality: p?.city || city,
        phone: null,
        email: null,
        website: '',
        opening_hours: null,
        latitude: coords && coords.length === 2 ? coords[1] : null,
        longitude: coords && coords.length === 2 ? coords[0] : null,
        socials: null,
        maps_url: p?.osm_id ? `https://www.openstreetmap.org/${osmType}/${p.osm_id}` : null,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export async function collectFromOverpassOsm(
  city: string,
  category: string,
  limit = 50,
): Promise<Array<Record<string, unknown>>> {
  const rawBounds = await geocodeCityBounds(city);
  const bounds = clampSearchBounds(rawBounds);
  const bbox = `${bounds.south},${bounds.west},${bounds.north},${bounds.east}`;
  const tags = resolveOsmTagFilters(category);
  const cap = Math.min(Math.max(1, limit), 200);

  const clauses: string[] = [];
  for (const [k, v] of tags) {
    clauses.push(`nwr["${k}"="${v}"]["name"](${bbox});`);
  }
  if (clauses.length === 0) {
    const safeRegex = escapeOverpassRegex(category);
    if (!safeRegex) {
      throw new Error('Укажите непустую категорию для поиска.');
    }
    clauses.push(`nwr["name"~"${safeRegex}",i](${bbox});`);
  }

  const ql = `[out:json][timeout:18];(${clauses.join('')});out center ${cap};`;
  let json: {
    elements?: Array<{
      type: string;
      id: number;
      lat?: number;
      lon?: number;
      center?: { lat: number; lon: number };
      tags?: Record<string, string>;
    }>;
  } | null = null;
  const mirrorErrors: string[] = [];

  for (const endpoint of OVERPASS_ENDPOINTS) {
    const host = new URL(endpoint).hostname;
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        signal: AbortSignal.timeout(20_000),
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': OSM_USER_AGENT,
          Accept: 'application/json',
        },
        body: `data=${encodeURIComponent(ql)}`,
      });
      const text = await res.text();
      if (!res.ok || !text.trim().startsWith('{')) {
        mirrorErrors.push(`${host}: HTTP ${res.status}`);
        continue;
      }
      const parsed = JSON.parse(text) as {
        elements?: Array<{
          type: string;
          id: number;
          lat?: number;
          lon?: number;
          center?: { lat: number; lon: number };
          tags?: Record<string, string>;
        }>;
      };
      json = parsed;
      if ((parsed.elements?.length ?? 0) > 0) {
        break;
      }
    } catch (err) {
      mirrorErrors.push(`${host}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (json && (json.elements?.length ?? 0) > 0) {
    return json.elements!
      .filter((el) => Boolean(el.tags?.name))
      .slice(0, cap)
      .map((el) => {
        const t = el.tags ?? {};
        const street = [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' ');
        const address = t['addr:full'] || street || city;
        const lat = el.lat ?? el.center?.lat ?? null;
        const lon = el.lon ?? el.center?.lon ?? null;
        return {
          place_id: `osm_${el.type}_${el.id}`,
          title: t.name,
          categories: category,
          address,
          municipality: t['addr:city'] || city,
          phone: t.phone || t['contact:phone'] || null,
          email: t.email || t['contact:email'] || null,
          website: t.website || t['contact:website'] || t.url || '',
          opening_hours: t.opening_hours || null,
          latitude: lat,
          longitude: lon,
          socials: t['contact:instagram'] || t['contact:telegram'] || t['contact:vk'] || null,
          maps_url: `https://www.openstreetmap.org/${el.type}/${el.id}`,
        };
      });
  }

  // Fallback 1: Nominatim bounded tag search (reliable when Overpass mirrors return 504/429)
  const nomFallback = await fallbackCollectViaNominatim(city, category, bounds, tags, cap);
  if (nomFallback.length > 0) {
    return nomFallback;
  }

  // Fallback 2: Photon Komoot search
  const photonFallback = await fallbackCollectViaPhoton(city, category, bounds, cap);
  if (photonFallback.length > 0) {
    return photonFallback;
  }

  if (json) {
    return [];
  }

  throw new Error(
    `Overpass API failed across mirrors (${mirrorErrors.join('; ') || 'unknown error'}). Nominatim/Photon fallbacks also returned 0 results.`,
  );
}

export async function collectFromSerperMaps(
  db: DatabaseSync,
  city: string,
  category: string,
  limit = 40,
): Promise<Array<Record<string, unknown>>> {
  const apiKey = getSecret(db, 'SERPER_API_KEY');
  if (!apiKey) {
    throw new Error('SERPER_API_KEY не настроен. Добавьте ключ в Settings > AI & API Keys.');
  }
  const res = await fetch('https://google.serper.dev/maps', {
    method: 'POST',
    signal: AbortSignal.timeout(15000),
    headers: {
      'X-API-KEY': apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ q: `${category} ${city}` }),
  });
  if (!res.ok) {
    throw new Error(`Serper Maps API HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    places?: Array<{
      cid?: string;
      placeId?: string;
      title?: string;
      address?: string;
      phoneNumber?: string;
      website?: string;
      rating?: number;
      ratingCount?: number;
      category?: string;
      latitude?: number;
      longitude?: number;
    }>;
  };
  return (data.places ?? []).slice(0, limit).map((p) => ({
    place_id: p.placeId || p.cid || undefined,
    title: p.title || '',
    categories: p.category || category,
    address: p.address || city,
    municipality: city,
    phone: p.phoneNumber || null,
    website: p.website || '',
    rating: p.rating ?? null,
    review_count: p.ratingCount ?? null,
    latitude: p.latitude ?? null,
    longitude: p.longitude ?? null,
  }));
}

export async function collectFromFoursquare(
  db: DatabaseSync,
  city: string,
  category: string,
  limit = 40,
): Promise<Array<Record<string, unknown>>> {
  const apiKey = getSecret(db, 'FOURSQUARE_API_KEY');
  if (!apiKey) {
    throw new Error('FOURSQUARE_API_KEY не настроен. Добавьте ключ в Settings > AI & API Keys.');
  }
  const params = new URLSearchParams({
    query: category,
    near: city,
    limit: String(Math.min(Math.max(1, limit), 50)),
    fields: 'fsq_id,name,location,categories,tel,website,email,rating,stats,geocodes,social_media',
  });
  const res = await fetch(`https://api.foursquare.com/v3/places/search?${params.toString()}`, {
    signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: apiKey,
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    throw new Error(`Foursquare Places API HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    results?: Array<{
      fsq_id: string;
      name: string;
      location?: { formatted_address?: string; locality?: string };
      categories?: Array<{ name: string }>;
      tel?: string;
      website?: string;
      email?: string;
      rating?: number;
      stats?: { total_ratings?: number };
      geocodes?: { main?: { latitude: number; longitude: number } };
    }>;
  };
  return (data.results ?? []).map((item) => ({
    place_id: `fsq_${item.fsq_id}`,
    title: item.name,
    categories: item.categories?.[0]?.name || category,
    address: item.location?.formatted_address || city,
    municipality: item.location?.locality || city,
    phone: item.tel || null,
    email: item.email || null,
    website: item.website || '',
    rating: item.rating ? Number((item.rating / 2).toFixed(2)) : null,
    review_count: item.stats?.total_ratings ?? null,
    latitude: item.geocodes?.main?.latitude ?? null,
    longitude: item.geocodes?.main?.longitude ?? null,
  }));
}

export async function runHeadlessCollectorJob(
  db: DatabaseSync,
  input: {
    engine: Exclude<SearchEngine, 'geoleadscraper'>;
    city: string;
    categories: string[];
    limit?: number | null;
  },
): Promise<{
  batchId: string;
  results: Array<{
    jobId: number;
    category: string;
    commit: ImportCommitResult;
  }>;
}> {
  const city = input.city.trim();
  const categories = input.categories.map((c) => c.trim()).filter(Boolean);
  if (!city) throw new Error('Укажите город или регион.');
  if (categories.length === 0) throw new Error('Выберите хотя бы одну категорию.');

  const limit = Math.min(Math.max(1, input.limit ?? 50), 200);
  const batchId = `headless_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const results: Array<{ jobId: number; category: string; commit: ImportCommitResult }> = [];

  for (const category of categories) {
    const now = new Date().toISOString();
    const info = db
      .prepare(`
        INSERT INTO search_jobs (
          batch_id, city, category, platform, query, requested_limit,
          external_job_id, transport, status, found_count, processed_count,
          imported_count, duplicate_count, error_count, options_json,
          post_process_summary, error_message, started_at, finished_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, NULL, 'http', 'collecting', 0, 0, 0, 0, 0, '{}', NULL, NULL, ?, NULL, ?)
      `)
      .run(batchId, city, category, input.engine, `${category} (${city})`, limit, now, now);

    const jobId = Number(info.lastInsertRowid);
    try {
      let rawRecords: Array<Record<string, unknown>> = [];
      let sourceLabel = 'OpenStreetMap Overpass';

      if (input.engine === 'overpass_osm') {
        rawRecords = await collectFromOverpassOsm(city, category, limit);
        sourceLabel = 'OpenStreetMap Overpass';
      } else if (input.engine === 'serper_maps') {
        rawRecords = await collectFromSerperMaps(db, city, category, limit);
        sourceLabel = 'Serper Google Maps';
      } else if (input.engine === 'foursquare') {
        rawRecords = await collectFromFoursquare(db, city, category, limit);
        sourceLabel = 'Foursquare Places';
      }

      const commit = importGeoLeadScraperRecords(db, rawRecords, {
        source: sourceLabel,
        city,
        category,
        treatMissingWebsiteAsAbsent: false,
      });

      for (const bizId of commit.importedBusinessIds) {
        recalculateBusinessScore(db, bizId);
      }

      const finishedAt = new Date().toISOString();
      db.prepare(`
        UPDATE search_jobs
        SET status = 'completed', found_count = ?, processed_count = ?,
            imported_count = ?, duplicate_count = ?, error_count = ?,
            post_process_summary = ?, finished_at = ?, updated_at = ?
        WHERE id = ?
      `).run(
        commit.detected,
        commit.detected,
        commit.imported,
        commit.duplicates,
        commit.errors,
        `Engine: ${sourceLabel} · Imported: ${commit.imported}`,
        finishedAt,
        finishedAt,
        jobId,
      );

      logActivity(db, 'success', 'collector', `${sourceLabel}: ${category}, ${city} -> +${commit.imported}`, {
        jobId,
        duplicates: commit.duplicates,
      });

      results.push({ jobId, category, commit });
      if (input.engine === 'overpass_osm' && categories.length > 1) {
        await new Promise((r) => setTimeout(r, 400));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Headless collection failed';
      const finishedAt = new Date().toISOString();
      db.prepare(`
        UPDATE search_jobs
        SET status = 'failed', error_message = ?, finished_at = ?, updated_at = ?
        WHERE id = ?
      `).run(msg, finishedAt, finishedAt, jobId);
      logActivity(db, 'error', 'collector', `${input.engine} failed for ${category}, ${city}: ${msg}`);
      throw err;
    }
  }

  return { batchId, results };
}
