import * as XLSX from 'xlsx';
import type { DatabaseSync } from 'node:sqlite';
import { recalculateBusinessScore } from './scoring.ts';

export type CanonicalField =
  | 'name'
  | 'category'
  | 'city'
  | 'address'
  | 'phone'
  | 'email'
  | 'website'
  | 'rating'
  | 'reviews_count'
  | 'source'
  | 'website_status'
  | 'opening_hours'
  | 'latitude'
  | 'longitude'
  | 'socials'
  | 'maps_url'
  | 'place_id';

export interface NormalizedBusinessInput {
  name: string;
  category: string;
  city: string;
  address: string;
  phone: string | null;
  email: string | null;
  website: string | null;
  website_status: 'not_verified' | 'confirmed_absent';
  activity_status: 'active' | 'not_verified';
  rating: number | null;
  reviews_count: number | null;
  source: string;
  opening_hours: string | null;
  latitude: number | null;
  longitude: number | null;
  socials: string | null;
  maps_url: string | null;
  place_id: string | null;
}

export interface ParsedImportRow {
  rowIndex: number;
  status: 'valid' | 'duplicate' | 'error';
  errorReason?: string;
  duplicateReason?: string;
  normalized: NormalizedBusinessInput;
}

export interface ImportPreviewResult {
  fileType: 'csv' | 'xlsx' | 'json';
  detectedColumns: string[];
  columnMapping: Partial<Record<CanonicalField, string>>;
  stats: {
    detected: number;
    valid: number;
    duplicates: number;
    errors: number;
  };
  rows: ParsedImportRow[];
}

export interface ImportCommitResult {
  detected: number;
  imported: number;
  skipped: number;
  duplicates: number;
  errors: number;
  importedBusinessIds: number[];
}

const COLUMN_ALIASES: Record<CanonicalField, string[]> = {
  name: [
    'name',
    'title',
    'company',
    'company_name',
    'business',
    'business_name',
    'organization',
    'название',
    'компания',
  ],
  category: [
    'category',
    'categories',
    'main_category',
    'type',
    'industry',
    'niche',
    'sector',
    'категория',
    'отрасль',
  ],
  city: ['city', 'municipality', 'town', 'locality', 'location', 'город'],
  address: ['address', 'full_address', 'street', 'street_address', 'адрес'],
  phone: ['phone', 'phones', 'phone_number', 'telephone', 'tel', 'mobile', 'телефон'],
  email: ['email', 'emails', 'e-mail', 'mail', 'contact_email', 'почта'],
  website: ['website', 'web', 'url', 'site', 'domain', 'homepage', 'сайт'],
  rating: ['rating', 'stars', 'score', 'google_rating', 'рейтинг'],
  reviews_count: ['reviews_count', 'review_count', 'reviews', 'num_reviews', 'отзывы'],
  source: ['source', 'origin', 'dataset', 'источник'],
  website_status: ['website_status', 'site_status', 'has_website'],
  opening_hours: ['opening_hours', 'hours', 'work_hours', 'working_hours', 'часы'],
  latitude: ['latitude', 'lat'],
  longitude: ['longitude', 'lng', 'lon', 'long'],
  socials: ['socials', 'social', 'social_medias', 'social_links'],
  maps_url: ['maps_url', 'map_url', 'google_maps_url'],
  place_id: ['place_id', 'cid'],
};

export function detectColumnMapping(headers: string[]): Partial<Record<CanonicalField, string>> {
  const mapping: Partial<Record<CanonicalField, string>> = {};
  const normalizedHeaders = headers.map((h) => ({
    raw: h,
    norm: h.trim().toLowerCase().replace(/[\s-]+/g, '_'),
  }));

  (Object.keys(COLUMN_ALIASES) as CanonicalField[]).forEach((field) => {
    const aliases = COLUMN_ALIASES[field];
    const exactMatch = normalizedHeaders.find((h) => aliases.includes(h.norm));
    if (exactMatch) {
      mapping[field] = exactMatch.raw;
      return;
    }
    const partialMatch = normalizedHeaders.find((h) =>
      aliases.some((alias) => h.norm.includes(alias)),
    );
    if (partialMatch) {
      mapping[field] = partialMatch.raw;
    }
  });

  return mapping;
}

