import type { DatabaseSync } from 'node:sqlite';
import { logActivity } from './db.ts';
import { recalculateBusinessScore } from './scoring.ts';
import { getSecret } from './secrets.ts';

const DIRECTORY_AGGREGATORS = [
  '2gis.',
  'yandex.',
  'ya.ru',
  'zoon.',
  'yell.',
  'flamp.',
  'facebook.com',
  'instagram.com',
  'vk.com',
  'ok.ru',
  't.me',
  'linkedin.com',
  'youtube.com',
  'google.com/maps',
  'tripadvisor.',
  'foursquare.com',
  'yelp.com',
];

function isDirectoryOrSocial(url: string): boolean {
  const lower = url.toLowerCase();
  return DIRECTORY_AGGREGATORS.some((dom) => lower.includes(dom));
}

function isSocialLink(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    lower.includes('instagram.com/') ||
    lower.includes('t.me/') ||
    lower.includes('vk.com/') ||
    lower.includes('facebook.com/') ||
    lower.includes('linkedin.com/')
  );
}

export async function enrichBusinessContacts(
  db: DatabaseSync,
  businessId: number,
): Promise<{
  websiteFound: string | null;
  emailsFound: string[];
  socialsFound: string[];
}> {
  const biz = db.prepare('SELECT * FROM businesses WHERE id = ?').get(businessId) as
    | Record<string, unknown>
    | undefined;
  if (!biz) {
    throw new Error(`Business #${businessId} not found.`);
  }

  const serperKey = getSecret(db, 'SERPER_API_KEY');
  const hunterKey = getSecret(db, 'HUNTER_API_KEY');
  const now = new Date().toISOString();

  let website = typeof biz.website === 'string' && biz.website.trim() ? biz.website.trim() : null;
  let websiteFound: string | null = null;
  const emailsFound: string[] = [];
  const socialsFound: string[] = [];

  // 1. Find official website via Serper Google Search (strictly filtering out aggregators)
  if (!website && serperKey) {
    try {
      const q = `"${String(biz.name)}" ${String(biz.city !== 'Unknown' ? biz.city : '')}`.trim();
      const res = await fetch('https://google.serper.dev/search', {
        method: 'POST',
        signal: AbortSignal.timeout(12000),
        headers: { 'X-API-KEY': serperKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ q, num: 6 }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          organic?: Array<{ link?: string; title?: string }>;
        };
        for (const item of data.organic ?? []) {
          if (!item.link) continue;
          let parsedLink: URL;
          try {
            parsedLink = new URL(item.link.trim());
            if (
              (parsedLink.protocol !== 'http:' && parsedLink.protocol !== 'https:') ||
              !parsedLink.hostname.includes('.')
            ) {
              continue;
            }
          } catch {
            continue;
          }
          const safeLink = parsedLink.toString();
          if (isSocialLink(safeLink)) {
            socialsFound.push(safeLink);
            continue;
          }
          if (!isDirectoryOrSocial(safeLink) && !websiteFound) {
            websiteFound = safeLink;
            website = safeLink;
          }
        }
      }
    } catch {
      // Soft skip on transient network error
    }
  }

  // 2. Domain email enrichment via Hunter.io — STRICTLY Priority A or B to save free-tier credits
  const tier = String(biz.priority_tier ?? '');
  if (website && hunterKey && (tier === 'A' || tier === 'B')) {
    try {
      const domain = new URL(website).hostname.replace(/^www\./, '');
      const params = new URLSearchParams({ domain, api_key: hunterKey });
      const res = await fetch(`https://api.hunter.io/v2/domain-search?${params.toString()}`, {
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          data?: { emails?: Array<{ value: string; type?: string }> };
        };
        for (const entry of data.data?.emails ?? []) {
          if (entry.value && entry.value.includes('@')) {
            emailsFound.push(entry.value.toLowerCase());
          }
        }
      }
    } catch {
      // Soft skip
    }
  }

  db.exec('BEGIN');
  try {
    const insertContact = db.prepare(`
      INSERT OR IGNORE INTO contacts (business_id, type, value, label, source, verified, created_at)
      VALUES (?, ?, ?, ?, ?, 1, ?)
    `);

    for (const email of emailsFound) {
      insertContact.run(businessId, 'email', email, 'Hunter.io domain search', 'hunter_io', now);
    }
    for (const social of socialsFound) {
      insertContact.run(businessId, 'social', social, 'Serper search', 'serper', now);
    }

    const nextWebsite = biz.website ? String(biz.website) : websiteFound;
    const nextEmail = biz.email ? String(biz.email) : emailsFound[0] || null;
    const nextSocials: string | null =
      typeof biz.socials === 'string' && biz.socials.trim()
        ? biz.socials
        : socialsFound.length > 0
          ? Array.from(new Set(socialsFound)).join(', ')
          : null;
    const nextWebsiteStatus =
      websiteFound && String(biz.website_status) === 'confirmed_absent'
        ? 'not_verified'
        : String(biz.website_status);

    db.prepare(`
      UPDATE businesses
      SET website = ?, website_status = ?, email = ?, socials = ?, updated_at = ?
      WHERE id = ?
    `).run(nextWebsite, nextWebsiteStatus, nextEmail, nextSocials, now, businessId);

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  recalculateBusinessScore(db, businessId);
  if (websiteFound || emailsFound.length > 0 || socialsFound.length > 0) {
    logActivity(
      db,
      'success',
      'enricher',
      `Enriched ${String(biz.name)}: website=${websiteFound ? 'yes' : 'no'}, emails=${emailsFound.length}, socials=${socialsFound.length}`,
      { businessId },
    );
  }

  return { websiteFound, emailsFound, socialsFound };
}
