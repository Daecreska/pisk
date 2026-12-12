import dns from 'node:dns/promises';
import net from 'node:net';
import type { DatabaseSync } from 'node:sqlite';

export interface WebsiteAuditOutput {
  urlChecked: string;
  reachable: boolean;
  httpStatus: number | null;
  responseTimeMs: number | null;
  isHttps: boolean;
  pageTitle: string | null;
  hasMetaDescription: boolean;
  hasViewportMeta: boolean;
  hasH1: boolean;
  auditScore: number;
  isWeak: boolean;
  issues: string[];
  errorMessage: string | null;
  checkedAt: string;
}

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

export function evaluateHtmlAudit(
  finalUrl: string,
  httpStatus: number,
  responseTimeMs: number,
  html: string,
  weakThreshold = 60,
): Omit<WebsiteAuditOutput, 'urlChecked' | 'checkedAt' | 'errorMessage'> {
  const isHttps = finalUrl.startsWith('https://');
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const pageTitle = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim().slice(0, 140) : null;
  const hasMetaDescription = /<meta[^>]+name=["']description["'][^>]*>/i.test(html);
  const hasViewportMeta = /<meta[^>]+name=["']viewport["'][^>]*>/i.test(html);
  const hasH1 = /<h1[\s>]/i.test(html);

  const issues: string[] = [];
  let score = 0;

  if (httpStatus >= 200 && httpStatus < 400) {
    score += 30;
  } else {
    issues.push(`HTTP error status ${httpStatus}`);
  }

  if (isHttps) {
    score += 20;
  } else {
    issues.push('Site is not served over HTTPS');
  }

  if (responseTimeMs <= 1200) {
    score += 15;
  } else if (responseTimeMs <= 2500) {
    score += 8;
    issues.push(`Moderate server response time (${responseTimeMs}ms)`);
  } else {
    issues.push(`Slow server response time (${responseTimeMs}ms)`);
  }

  if (pageTitle && pageTitle.length > 0) {
    score += 10;
  } else {
    issues.push('Missing <title> tag');
  }

  if (hasMetaDescription) {
    score += 10;
  } else {
    issues.push('Missing meta description');
  }

  if (hasViewportMeta) {
    score += 10;
  } else {
    issues.push('Missing mobile viewport meta tag');
  }

  if (hasH1) {
    score += 5;
  } else {
    issues.push('Missing <h1> heading');
  }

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
    auditScore,
    isWeak,
    issues,
  };
}

export async function runRealWebsiteAudit(
  db: DatabaseSync,
  businessId: number,
  weakThreshold = 60,
): Promise<WebsiteAuditOutput> {
  const business = db
    .prepare('SELECT id, name, website FROM businesses WHERE id = ?')
    .get(businessId) as { id: number; name: string; website: string | null } | undefined;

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
    const response = await fetch(parsedUrl.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
      headers: {
        'User-Agent': 'BuildlyWebsiteAuditor/1.0',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      },
    });
    const responseTimeMs = Date.now() - startedAt;
    const html = await response.text();
    const evaluated = evaluateHtmlAudit(
      response.url || parsedUrl.toString(),
      response.status,
      responseTimeMs,
      html,
      weakThreshold,
    );

    result = {
      urlChecked: parsedUrl.toString(),
      ...evaluated,
      errorMessage: null,
      checkedAt,
    };
  } catch (err) {
    const responseTimeMs = Date.now() - startedAt;
    const message = err instanceof Error ? err.message : 'Network error while reaching website';
    result = {
      urlChecked: parsedUrl.toString(),
      reachable: false,
      httpStatus: null,
      responseTimeMs,
      isHttps: parsedUrl.protocol === 'https:',
      pageTitle: null,
      hasMetaDescription: false,
      hasViewportMeta: false,
      hasH1: false,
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
        audit_score, is_weak, issues_json, error_message, checked_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
      result.checkedAt,
    );

    const nextWebsiteStatus = !result.reachable
      ? 'unreachable'
      : result.isWeak
        ? 'weak'
        : 'verified_ok';

    db.prepare(`
      UPDATE businesses
      SET website_status = ?, audit_score = ?, updated_at = ?
      WHERE id = ?
    `).run(nextWebsiteStatus, result.auditScore, result.checkedAt, businessId);

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return result;
}