export function normalizeWebsiteUrl(raw: string | null | undefined): {
  website: string | null;
  confirmedAbsent: boolean;
  invalidReason?: string;
} {
  if (!raw) {
    return { website: null, confirmedAbsent: false };
  }
  const trimmed = String(raw).trim();
  if (
    !trimmed ||
    trimmed === '-' ||
    trimmed.toLowerCase() === 'unknown' ||
    trimmed.toLowerCase() === 'n/a'
  ) {
    return { website: null, confirmedAbsent: false };
  }
  const lower = trimmed.toLowerCase();
  if (
    lower === 'none' ||
    lower === 'no' ||
    lower === 'no website' ||
    lower === 'absent' ||
    lower === 'нет'
  ) {
    return { website: null, confirmedAbsent: true };
  }

  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (
      (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
      !parsed.hostname.includes('.')
    ) {
      return {
        website: null,
        confirmedAbsent: false,
        invalidReason: `Invalid website URL: ${trimmed}`,
      };
    }
    return { website: parsed.toString(), confirmedAbsent: false };
  } catch {
    return {
      website: null,
      confirmedAbsent: false,
      invalidReason: `Malformed website URL: ${trimmed}`,
    };
  }
}

export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (!trimmed || trimmed === '-' || trimmed.toLowerCase() === 'unknown') return null;
  return trimmed;
}

function stringValue(val: unknown): string {
  if (val === undefined || val === null) return '';
  if (Array.isArray(val)) {
    return val
      .map((item) => (item === undefined || item === null ? '' : String(item).trim()))
      .filter(Boolean)
      .join(', ');
  }
  if (typeof val === 'object') {
    try {
      return JSON.stringify(val);
    } catch {
      return '';
    }
  }
  return String(val).trim();
}

export function parseRawRecordsFromUpload(
  filename: string,
  base64Content: string,
): { fileType: 'csv' | 'xlsx' | 'json'; records: Array<Record<string, unknown>> } {
  const lower = filename.toLowerCase();
  const buffer = Buffer.from(base64Content, 'base64');

  if (lower.endsWith('.json')) {
    const text = buffer.toString('utf-8').replace(/^\uFEFF/, '').trim();
    const parsed = JSON.parse(text) as unknown;
    let items: unknown[];
    if (Array.isArray(parsed)) {
      items = parsed;
    } else if (
      parsed &&
      typeof parsed === 'object' &&
      Array.isArray((parsed as Record<string, unknown>).businesses)
    ) {
      items = (parsed as Record<string, unknown>).businesses as unknown[];
    } else if (
      parsed &&
      typeof parsed === 'object' &&
      Array.isArray((parsed as Record<string, unknown>).data)
    ) {
      items = (parsed as Record<string, unknown>).data as unknown[];
    } else if (
      parsed &&
      typeof parsed === 'object' &&
      Array.isArray((parsed as Record<string, unknown>).rows)
    ) {
      items = (parsed as Record<string, unknown>).rows as unknown[];
    } else {
      throw new Error(
        'JSON must be an array of business objects or contain a businesses/data/rows array.',
      );
    }

    const records = items.filter(
      (item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object',
    );
    return { fileType: 'json', records };
  }

  if (lower.endsWith('.csv') || lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    let workbook: XLSX.WorkBook;
    if (lower.endsWith('.csv')) {
      const csvText = buffer.toString('utf-8').replace(/^\uFEFF/, '');
      const firstLine = csvText.split(/\r?\n/).find((line) => line.trim().length > 0) || '';
      const stripQuoted = firstLine.replace(/"[^"]*"/g, '');
      const semicolonCount = (stripQuoted.match(/;/g) || []).length;
      const commaCount = (stripQuoted.match(/,/g) || []).length;
      const fsSep = semicolonCount > commaCount ? ';' : ',';
      workbook = XLSX.read(csvText, { type: 'string', FS: fsSep });
    } else {
      workbook = XLSX.read(buffer, { type: 'buffer' });
    }
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      throw new Error('Spreadsheet contains no sheets.');
    }
    const sheet = workbook.Sheets[firstSheetName];
    const records = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: '',
    });
    return {
      fileType: lower.endsWith('.csv') ? 'csv' : 'xlsx',
      records,
    };
  }

  throw new Error('Unsupported file type. Upload a .csv, .xlsx, or .json file.');
}

