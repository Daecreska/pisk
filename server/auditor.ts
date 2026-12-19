import dns from 'node:dns/promises';
import net from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { logActivity } from './db.ts';
import { recalculateBusinessScore } from './scoring.ts';
import { getSecret } from './secrets.ts';

export interface AuditEvidenceItem {
  check: string;
  status: 'pass' | 'fail' | 'info';
  detail: string;
}

export interface ExtractedContacts {
  emails: string[];
  phones: string[];
  socials: string[];
}

export interface WebsiteAuditOutput {
  urlChecked: string;
  finalUrl: string;
  reachable: boolean;
  httpStatus: number | null;
  responseTimeMs: number | null;
  isHttps: boolean;
  pageTitle: string | null;
  hasMetaDescription: boolean;
  hasViewportMeta: boolean;
  hasH1: boolean;
  hasCanonical: boolean;
  hasContactForm: boolean;
  hasPhoneLink: boolean;
  hasEmailLink: boolean;
  hasMessengers: boolean;
  hasOnlineBooking: boolean;
  bookingProviders: string[];
  hasRobotsTxt: boolean;
  hasSitemapXml: boolean;
  isSpaShell: boolean;
  copyrightYear: number | null;
  imagesTotal: number;
  imagesMissingAlt: number;
  lighthousePerformance: number | null;
  lighthouseSeo: number | null;
  lighthouseAccessibility: number | null;
  lcpMs: number | null;
  extractedContacts: ExtractedContacts;
  auditEvidence: AuditEvidenceItem[];
  auditScore: number;
  isWeak: boolean;
  issues: string[];
  errorMessage: string | null;
  checkedAt: string;
}

const BOOKING_SIGNATURES: Array<{ name: string; pattern: RegExp }> = [
  { name: 'YCLIENTS', pattern: /yclients\.(com|ru)|n\d+\.yclients/i },
  { name: 'DIKIDI', pattern: /dikidi\.(net|ru|online)/i },
  { name: 'Alteg.io', pattern: /alteg\.io/i },
  { name: 'Fresha', pattern: /fresha\.com/i },
  { name: 'Calendly', pattern: /calendly\.com/i },
  { name: 'Booksy', pattern: /booksy\.com/i },
  { name: 'Treatwell', pattern: /treatwell\./i },
];

const IGNORED_EMAIL_DOMAINS = new Set([
  'example.com',
  'domain.com',
  'sentry.io',
  'wixpress.com',
  'w3.org',
  'schema.org',
]);

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 127) return true;
    if (parts[0] === 10) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('fe80')) return true;
    if (lower.startsWith('::ffff:')) {
      return isPrivateIp(lower.replace('::ffff:', ''));
    }
    return false;
  }
  return true;
}

export async function validatePublicHttpUrl(rawUrl: string): Promise<URL> {
  const candidate = /^https?:\/\//i.test(rawUrl.trim())
    ? rawUrl.trim()
    : `https://${rawUrl.trim()}`;
  const parsed = new URL(candidate);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http and https URLs are permitted.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('Localhost and internal hostnames cannot be audited.');
  }

  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) {
      throw new Error('Private or loopback IP addresses cannot be audited.');
    }
    return parsed;
  }

  const lookup = await dns.lookup(hostname, { all: true });
  if (!lookup.length || lookup.some((entry) => isPrivateIp(entry.address))) {
    throw new Error('Target domain resolves to a restricted network address.');
  }

  return parsed;
}

export async function fetchWithSsrfRedirectGuard(
  initialUrl: string,
  options: { timeoutMs?: number; maxRedirects?: number; headers?: Record<string, string> } = {},
  validator: (url: string) => Promise<URL> = validatePublicHttpUrl,
): Promise<{ response: Response; finalUrl: string; redirects: number }> {
  const maxRedirects = options.maxRedirects ?? 5;
  const timeoutMs = options.timeoutMs ?? 8000;
  let currentUrl = (await validator(initialUrl)).toString();
  let redirects = 0;

  while (true) {
    const response = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'User-Agent': 'LeadHunterWebsiteAuditor/2.0',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        ...(options.headers || {}),
      },
    });

    if (
      response.status >= 300 &&
      response.status < 400 &&
      response.headers.get('location')
    ) {
      if (redirects >= maxRedirects) {
        throw new Error(`Exceeded maximum redirect hops (${maxRedirects}).`);
      }
      const location = response.headers.get('location')!;
      const resolvedNext = new URL(location, currentUrl).toString();
      const validatedNext = await validator(resolvedNext);
      currentUrl = validatedNext.toString();
      redirects++;
      continue;
    }

    return { response, finalUrl: currentUrl, redirects };
  }
}

