import dns from 'node:dns/promises';
import type { DatabaseSync } from 'node:sqlite';
import type { EmailValidationResult } from './types.ts';

const MX_CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const MX_LOOKUP_TIMEOUT_MS = 5000;

const EMAIL_SYNTAX_REGEX = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;

const BLOCKED_LOCAL_PARTS = [
  /^no[-_.]?reply/i,
  /^do[-_.]?not[-_.]?reply/i,
  /^mailer-daemon$/i,
  /^postmaster$/i,
  /^bounce/i,
  /^abuse$/i,
];

const BLOCKED_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'domain.com',
  'test.com',
  'localhost',
  'sentry.io',
  'wixpress.com',
  'w3.org',
  'schema.org',
  'email.com',
]);

const ASSET_EXTENSION_REGEX = /\.(png|jpe?g|gif|svg|webp|ico|css|js|woff2?|ttf|map)$/i;

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function extractDomainFromEmail(email: string): string {
  const norm = normalizeEmail(email);
  const idx = norm.lastIndexOf('@');
  if (idx === -1) return '';
  return norm.slice(idx + 1).trim();
}

export function validateEmailSyntaxSync(rawEmail: string): EmailValidationResult {
  const email = normalizeEmail(rawEmail);
  if (!email) {
    return { email: '', domain: '', valid: false, reason: 'Email is empty' };
  }
  if (/\s/.test(email) || !EMAIL_SYNTAX_REGEX.test(email)) {
    return { email, domain: extractDomainFromEmail(email), valid: false, reason: 'Invalid email syntax' };
  }
  if (ASSET_EXTENSION_REGEX.test(email)) {
    return { email, domain: extractDomainFromEmail(email), valid: false, reason: 'Looks like a static asset filename' };
  }

  const [localPart, domain] = email.split('@');
  if (!localPart || !domain || domain.includes('..')) {
    return { email, domain: domain || '', valid: false, reason: 'Invalid email domain' };
  }
  if (BLOCKED_LOCAL_PARTS.some((re) => re.test(localPart))) {
    return { email, domain, valid: false, reason: 'Blocked system/noreply address' };
  }
  if (BLOCKED_DOMAINS.has(domain) || domain.endsWith('.local') || domain.endsWith('.internal')) {
    return { email, domain, valid: false, reason: 'Blocked placeholder or internal domain' };
  }
  return { email, domain, valid: true };
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timeout (${ms}ms)`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export async function checkDomainMx(
  db: DatabaseSync,
  rawDomain: string,
  options?: { forceRefresh?: boolean; resolver?: (domain: string) => Promise<Array<{ exchange: string; priority: number }>> },
): Promise<{ domain: string; hasMx: boolean; mxRecords: string[]; errorMessage: string | null; cached: boolean }> {
  const domain = rawDomain.trim().toLowerCase();
  if (!domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) {
    return { domain, hasMx: false, mxRecords: [], errorMessage: 'Invalid domain format', cached: false };
  }

  if (!options?.forceRefresh) {
    const cached = db
      .prepare('SELECT domain, has_mx, mx_records_json, error_message, checked_at FROM email_mx_cache WHERE domain = ?')
      .get(domain) as
      | { domain: string; has_mx: number; mx_records_json: string; error_message: string | null; checked_at: string }
      | undefined;

    if (cached) {
      const checkedMs = Date.parse(cached.checked_at);
      if (Number.isFinite(checkedMs) && Date.now() - checkedMs < MX_CACHE_TTL_MS) {
        let records: string[] = [];
        try {
          records = JSON.parse(cached.mx_records_json) as string[];
        } catch {
          records = [];
        }
        return {
          domain,
          hasMx: cached.has_mx === 1,
          mxRecords: records,
          errorMessage: cached.error_message,
          cached: true,
        };
      }
    }
  }

  const resolveFn = options?.resolver ?? ((d: string) => dns.resolveMx(d));
  const now = new Date().toISOString();
  let hasMx = false;
  let mxRecords: string[] = [];
  let errorMessage: string | null = null;

  try {
    const results = await withTimeout(resolveFn(domain), MX_LOOKUP_TIMEOUT_MS, 'DNS MX lookup');
    mxRecords = results
      .filter((r) => r && typeof r.exchange === 'string' && r.exchange.trim())
      .sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0))
      .map((r) => r.exchange.trim().toLowerCase());
    hasMx = mxRecords.length > 0;
    if (!hasMx) {
      errorMessage = 'Domain has no MX records';
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    errorMessage =
      code === 'ENODATA' || code === 'ENOTFOUND'
        ? 'Domain has no MX records'
        : err instanceof Error
          ? err.message
          : 'MX lookup failed';
    hasMx = false;
  }

  db.prepare(`
    INSERT INTO email_mx_cache (domain, has_mx, mx_records_json, error_message, checked_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(domain) DO UPDATE SET
      has_mx = excluded.has_mx,
      mx_records_json = excluded.mx_records_json,
      error_message = excluded.error_message,
      checked_at = excluded.checked_at
  `).run(domain, hasMx ? 1 : 0, JSON.stringify(mxRecords), errorMessage, now);

  return { domain, hasMx, mxRecords, errorMessage, cached: false };
}

export async function validateEmailWithMx(
  db: DatabaseSync,
  rawEmail: string,
  options?: { skipMxLookup?: boolean; forceRefresh?: boolean },
): Promise<EmailValidationResult> {
  const syntax = validateEmailSyntaxSync(rawEmail);
  if (!syntax.valid) return syntax;

  if (options?.skipMxLookup) {
    return syntax;
  }

  const mx = await checkDomainMx(db, syntax.domain, { forceRefresh: options?.forceRefresh });
  return {
    email: syntax.email,
    domain: syntax.domain,
    valid: mx.hasMx,
    hasMx: mx.hasMx,
    mxRecords: mx.mxRecords,
    reason: mx.hasMx ? undefined : mx.errorMessage || 'Domain has no MX records',
  };
}

export async function validateEmailsBatch(
  db: DatabaseSync,
  emails: string[],
  options?: { concurrency?: number; forceRefresh?: boolean },
): Promise<{
  total: number;
  validCount: number;
  invalidCount: number;
  results: EmailValidationResult[];
}> {
  const uniqueEmails = Array.from(new Set(emails.map((e) => normalizeEmail(e)).filter(Boolean)));
  const uniqueDomains = new Set<string>();
  const syntaxMap = new Map<string, EmailValidationResult>();

  for (const email of uniqueEmails) {
    const res = validateEmailSyntaxSync(email);
    syntaxMap.set(email, res);
    if (res.valid) {
      uniqueDomains.add(res.domain);
    }
  }

  const domains = Array.from(uniqueDomains);
  const mxMap = new Map<string, Awaited<ReturnType<typeof checkDomainMx>>>();
  const concurrency = Math.max(1, Math.min(8, options?.concurrency ?? 5));

  for (let i = 0; i < domains.length; i += concurrency) {
    const slice = domains.slice(i, i + concurrency);
    const settled = await Promise.all(
      slice.map((d) => checkDomainMx(db, d, { forceRefresh: options?.forceRefresh })),
    );
    for (const item of settled) {
      mxMap.set(item.domain, item);
    }
  }

  const results: EmailValidationResult[] = uniqueEmails.map((email) => {
    const syn = syntaxMap.get(email)!;
    if (!syn.valid) return syn;
    const mx = mxMap.get(syn.domain);
    if (!mx) return syn;
    return {
      email: syn.email,
      domain: syn.domain,
      valid: mx.hasMx,
      hasMx: mx.hasMx,
      mxRecords: mx.mxRecords,
      reason: mx.hasMx ? undefined : mx.errorMessage || 'Domain has no MX records',
    };
  });

  const validCount = results.filter((r) => r.valid).length;
  return {
    total: results.length,
    validCount,
    invalidCount: results.length - validCount,
    results,
  };
}