function makeDedupeKey(name: string, city: string, address: string): string {
  const n = name.trim().toLowerCase().replace(/\s+/g, ' ');
  const loc = (city !== 'Unknown' ? city : address).trim().toLowerCase().replace(/\s+/g, ' ');
  return `${n}::${loc}`;
}

function normalizeRecordsWithDedupe(
  db: DatabaseSync,
  records: Array<Record<string, unknown>>,
  columnMapping: Partial<Record<CanonicalField, string>>,
  defaults: {
    source?: string;
    city?: string;
    category?: string;
    treatMissingWebsiteAsAbsent?: boolean;
  } = {},
): {
  stats: { detected: number; valid: number; duplicates: number; errors: number };
  rows: ParsedImportRow[];
} {
  const defaultSource = defaults.source || 'GeoLeadScraper';

  const existingRows = db
    .prepare('SELECT name, city, address, phone, website, place_id FROM businesses')
    .all() as Array<{
    name: string;
    city: string;
    address: string;
    phone: string | null;
    website: string | null;
    place_id: string | null;
  }>;

  const existingKeys = new Set<string>();
  const existingPhones = new Set<string>();
  const existingWebsites = new Set<string>();
  const existingPlaceIds = new Set<string>();

  for (const r of existingRows) {
    existingKeys.add(makeDedupeKey(r.name, r.city, r.address));
    if (r.phone) existingPhones.add(r.phone.replace(/\D/g, ''));
    if (r.website) existingWebsites.add(r.website.toLowerCase().replace(/\/+$/, ''));
    if (r.place_id) existingPlaceIds.add(r.place_id.trim());
  }

  const batchKeys = new Set<string>();
  const batchPhones = new Set<string>();
  const batchPlaceIds = new Set<string>();
  const parsedRows: ParsedImportRow[] = [];

  let valid = 0;
  let duplicates = 0;
  let errors = 0;

  const readField = (rec: Record<string, unknown>, field: CanonicalField): string => {
    const col = columnMapping[field];
    if (col && rec[col] !== undefined && rec[col] !== null) {
      return stringValue(rec[col]);
    }
    const aliases = COLUMN_ALIASES[field];
    for (const alias of aliases) {
      if (rec[alias] !== undefined && rec[alias] !== null) {
        const val = stringValue(rec[alias]);
        if (val) return val;
      }
    }
    for (const [key, raw] of Object.entries(rec)) {
      if (raw === undefined || raw === null) continue;
      const normKey = key.trim().toLowerCase().replace(/[\s-]+/g, '_');
      if (aliases.includes(normKey)) {
        const val = stringValue(raw);
        if (val) return val;
      }
    }
    return '';
  };

  records.forEach((rec, idx) => {
    const name = readField(rec, 'name');
    const category = readField(rec, 'category') || defaults.category || 'Unknown';
    const city = readField(rec, 'city') || defaults.city || 'Unknown';
    const address = readField(rec, 'address') || 'Unknown';
    const phone = normalizePhone(readField(rec, 'phone'));

    const rawEmailField = readField(rec, 'email');
    const firstEmail = rawEmailField
      .split(/[,\s;]+/)
      .map((item) => item.trim())
      .find((item) => item.includes('@'));
    const email = firstEmail || null;

    const rawWebsite = readField(rec, 'website');
    const rawWebsiteStatus = readField(rec, 'website_status').toLowerCase();
    const websiteCheck = normalizeWebsiteUrl(rawWebsite);

    const rawRating = readField(rec, 'rating');
    const parsedRating = rawRating ? Number(rawRating.replace(',', '.')) : NaN;
    const rating =
      Number.isFinite(parsedRating) && parsedRating >= 0 && parsedRating <= 5
        ? Number(parsedRating.toFixed(2))
        : null;

    const rawReviews = readField(rec, 'reviews_count');
    const parsedReviews = rawReviews ? Number(rawReviews.replace(/[^\d]/g, '')) : NaN;
    const reviews_count =
      Number.isFinite(parsedReviews) && parsedReviews >= 0 ? Math.round(parsedReviews) : null;

    const rawLat = readField(rec, 'latitude');
    const parsedLat = rawLat ? Number(rawLat) : NaN;
    const latitude = Number.isFinite(parsedLat) && parsedLat >= -90 && parsedLat <= 90 ? parsedLat : null;

    const rawLng = readField(rec, 'longitude');
    const parsedLng = rawLng ? Number(rawLng) : NaN;
    const longitude = Number.isFinite(parsedLng) && parsedLng >= -180 && parsedLng <= 180 ? parsedLng : null;

    const opening_hours = readField(rec, 'opening_hours') || null;
    const socials = readField(rec, 'socials') || null;
    const maps_url = readField(rec, 'maps_url') || null;
    const place_id = readField(rec, 'place_id') || null;

    const source = readField(rec, 'source') || defaultSource;
    const confirmedAbsent =
      websiteCheck.confirmedAbsent ||
      rawWebsiteStatus === 'confirmed_absent' ||
      rawWebsiteStatus === 'no_website' ||
      rawWebsiteStatus === 'false' ||
      (Boolean(defaults.treatMissingWebsiteAsAbsent) && !websiteCheck.website && !websiteCheck.invalidReason);

    const activity_status: 'active' | 'not_verified' =
      (reviews_count !== null && reviews_count > 0) ||
      (rating !== null && rating > 0) ||
      Boolean(websiteCheck.website) ||
      Boolean(phone)
        ? 'active'
        : 'not_verified';

    const normalized: NormalizedBusinessInput = {
      name,
      category,
      city,
      address,
      phone,
      email,
      website: websiteCheck.website,
      website_status: confirmedAbsent ? 'confirmed_absent' : 'not_verified',
      activity_status,
      rating,
      reviews_count,
      source,
      opening_hours,
      latitude,
      longitude,
      socials,
      maps_url,
      place_id,
    };

    if (!name) {
      errors++;
      parsedRows.push({
        rowIndex: idx + 1,
        status: 'error',
        errorReason: 'Missing required company name',
        normalized,
      });
      return;
    }

    if (rawEmailField && !email && !defaults.treatMissingWebsiteAsAbsent) {
      errors++;
      parsedRows.push({
        rowIndex: idx + 1,
        status: 'error',
        errorReason: `Invalid email format: ${rawEmailField}`,
        normalized,
      });
      return;
    }

    if (websiteCheck.invalidReason) {
      if (defaults.treatMissingWebsiteAsAbsent) {
        normalized.website = null;
        normalized.website_status = 'not_verified';
      } else {
        errors++;
        parsedRows.push({
          rowIndex: idx + 1,
          status: 'error',
          errorReason: websiteCheck.invalidReason,
          normalized,
        });
        return;
      }
    }

    const dedupeKey = makeDedupeKey(name, city, address);
    const phoneDigits = phone ? phone.replace(/\D/g, '') : '';
    const siteKey = websiteCheck.website ? websiteCheck.website.toLowerCase().replace(/\/+$/, '') : '';

    const isExistingDup =
      (place_id !== null && existingPlaceIds.has(place_id)) ||
      existingKeys.has(dedupeKey) ||
      (phoneDigits.length >= 7 && existingPhones.has(phoneDigits)) ||
      (siteKey.length > 0 && existingWebsites.has(siteKey));

    const isBatchDup =
      (place_id !== null && batchPlaceIds.has(place_id)) ||
      batchKeys.has(dedupeKey) ||
      (phoneDigits.length >= 7 && batchPhones.has(phoneDigits));

    if (isExistingDup || isBatchDup) {
      duplicates++;
      parsedRows.push({
        rowIndex: idx + 1,
        status: 'duplicate',
        duplicateReason: isExistingDup
          ? 'Already exists in SQLite database'
          : 'Duplicate row inside batch',
        normalized,
      });
      return;
    }

    batchKeys.add(dedupeKey);
    if (phoneDigits.length >= 7) batchPhones.add(phoneDigits);
    if (place_id) batchPlaceIds.add(place_id);
    valid++;
    parsedRows.push({
      rowIndex: idx + 1,
      status: 'valid',
      normalized,
    });
  });

  return {
    stats: {
      detected: records.length,
      valid,
      duplicates,
      errors,
    },
    rows: parsedRows,
  };
}

