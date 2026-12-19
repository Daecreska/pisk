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

async function geocodeCityBounds(city: string): Promise<{
  south: number;
  west: number;
  north: number;
  east: number;
  lat: number;
  lon: number;
}> {
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(city)}`;
  const res = await fetch(url, {
    signal: AbortSignal.timeout(10000),
    headers: { 'User-Agent': 'LeadHunter/2.0 (headless-lead-collector)' },
  });
  if (!res.ok) {
    throw new Error(`Nominatim geocoder returned HTTP ${res.status}`);
  }
  const items = (await res.json()) as Array<{
    lat: string;
    lon: string;
    boundingbox?: [string, string, string, string];
  }>;
  if (!items.length) {
    throw new Error(`Город или регион "${city}" не найден в OpenStreetMap Nominatim.`);
  }
  const first = items[0];
  const lat = Number(first.lat);
  const lon = Number(first.lon);
  const bb = first.boundingbox;
  if (bb && bb.length === 4) {
    return {
      south: Number(bb[0]),
      north: Number(bb[1]),
      west: Number(bb[2]),
      east: Number(bb[3]),
      lat,
      lon,
    };
  }
  return {
    south: lat - 0.12,
    north: lat + 0.12,
    west: lon - 0.15,
    east: lon + 0.15,
    lat,
    lon,
  };
}

export async function collectFromOverpassOsm(
  city: string,
  category: string,
  limit = 50,
): Promise<Array<Record<string, unknown>>> {
  const bounds = await geocodeCityBounds(city);
  const bbox = `${bounds.south},${bounds.west},${bounds.north},${bounds.east}`;
  const tags = resolveOsmTagFilters(category);
  const cap = Math.min(Math.max(1, limit), 200);

  const clauses: string[] = [];
  for (const [k, v] of tags) {
    clauses.push(`node["${k}"="${v}"](${bbox});`);
    clauses.push(`way["${k}"="${v}"](${bbox});`);
  }
  if (clauses.length === 0) {
    const safeRegex = category.replace(/["\\]/g, '').trim();
    clauses.push(`node["name"~"${safeRegex}",i](${bbox});`);
    clauses.push(`way["name"~"${safeRegex}",i](${bbox});`);
  }

  const ql = `[out:json][timeout:25];(${clauses.join('')});out center ${cap};`;
  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  ];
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
  let lastError: string | null = null;

  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        signal: AbortSignal.timeout(25000),
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': 'LeadHunter/2.0 (headless-lead-collector)',
        },
        body: `data=${encodeURIComponent(ql)}`,
      });
      const text = await res.text();
      if (!res.ok || !text.trim().startsWith('{')) {
        lastError = `${endpoint} returned HTTP ${res.status}`;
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
      lastError = err instanceof Error ? err.message : String(err);
    }
  }
  if (!json) {
    throw new Error(`Overpass API failed across mirrors: ${lastError || 'unknown error'}`);
  }

  const elements = json.elements ?? [];
  return elements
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
