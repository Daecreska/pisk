import type { DatabaseSync } from 'node:sqlite';
import type { LeadRecord } from './types.ts';

const SHARED_PLATFORM_HOSTS = new Set([
  'vk.com',
  'm.vk.com',
  'avito.ru',
  'm.avito.ru',
  't.me',
  'telegram.me',
  'instagram.com',
  'facebook.com',
  'fb.com',
  'wa.me',
  'whatsapp.com',
  'youtube.com',
  'youtu.be',
  'google.com',
  'maps.google.com',
  'yandex.ru',
  'yandex.by',
  '2gis.ru',
  '2gis.by',
  '2gis.kz',
  'ok.ru',
  'tiktok.com',
]);

export function normalizeDomain(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (!host || !host.includes('.') || SHARED_PLATFORM_HOSTS.has(host)) return null;
    return host;
  } catch {
    return null;
  }
}

export function normalizePhoneDigits(phone: string | null | undefined): string | null {
  if (!phone) return null;
  let digits = phone.replace(/\D/g, '');
  if (digits.length < 7) return null;
  if (digits.length === 11 && digits.startsWith('8')) {
    digits = `7${digits.slice(1)}`;
  }
  return digits;
}

function normalizeText(s: string | null | undefined): string {
  if (!s) return '';
  return s
    .toLowerCase()
    .replace(/[«»"'`.,/\\()\-–—]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractStreetNumbers(address: string): string[] {
  const matches = address.match(/\b\d+[а-яa-z]?\b/gi);
  return matches ? matches.map((m) => m.toLowerCase()) : [];
}

function tokenJaccard(a: string, b: string): number {
  const ta = new Set(a.split(' ').filter((w) => w.length >= 2));
  const tb = new Set(b.split(' ').filter((w) => w.length >= 2));
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) {
    if (tb.has(t)) inter++;
  }
  return inter / (ta.size + tb.size - inter);
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isRealValue(val: unknown): boolean {
  if (val === null || val === undefined) return false;
  if (typeof val === 'string') {
    const t = val.trim();
    return Boolean(t && t.toLowerCase() !== 'unknown' && t.toLowerCase() !== 'n/a' && t !== '-');
  }
  if (Array.isArray(val)) return val.length > 0;
  return true;
}

export type MatchLevel =
  | 'new_record'
  | 'source_external_id'
  | 'normalized_domain'
  | 'normalized_phone'
  | 'name_and_address'
  | 'fuzzy_name_location';

export interface DedupeImportSummary {
  found: number;
  imported: number;
  duplicates: number;
  errors: number;
  importedBusinessIds: number[];
  touchedBusinessIds: number[];
}

interface ExistingBusinessRow {
  id: number;
  name: string;
  category: string;
  city: string;
  address: string;
  country: string | null;
  description: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  website_status: string;
  activity_status: string;
  rating: number | null;
  reviews_count: number | null;
  opening_hours: string | null;
  latitude: number | null;
  longitude: number | null;
  socials: string | null;
  maps_url: string | null;
  place_id: string | null;
  seller_type: string | null;
  listing_type: string | null;
  discovered_at: string | null;
  last_seen_at: string | null;
  verification_status: string | null;
  field_provenance_json: string | null;
}

export function mergeAndImportLeads(
  db: DatabaseSync,
  sourceJobId: number | null,
  leads: LeadRecord[],
): DedupeImportSummary {
  const now = new Date().toISOString();
  const existingRows = db
    .prepare('SELECT * FROM businesses')
    .all() as unknown as ExistingBusinessRow[];

  const extSourceRows = db
    .prepare('SELECT business_id, source, source_record_id FROM business_sources WHERE source_record_id IS NOT NULL')
    .all() as Array<{ business_id: number; source: string; source_record_id: string }>;

  const extIndex = new Map<string, number>();
  for (const r of extSourceRows) {
    extIndex.set(`${r.source}::${r.source_record_id}`, r.business_id);
  }

  const byId = new Map<number, ExistingBusinessRow>();
  const domainIndex = new Map<string, number>();
  const phoneIndex = new Map<string, number>();
  const nameAddrIndex = new Map<string, number>();

  for (const row of existingRows) {
    byId.set(row.id, row);
    if (row.place_id) {
      extIndex.set(`google_maps::${row.place_id}`, row.id);
    }
    const dom = normalizeDomain(row.website);
    if (dom && !domainIndex.has(dom)) domainIndex.set(dom, row.id);
    const ph = normalizePhoneDigits(row.phone);
    if (ph && !phoneIndex.has(ph)) phoneIndex.set(ph, row.id);
    const normName = normalizeText(row.name);
    const normAddr = normalizeText(row.address);
    if (normName && normAddr && normAddr !== 'unknown') {
      nameAddrIndex.set(`${normName}::${normAddr}`, row.id);
    }
  }

  let imported = 0;
  let duplicates = 0;
  let errors = 0;
  const importedBusinessIds: number[] = [];
  const touchedBusinessIds = new Set<number>();

  const insertBizStmt = db.prepare(`
    INSERT INTO businesses (
      name, category, city, address, country, description, phone, email, website,
      website_status, activity_status, rating, reviews_count,
      source, source_date, audit_score, lead_score,
      opening_hours, latitude, longitude, socials, maps_url, place_id,
      seller_type, listing_type, discovered_at, last_seen_at, verification_status, field_provenance_json,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const upsertBizSourceStmt = db.prepare(`
    INSERT INTO business_sources (
      business_id, source, source_record_id, source_url, seller_type, listing_type,
      verification_status, discovered_at, last_seen_at, raw_payload_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(business_id, source, source_record_id) DO UPDATE SET
      source_url = COALESCE(excluded.source_url, business_sources.source_url),
      seller_type = COALESCE(excluded.seller_type, business_sources.seller_type),
      listing_type = COALESCE(excluded.listing_type, business_sources.listing_type),
      verification_status = excluded.verification_status,
      last_seen_at = excluded.last_seen_at,
      raw_payload_json = excluded.raw_payload_json
  `);

  const insertSourceResultStmt = db.prepare(`
    INSERT INTO source_results (
      source_job_id, business_id, source, source_record_id, source_url, raw_lead_json, match_level, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.exec('BEGIN');
  try {
    for (const lead of leads) {
      const cleanName = (lead.name || '').trim();
      if (!cleanName) {
        errors++;
        continue;
      }

      const cleanCity = (lead.city || '').trim() || 'Unknown';
      const cleanAddress = (lead.address || '').trim() || 'Unknown';
      const cleanCategory = (lead.business_type || '').trim() || 'Unknown';
      const cleanCountry = (lead.country || '').trim() || null;

      let matchedId: number | null = null;
      let matchLevel: MatchLevel = 'new_record';

      // Level 1: External ID of the same source
      if (lead.source_record_id) {
        const hit = extIndex.get(`${lead.source}::${lead.source_record_id}`);
        if (hit) {
          matchedId = hit;
          matchLevel = 'source_external_id';
        }
      }

      // Level 2: Normalized domain
      const dom = normalizeDomain(lead.website);
      if (!matchedId && dom) {
        const hit = domainIndex.get(dom);
        if (hit) {
          // Protect multi-branch franchises with clearly conflicting street addresses in same city
          const existing = byId.get(hit);
          if (existing && !branchesConflict(existing, cleanCity, cleanAddress)) {
            matchedId = hit;
            matchLevel = 'normalized_domain';
          }
        }
      }

      // Level 3: Normalized phone
      const ph = normalizePhoneDigits(lead.phone);
      if (!matchedId && ph) {
        const hit = phoneIndex.get(ph);
        if (hit) {
          const existing = byId.get(hit);
          if (existing && !branchesConflict(existing, cleanCity, cleanAddress)) {
            matchedId = hit;
            matchLevel = 'normalized_phone';
          }
        }
      }

      // Level 4: Normalized Name + Address
      const normName = normalizeText(cleanName);
      const normAddr = normalizeText(cleanAddress);
      if (!matchedId && normName && normAddr && normAddr !== 'unknown') {
        const hit = nameAddrIndex.get(`${normName}::${normAddr}`);
        if (hit) {
          matchedId = hit;
          matchLevel = 'name_and_address';
        }
      }

      // Level 5: Fuzzy Name + Location (preventing branch collapse)
      if (!matchedId && normName) {
        const normCity = normalizeText(cleanCity);
        for (const existing of byId.values()) {
          const exCity = normalizeText(existing.city);
          if (normCity !== 'unknown' && exCity !== 'unknown' && normCity !== exCity) continue;
          const exName = normalizeText(existing.name);
          const sim = tokenJaccard(normName, exName);
          if (sim < 0.85) continue;

          // If coordinates exist on both, require <= 150 meters
          if (
            lead.latitude !== null &&
            lead.longitude !== null &&
            existing.latitude !== null &&
            existing.longitude !== null
          ) {
            const dist = haversineMeters(
              lead.latitude,
              lead.longitude,
              existing.latitude,
              existing.longitude,
            );
            if (dist <= 150) {
              matchedId = existing.id;
              matchLevel = 'fuzzy_name_location';
              break;
            }
          } else {
            // Check address street numbers don't conflict and share street tokens
            const exAddr = normalizeText(existing.address);
            if (normAddr !== 'unknown' && exAddr !== 'unknown') {
              const numsA = extractStreetNumbers(normAddr);
              const numsB = extractStreetNumbers(exAddr);
              if (
                numsA.length > 0 &&
                numsB.length > 0 &&
                numsA[0] === numsB[0] &&
                tokenJaccard(normAddr, exAddr) >= 0.5
              ) {
                matchedId = existing.id;
                matchLevel = 'fuzzy_name_location';
                break;
              }
            }
          }
        }
      }

      if (matchedId) {
        duplicates++;
        const existing = byId.get(matchedId)!;
        const existingProv = parseJsonObj(existing.field_provenance_json);
        const mergedProv: Record<string, string> = { ...existingProv };

        const pickField = <T>(
          fieldName: string,
          currentVal: T,
          incomingVal: T,
        ): T => {
          if (isRealValue(currentVal)) {
            return currentVal;
          }
          if (isRealValue(incomingVal)) {
            mergedProv[fieldName] = lead.field_provenance[fieldName] || lead.source;
            return incomingVal;
          }
          return currentVal;
        };

        const nextCategory = pickField('business_type', existing.category, cleanCategory);
        const nextCity = pickField('city', existing.city, cleanCity);
        const nextAddress = pickField('address', existing.address, cleanAddress);
        const nextCountry = pickField('country', existing.country, cleanCountry);
        const nextDesc = pickField('description', existing.description, lead.description);
        const nextPhone = pickField('phone', existing.phone, lead.phone);
        const nextEmail = pickField('email', existing.email, lead.email);
        const nextWebsite = pickField('website', existing.website, lead.website);
        const nextHours = pickField('opening_hours', existing.opening_hours, lead.opening_hours);
        const nextLat = pickField('latitude', existing.latitude, lead.latitude);
        const nextLng = pickField('longitude', existing.longitude, lead.longitude);
        const nextRating = pickField('rating', existing.rating, lead.rating);
        const nextReviews = pickField('reviews_count', existing.reviews_count, lead.review_count);
        const nextMapsUrl = pickField('source_url', existing.maps_url, lead.source_url);
        const nextSellerType = pickField('seller_type', existing.seller_type, lead.seller_type);
        const nextListingType = pickField('listing_type', existing.listing_type, lead.listing_type);

        // Merge social links uniquely
        const existingSocials = (existing.socials || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const mergedSocials = Array.from(new Set([...existingSocials, ...lead.social_links]));
        if (existingSocials.length === 0 && lead.social_links.length > 0) {
          mergedProv.social_links = lead.source;
        }
        const nextSocials = mergedSocials.length > 0 ? mergedSocials.join(', ') : null;

        const nextWebsiteStatus =
          existing.website_status === 'verified_ok' ||
          existing.website_status === 'weak' ||
          existing.website_status === 'unreachable'
            ? existing.website_status
            : nextWebsite
              ? 'not_verified'
              : existing.website_status;

        const nextVerification =
          existing.verification_status === 'verified' || lead.verification_status === 'verified'
            ? 'verified'
            : existing.verification_status || lead.verification_status;

        const nextActivity =
          existing.activity_status === 'active' ||
          isRealValue(nextWebsite) ||
          isRealValue(nextPhone) ||
          (nextReviews !== null && nextReviews > 0)
            ? 'active'
            : 'not_verified';

        db.prepare(`
          UPDATE businesses SET
            category = ?, city = ?, address = ?, country = ?, description = ?,
            phone = ?, email = ?, website = ?, website_status = ?, activity_status = ?,
            rating = ?, reviews_count = ?, opening_hours = ?, latitude = ?, longitude = ?,
            socials = ?, maps_url = ?, seller_type = ?, listing_type = ?,
            last_seen_at = ?, verification_status = ?, field_provenance_json = ?, updated_at = ?
          WHERE id = ?
        `).run(
          nextCategory,
          nextCity,
          nextAddress,
          nextCountry,
          nextDesc,
          nextPhone,
          nextEmail,
          nextWebsite,
          nextWebsiteStatus,
          nextActivity,
          nextRating,
          nextReviews,
          nextHours,
          nextLat,
          nextLng,
          nextSocials,
          nextMapsUrl,
          nextSellerType,
          nextListingType,
          lead.last_seen_at || now,
          nextVerification,
          JSON.stringify(mergedProv),
          now,
          matchedId,
        );

        // Update in-memory row and indices
        Object.assign(existing, {
          category: nextCategory,
          city: nextCity,
          address: nextAddress,
          country: nextCountry,
          description: nextDesc,
          phone: nextPhone,
          email: nextEmail,
          website: nextWebsite,
          website_status: nextWebsiteStatus,
          activity_status: nextActivity,
          rating: nextRating,
          reviews_count: nextReviews,
          opening_hours: nextHours,
          latitude: nextLat,
          longitude: nextLng,
          socials: nextSocials,
          maps_url: nextMapsUrl,
          seller_type: nextSellerType,
          listing_type: nextListingType,
          last_seen_at: lead.last_seen_at || now,
          verification_status: nextVerification,
          field_provenance_json: JSON.stringify(mergedProv),
        });
        if (dom && !domainIndex.has(dom)) domainIndex.set(dom, matchedId);
        if (ph && !phoneIndex.has(ph)) phoneIndex.set(ph, matchedId);

        const recId = lead.source_record_id || `${lead.source}:${matchedId}`;
        extIndex.set(`${lead.source}::${recId}`, matchedId);

        upsertBizSourceStmt.run(
          matchedId,
          lead.source,
          recId,
          lead.source_url,
          lead.seller_type,
          lead.listing_type,
          lead.verification_status,
          lead.discovered_at || now,
          lead.last_seen_at || now,
          JSON.stringify(lead),
        );

        if (sourceJobId !== null) {
          insertSourceResultStmt.run(
            sourceJobId,
            matchedId,
            lead.source,
            lead.source_record_id,
            lead.source_url,
            JSON.stringify(lead),
            matchLevel,
            now,
          );
        }

        touchedBusinessIds.add(matchedId);
        continue;
      }

      // Insert brand-new company into businesses
      const prov: Record<string, string> = { ...lead.field_provenance };
      if (isRealValue(cleanName)) prov.name = prov.name || lead.source;
      if (isRealValue(cleanAddress)) prov.address = prov.address || lead.source;
      if (isRealValue(lead.phone)) prov.phone = prov.phone || lead.source;
      if (isRealValue(lead.email)) prov.email = prov.email || lead.source;
      if (isRealValue(lead.website)) prov.website = prov.website || lead.source;
      if (isRealValue(lead.opening_hours)) prov.opening_hours = prov.opening_hours || lead.source;
      if (lead.latitude !== null && lead.longitude !== null) prov.coordinates = prov.coordinates || lead.source;
      if (lead.social_links.length > 0) prov.social_links = prov.social_links || lead.source;

      const websiteStatus = lead.website
        ? 'not_verified'
        : lead.source === 'google_maps' || lead.source === '2gis' || lead.source === 'yandex_maps'
          ? 'confirmed_absent'
          : 'not_verified';

      const activityStatus =
        isRealValue(lead.website) ||
        isRealValue(lead.phone) ||
        (lead.review_count !== null && lead.review_count > 0) ||
        (lead.rating !== null && lead.rating > 0)
          ? 'active'
          : 'not_verified';

      const socialsStr = lead.social_links.length > 0 ? lead.social_links.join(', ') : null;
      const discoveredAt = lead.discovered_at || now;
      const lastSeenAt = lead.last_seen_at || now;

      const info = insertBizStmt.run(
        cleanName,
        cleanCategory,
        cleanCity,
        cleanAddress,
        cleanCountry,
        lead.description,
        lead.phone,
        lead.email,
        lead.website,
        websiteStatus,
        activityStatus,
        lead.rating,
        lead.review_count,
        lead.source,
        discoveredAt,
        lead.opening_hours,
        lead.latitude,
        lead.longitude,
        socialsStr,
        lead.source_url,
        lead.source === 'google_maps' ? lead.source_record_id : null,
        lead.seller_type,
        lead.listing_type,
        discoveredAt,
        lastSeenAt,
        lead.verification_status || 'not_verified',
        JSON.stringify(prov),
        now,
        now,
      );

      const newId = Number(info.lastInsertRowid);
      imported++;
      importedBusinessIds.push(newId);
      touchedBusinessIds.add(newId);

      const newRow: ExistingBusinessRow = {
        id: newId,
        name: cleanName,
        category: cleanCategory,
        city: cleanCity,
        address: cleanAddress,
        country: cleanCountry,
        description: lead.description,
        phone: lead.phone,
        email: lead.email,
        website: lead.website,
        website_status: websiteStatus,
        activity_status: activityStatus,
        rating: lead.rating,
        reviews_count: lead.review_count,
        opening_hours: lead.opening_hours,
        latitude: lead.latitude,
        longitude: lead.longitude,
        socials: socialsStr,
        maps_url: lead.source_url,
        place_id: lead.source === 'google_maps' ? lead.source_record_id : null,
        seller_type: lead.seller_type,
        listing_type: lead.listing_type,
        discovered_at: discoveredAt,
        last_seen_at: lastSeenAt,
        verification_status: lead.verification_status || 'not_verified',
        field_provenance_json: JSON.stringify(prov),
      };
      byId.set(newId, newRow);

      const recId = lead.source_record_id || `${lead.source}:${newId}`;
      extIndex.set(`${lead.source}::${recId}`, newId);
      if (dom && !domainIndex.has(dom)) domainIndex.set(dom, newId);
      if (ph && !phoneIndex.has(ph)) phoneIndex.set(ph, newId);
      if (normName && normAddr && normAddr !== 'unknown') {
        nameAddrIndex.set(`${normName}::${normAddr}`, newId);
      }

      upsertBizSourceStmt.run(
        newId,
        lead.source,
        recId,
        lead.source_url,
        lead.seller_type,
        lead.listing_type,
        lead.verification_status || 'not_verified',
        discoveredAt,
        lastSeenAt,
        JSON.stringify(lead),
      );

      if (sourceJobId !== null) {
        insertSourceResultStmt.run(
          sourceJobId,
          newId,
          lead.source,
          lead.source_record_id,
          lead.source_url,
          JSON.stringify(lead),
          'new_record',
          now,
        );
      }
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return {
    found: leads.length,
    imported,
    duplicates,
    errors,
    importedBusinessIds,
    touchedBusinessIds: Array.from(touchedBusinessIds),
  };
}

function branchesConflict(
  existing: ExistingBusinessRow,
  incomingCity: string,
  incomingAddress: string,
): boolean {
  const exCity = normalizeText(existing.city);
  const inCity = normalizeText(incomingCity);
  if (exCity !== 'unknown' && inCity !== 'unknown' && exCity !== inCity) {
    return true;
  }
  const exAddr = normalizeText(existing.address);
  const inAddr = normalizeText(incomingAddress);
  if (exAddr !== 'unknown' && inAddr !== 'unknown') {
    const numsA = extractStreetNumbers(exAddr);
    const numsB = extractStreetNumbers(inAddr);
    if (numsA.length > 0 && numsB.length > 0 && numsA[0] !== numsB[0]) {
      return true;
    }
  }
  return false;
}

function parseJsonObj(raw: string | null): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}