export function buildImportPreview(
  db: DatabaseSync,
  filename: string,
  base64Content: string,
  customMapping?: Partial<Record<CanonicalField, string>>,
  defaultSource = 'GeoLeadScraper',
): ImportPreviewResult {
  const { fileType, records } = parseRawRecordsFromUpload(filename, base64Content);

  const columnSet = new Set<string>();
  records.forEach((rec) => {
    Object.keys(rec).forEach((k) => columnSet.add(k));
  });
  const detectedColumns = Array.from(columnSet);
  const autoMapping = detectColumnMapping(detectedColumns);
  const columnMapping: Partial<Record<CanonicalField, string>> = {
    ...autoMapping,
    ...customMapping,
  };

  const { stats, rows } = normalizeRecordsWithDedupe(db, records, columnMapping, {
    source: defaultSource,
  });

  return {
    fileType,
    detectedColumns,
    columnMapping,
    stats,
    rows,
  };
}

export function commitImportToSqlite(
  db: DatabaseSync,
  preview: Pick<ImportPreviewResult, 'stats' | 'rows'>,
  sourceDateOverride?: string,
): ImportCommitResult {
  const now = sourceDateOverride || new Date().toISOString();
  const insertStmt = db.prepare(`
    INSERT INTO businesses (
      name, category, city, address, phone, email, website,
      website_status, activity_status, rating, reviews_count,
      source, source_date, audit_score, lead_score,
      opening_hours, latitude, longitude, socials, maps_url, place_id,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertContactStmt = db.prepare(`
    INSERT OR IGNORE INTO contacts (business_id, type, value, label, source, verified, created_at)
    VALUES (?, ?, ?, ?, ?, 0, ?)
  `);

  let imported = 0;
  let skipped = 0;
  const importedBusinessIds: number[] = [];

  db.exec('BEGIN');
  try {
    for (const row of preview.rows) {
      if (row.status !== 'valid') {
        skipped++;
        continue;
      }
      const n = row.normalized;
      const info = insertStmt.run(
        n.name,
        n.category,
        n.city,
        n.address,
        n.phone,
        n.email,
        n.website,
        n.website_status,
        n.activity_status,
        n.rating,
        n.reviews_count,
        n.source,
        now,
        n.opening_hours,
        n.latitude,
        n.longitude,
        n.socials,
        n.maps_url,
        n.place_id,
        now,
        now,
      );
      const bizId = Number(info.lastInsertRowid);
      imported++;
      importedBusinessIds.push(bizId);

      if (n.phone) {
        insertContactStmt.run(bizId, 'phone', n.phone, 'Primary phone', n.source, now);
      }
      if (n.email) {
        insertContactStmt.run(bizId, 'email', n.email, 'Primary email', n.source, now);
      }
      if (n.socials) {
        insertContactStmt.run(bizId, 'social', n.socials, 'Social link', n.source, now);
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  for (const bizId of importedBusinessIds) {
    recalculateBusinessScore(db, bizId);
  }

  return {
    detected: preview.stats.detected,
    imported,
    skipped,
    duplicates: preview.stats.duplicates,
    errors: preview.stats.errors,
    importedBusinessIds,
  };
}

export function isVerifiedWebsiteCardSource(source: string): boolean {
  const lower = source.trim().toLowerCase();
  return (
    lower.includes('google_maps') ||
    lower.includes('google maps') ||
    lower.includes('2gis') ||
    lower.includes('yandex_maps') ||
    lower.includes('yandex maps')
  );
}

export function importGeoLeadScraperRecords(
  db: DatabaseSync,
  rawRecords: Array<Record<string, unknown>>,
  options: {
    source: string;
    city: string;
    category: string;
    collectedAt?: string;
    treatMissingWebsiteAsAbsent?: boolean;
  },
): ImportCommitResult {
  const columnSet = new Set<string>();
  rawRecords.forEach((rec) => {
    Object.keys(rec).forEach((k) => columnSet.add(k));
  });
  const detectedColumns = Array.from(columnSet);
  const autoMapping = detectColumnMapping(detectedColumns);

  const treatAbsent =
    options.treatMissingWebsiteAsAbsent !== undefined
      ? options.treatMissingWebsiteAsAbsent
      : isVerifiedWebsiteCardSource(options.source);

  const normalized = normalizeRecordsWithDedupe(db, rawRecords, autoMapping, {
    source: options.source,
    city: options.city,
    category: options.category,
    treatMissingWebsiteAsAbsent: treatAbsent,
  });

  return commitImportToSqlite(db, normalized, options.collectedAt);
}