export function extractContactsFromHtml(html: string): ExtractedContacts {
  const emailsSet = new Set<string>();
  const mailtoRegex = /mailto:([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/gi;
  for (const match of html.matchAll(mailtoRegex)) {
    const e = match[1].toLowerCase().trim();
    const dom = e.split('@')[1] ?? '';
    if (!IGNORED_EMAIL_DOMAINS.has(dom) && !/\.(png|jpg|jpeg|svg|webp|gif|css|js)$/i.test(e)) {
      emailsSet.add(e);
    }
  }

  const textOnly = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  const emailRegex = /\b([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})\b/gi;
  for (const match of textOnly.matchAll(emailRegex)) {
    const e = match[1].toLowerCase().trim();
    const dom = e.split('@')[1] ?? '';
    if (!IGNORED_EMAIL_DOMAINS.has(dom) && !/\.(png|jpg|jpeg|svg|webp|gif|css|js)$/i.test(e)) {
      emailsSet.add(e);
    }
    if (emailsSet.size >= 10) break;
  }

  const phonesSet = new Set<string>();
  const telRegex = /href=["']tel:([^"']+)["']/gi;
  for (const match of html.matchAll(telRegex)) {
    const raw = decodeURIComponent(match[1]).replace(/[^\d+()\s-]/g, '').trim();
    if (raw.replace(/\D/g, '').length >= 7) {
      phonesSet.add(raw);
    }
  }

  const socialsSet = new Set<string>();
  const socialRegex =
    /https?:\/\/(?:www\.)?(?:instagram\.com|t\.me|vk\.com|facebook\.com|linkedin\.com|youtube\.com|wa\.me)\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]+/gi;
  for (const match of html.matchAll(socialRegex)) {
    const cleaned = match[0].replace(/["')>]+$/, '');
    if (cleaned.length <= 160) {
      socialsSet.add(cleaned);
    }
    if (socialsSet.size >= 15) break;
  }

  return {
    emails: Array.from(emailsSet).slice(0, 10),
    phones: Array.from(phonesSet).slice(0, 10),
    socials: Array.from(socialsSet).slice(0, 15),
  };
}

export function evaluateHtmlAudit(
  finalUrl: string,
  httpStatus: number,
  responseTimeMs: number,
  html: string,
  weakThreshold = 60,
): Omit<
  WebsiteAuditOutput,
  | 'urlChecked'
  | 'finalUrl'
  | 'checkedAt'
  | 'errorMessage'
  | 'hasRobotsTxt'
  | 'hasSitemapXml'
  | 'lighthousePerformance'
  | 'lighthouseSeo'
  | 'lighthouseAccessibility'
  | 'lcpMs'
> {
  const isHttps = finalUrl.startsWith('https://');
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const pageTitle = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim().slice(0, 140) : null;
  const hasMetaDescription = /<meta[^>]+name=["']description["'][^>]*>/i.test(html);
  const hasViewportMeta = /<meta[^>]+name=["']viewport["'][^>]*>/i.test(html);
  const hasH1 = /<h1[\s>]/i.test(html);
  const hasCanonical = /<link[^>]+rel=["']canonical["'][^>]*>/i.test(html);

  const hasContactForm = /<form[\s>]/i.test(html);
  const hasPhoneLink = /href=["']tel:/i.test(html);
  const hasEmailLink = /href=["']mailto:/i.test(html);
  const hasMessengers = /t\.me\/|wa\.me\/|api\.whatsapp\.com|viber:\/\//i.test(html);

  const bookingProviders = BOOKING_SIGNATURES.filter((sig) => sig.pattern.test(html)).map(
    (sig) => sig.name,
  );
  const hasOnlineBooking = bookingProviders.length > 0;

  const imgTags = html.match(/<img\b[^>]*>/gi) ?? [];
  const imagesTotal = imgTags.length;
  const imagesMissingAlt = imgTags.filter((tag) => !/\balt\s*=\s*["'][^"']+["']/i.test(tag)).length;

  let copyrightYear: number | null = null;
  const currentYear = new Date().getFullYear();
  const copyMatches = html.matchAll(/(?:©|&copy;|copyright)\s*(?:20\d{2}\s*[-–]\s*)?(20\d{2})/gi);
  for (const m of copyMatches) {
    const yr = Number(m[1]);
    if (yr >= 2000 && yr <= currentYear + 1) {
      if (copyrightYear === null || yr > copyrightYear) {
        copyrightYear = yr;
      }
    }
  }

  const visibleText = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const hasSpaRoot = /id=["'](?:root|app|__next|__nuxt)["']/i.test(html);
  const isSpaShell = hasSpaRoot && visibleText.length < 220;

  const extractedContacts = extractContactsFromHtml(html);

  const issues: string[] = [];
  const auditEvidence: AuditEvidenceItem[] = [];
  let score = 0;

  if (httpStatus >= 200 && httpStatus < 400) {
    score += 25;
    auditEvidence.push({ check: 'HTTP Status', status: 'pass', detail: `HTTP ${httpStatus} (${responseTimeMs}ms)` });
  } else {
    issues.push(`HTTP error status ${httpStatus}`);
    auditEvidence.push({ check: 'HTTP Status', status: 'fail', detail: `Returned HTTP ${httpStatus}` });
  }

  if (isHttps) {
    score += 15;
    auditEvidence.push({ check: 'HTTPS', status: 'pass', detail: 'Served over HTTPS' });
  } else {
    issues.push('Site is not served over HTTPS');
    auditEvidence.push({ check: 'HTTPS', status: 'fail', detail: 'Insecure HTTP scheme' });
  }

  if (responseTimeMs <= 1200) {
    score += 10;
  } else if (responseTimeMs <= 2500) {
    score += 5;
    issues.push(`Moderate server response time (${responseTimeMs}ms)`);
  } else {
    issues.push(`Slow server response time (${responseTimeMs}ms)`);
  }

  if (pageTitle && pageTitle.length > 0) {
    score += 10;
    auditEvidence.push({ check: 'Title', status: 'pass', detail: pageTitle });
  } else {
    issues.push('Missing <title> tag');
    auditEvidence.push({ check: 'Title', status: 'fail', detail: 'No <title> found' });
  }

  if (hasMetaDescription) {
    score += 10;
  } else {
    issues.push('Missing meta description');
    auditEvidence.push({ check: 'Meta Description', status: 'fail', detail: 'Missing meta[name=description]' });
  }

  if (hasViewportMeta) {
    score += 10;
  } else {
    issues.push('Missing mobile viewport meta tag');
    auditEvidence.push({ check: 'Mobile Viewport', status: 'fail', detail: 'Missing meta[name=viewport]' });
  }

  if (hasH1) {
    score += 5;
  } else {
    issues.push('Missing <h1> heading');
  }

  if (hasContactForm || hasMessengers || hasOnlineBooking) {
    score += 15;
  } else if (hasPhoneLink || hasEmailLink) {
    score += 5;
    issues.push('No contact form, messenger link, or online booking detected');
  } else {
    issues.push('No contact form, messenger link, or online booking detected');
  }
  if (isSpaShell) {
    issues.push('Client-side SPA shell detected with minimal SSR text');
  }
  if (imagesTotal > 0 && imagesMissingAlt > 0) {
    auditEvidence.push({
      check: 'Image Alt Attributes',
      status: 'info',
      detail: `${imagesMissingAlt} of ${imagesTotal} <img> tags lack descriptive alt text`,
    });
  }
  auditEvidence.push({
    check: 'Conversion Signals',
    status: hasContactForm || hasMessengers || hasOnlineBooking ? 'pass' : 'fail',
    detail: [
      hasContactForm ? 'Contact Form' : null,
      hasPhoneLink ? 'tel: link' : null,
      hasEmailLink ? 'mailto: link' : null,
      hasMessengers ? 'Messengers' : null,
      hasOnlineBooking ? `Booking (${bookingProviders.join(', ')})` : null,
    ]
      .filter(Boolean)
      .join(', ') || 'No conversion links detected in HTML',
  });

  const auditScore = Math.max(0, Math.min(100, score));
  const isWeak = httpStatus >= 400 || auditScore < weakThreshold;

  return {
    reachable: true,
    httpStatus,
    responseTimeMs,
    isHttps,
    pageTitle,
    hasMetaDescription,
    hasViewportMeta,
    hasH1,
    hasCanonical,
    hasContactForm,
    hasPhoneLink,
    hasEmailLink,
    hasMessengers,
    hasOnlineBooking,
    bookingProviders,
    isSpaShell,
    copyrightYear,
    imagesTotal,
    imagesMissingAlt,
    extractedContacts,
    auditEvidence,
    auditScore,
    isWeak,
    issues,
  };
}

async function checkOriginFiles(origin: string): Promise<{ hasRobotsTxt: boolean; hasSitemapXml: boolean }> {
  const check = async (url: string): Promise<boolean> => {
    try {
      await validatePublicHttpUrl(url);
      const res = await fetch(url, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(3000),
      });
      return res.status === 200;
    } catch {
      return false;
    }
  };
  const [hasRobotsTxt, hasSitemapXml] = await Promise.all([
    check(`${origin}/robots.txt`),
    check(`${origin}/sitemap.xml`),
  ]);
  return { hasRobotsTxt, hasSitemapXml };
}

async function fetchJinaMarkdownFallback(
  targetUrl: string,
  jinaApiKey: string | null,
): Promise<string | null> {
  try {
    const headers: Record<string, string> = { Accept: 'text/plain' };
    if (jinaApiKey) {
      headers.Authorization = `Bearer ${jinaApiKey}`;
    }
    const res = await fetch(`https://r.jina.ai/${targetUrl}`, {
      method: 'GET',
      signal: AbortSignal.timeout(8000),
      headers,
    });
    if (!res.ok) return null;
    const text = await res.text();
    return text.slice(0, 15000);
  } catch {
    return null;
  }
}

async function fetchPageSpeedInsights(
  targetUrl: string,
  apiKey: string | null,
): Promise<{
  performance: number | null;
  seo: number | null;
  accessibility: number | null;
  lcpMs: number | null;
}> {
  if (!apiKey) {
    return { performance: null, seo: null, accessibility: null, lcpMs: null };
  }
  try {
    const params = new URLSearchParams({
      url: targetUrl,
      strategy: 'mobile',
      key: apiKey,
    });
    params.append('category', 'performance');
    params.append('category', 'seo');
    params.append('category', 'accessibility');

    const res = await fetch(
      `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${params.toString()}`,
      { signal: AbortSignal.timeout(15000) },
    );
    if (!res.ok) {
      return { performance: null, seo: null, accessibility: null, lcpMs: null };
    }
    const data = (await res.json()) as {
      lighthouseResult?: {
        categories?: {
          performance?: { score?: number };
          seo?: { score?: number };
          accessibility?: { score?: number };
        };
        audits?: {
          'largest-contentful-paint'?: { numericValue?: number };
        };
      };
    };
    const cats = data.lighthouseResult?.categories;
    const lcp = data.lighthouseResult?.audits?.['largest-contentful-paint']?.numericValue;
    return {
      performance: typeof cats?.performance?.score === 'number' ? Math.round(cats.performance.score * 100) : null,
      seo: typeof cats?.seo?.score === 'number' ? Math.round(cats.seo.score * 100) : null,
      accessibility:
        typeof cats?.accessibility?.score === 'number'
          ? Math.round(cats.accessibility.score * 100)
          : null,
      lcpMs: typeof lcp === 'number' ? Math.round(lcp) : null,
    };
  } catch {
    return { performance: null, seo: null, accessibility: null, lcpMs: null };
  }
}

export async function runRealWebsiteAudit(
  db: DatabaseSync,
  businessId: number,
  weakThreshold = 60,
): Promise<WebsiteAuditOutput> {
  const business = db
    .prepare('SELECT id, name, website, email, socials FROM businesses WHERE id = ?')
    .get(businessId) as
    | { id: number; name: string; website: string | null; email: string | null; socials: string | null }
    | undefined;

  if (!business) {
    throw new Error('Business not found in SQLite.');
  }

  if (!business.website) {
    throw new Error('Company has no website URL on record. Add a URL or confirm absence first.');
  }

  const parsedUrl = await validatePublicHttpUrl(business.website);
  const checkedAt = new Date().toISOString();
  const startedAt = Date.now();

  let result: WebsiteAuditOutput;

  try {
    const { response, finalUrl } = await fetchWithSsrfRedirectGuard(parsedUrl.toString(), {
      timeoutMs: 8000,
      maxRedirects: 5,
    });
    const responseTimeMs = Date.now() - startedAt;
    const html = await response.text();
    const evaluated = evaluateHtmlAudit(
      finalUrl,
      response.status,
      responseTimeMs,
      html,
      weakThreshold,
    );

    const origin = new URL(finalUrl).origin;
    const jinaKey = getSecret(db, 'JINA_API_KEY');
    const psiKey = getSecret(db, 'PAGESPEED_API_KEY');

    const [originFiles, jinaText, psi] = await Promise.all([
      checkOriginFiles(origin),
      evaluated.isSpaShell ? fetchJinaMarkdownFallback(finalUrl, jinaKey) : Promise.resolve(null),
      fetchPageSpeedInsights(finalUrl, psiKey),
    ]);

    if (jinaText) {
      const extraContacts = extractContactsFromHtml(jinaText);
      evaluated.extractedContacts.emails = Array.from(
        new Set([...evaluated.extractedContacts.emails, ...extraContacts.emails]),
      ).slice(0, 10);
      evaluated.extractedContacts.socials = Array.from(
        new Set([...evaluated.extractedContacts.socials, ...extraContacts.socials]),
      ).slice(0, 15);
      evaluated.auditEvidence.push({
        check: 'Jina Reader Fallback',
        status: 'info',
        detail: `Fetched ${jinaText.length} chars rendered markdown from SPA`,
      });
    }

    if (psi.performance !== null) {
      evaluated.auditEvidence.push({
        check: 'Google PageSpeed (Mobile)',
        status: psi.performance >= 70 ? 'pass' : 'fail',
        detail: `Perf ${psi.performance}, SEO ${psi.seo ?? '—'}, A11y ${psi.accessibility ?? '—'}${
          psi.lcpMs !== null ? `, LCP ${psi.lcpMs}ms` : ''
        }`,
      });
    }

    result = {
      urlChecked: parsedUrl.toString(),
      finalUrl,
      ...evaluated,
      hasRobotsTxt: originFiles.hasRobotsTxt,
      hasSitemapXml: originFiles.hasSitemapXml,
      lighthousePerformance: psi.performance,
      lighthouseSeo: psi.seo,
      lighthouseAccessibility: psi.accessibility,
      lcpMs: psi.lcpMs,
      errorMessage: null,
      checkedAt,
    };
  } catch (err) {
    const responseTimeMs = Date.now() - startedAt;
    const message = err instanceof Error ? err.message : 'Network error while reaching website';
    result = {
      urlChecked: parsedUrl.toString(),
      finalUrl: parsedUrl.toString(),
      reachable: false,
      httpStatus: null,
      responseTimeMs,
      isHttps: parsedUrl.protocol === 'https:',
      pageTitle: null,
      hasMetaDescription: false,
      hasViewportMeta: false,
      hasH1: false,
      hasCanonical: false,
      hasContactForm: false,
      hasPhoneLink: false,
      hasEmailLink: false,
      hasMessengers: false,
      hasOnlineBooking: false,
      bookingProviders: [],
      hasRobotsTxt: false,
      hasSitemapXml: false,
      isSpaShell: false,
      copyrightYear: null,
      imagesTotal: 0,
      imagesMissingAlt: 0,
      lighthousePerformance: null,
      lighthouseSeo: null,
      lighthouseAccessibility: null,
      lcpMs: null,
      extractedContacts: { emails: [], phones: [], socials: [] },
      auditEvidence: [{ check: 'Reachability', status: 'fail', detail: message }],
      auditScore: 0,
      isWeak: true,
      issues: [`Website unreachable: ${message}`],
      errorMessage: message,
      checkedAt,
    };
  }

  db.exec('BEGIN');
  try {
    db.prepare(`
      INSERT INTO website_audits (
        business_id, url_checked, reachable, http_status, response_time_ms,
        is_https, page_title, has_meta_description, has_viewport_meta, has_h1,
        audit_score, is_weak, issues_json, error_message,
        has_contact_form, has_phone_link, has_email_link, has_messengers,
        has_online_booking, booking_providers_json, has_robots_txt, has_sitemap_xml,
        is_spa_shell, copyright_year, lighthouse_performance, lighthouse_seo,
        lighthouse_accessibility, lcp_ms, extracted_contacts_json, audit_evidence_json,
        checked_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      businessId,
      result.urlChecked,
      result.reachable ? 1 : 0,
      result.httpStatus,
      result.responseTimeMs,
      result.isHttps ? 1 : 0,
      result.pageTitle,
      result.hasMetaDescription ? 1 : 0,
      result.hasViewportMeta ? 1 : 0,
      result.hasH1 ? 1 : 0,
      result.auditScore,
      result.isWeak ? 1 : 0,
      JSON.stringify(result.issues),
      result.errorMessage,
      result.hasContactForm ? 1 : 0,
      result.hasPhoneLink ? 1 : 0,
      result.hasEmailLink ? 1 : 0,
      result.hasMessengers ? 1 : 0,
      result.hasOnlineBooking ? 1 : 0,
      JSON.stringify(result.bookingProviders),
      result.hasRobotsTxt ? 1 : 0,
      result.hasSitemapXml ? 1 : 0,
      result.isSpaShell ? 1 : 0,
      result.copyrightYear,
      result.lighthousePerformance,
      result.lighthouseSeo,
      result.lighthouseAccessibility,
      result.lcpMs,
      JSON.stringify(result.extractedContacts),
      JSON.stringify(result.auditEvidence),
      result.checkedAt,
    );

    const nextWebsiteStatus = !result.reachable
      ? 'unreachable'
      : result.isWeak
        ? 'weak'
        : 'verified_ok';

    const nextEmail = business.email || result.extractedContacts.emails[0] || null;
    const nextSocials =
      business.socials ||
      (result.extractedContacts.socials.length > 0
        ? result.extractedContacts.socials.join(', ')
        : null);

    db.prepare(`
      UPDATE businesses
      SET website_status = ?, audit_score = ?, last_audited_at = ?, email = ?, socials = ?, updated_at = ?
      WHERE id = ?
    `).run(
      nextWebsiteStatus,
      result.auditScore,
      result.checkedAt,
      nextEmail,
      nextSocials,
      result.checkedAt,
      businessId,
    );

    const insertContact = db.prepare(`
      INSERT OR IGNORE INTO contacts (business_id, type, value, label, source, verified, created_at)
      VALUES (?, ?, ?, ?, 'website_audit', 1, ?)
    `);
    for (const email of result.extractedContacts.emails) {
      insertContact.run(businessId, 'email', email, 'Website HTML', result.checkedAt);
    }
    for (const phone of result.extractedContacts.phones) {
      insertContact.run(businessId, 'phone', phone, 'Website tel:', result.checkedAt);
    }
    for (const social of result.extractedContacts.socials) {
      insertContact.run(businessId, 'social', social, 'Website link', result.checkedAt);
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  recalculateBusinessScore(db, businessId);
  logActivity(
    db,
    result.reachable ? 'success' : 'warn',
    'auditor',
    `Audited ${business.name}: ${result.reachable ? `HTTP ${result.httpStatus}, score ${result.auditScore}/100` : result.errorMessage}`,
    { businessId, url: result.urlChecked },
  );

  return result;
}
