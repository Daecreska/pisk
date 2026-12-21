import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { validatePublicHttpUrl } from '../auditor.ts';
import { getSetting } from '../queries.ts';

// 1x1 transparent GIF (43 bytes)
export const TRANSPARENT_1X1_GIF = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  'base64',
);

const TOKEN_REGEX = /^[a-f0-9]{24,64}$/i;
const SCANNER_GRACE_MS = 5000;

export function generateTrackingToken(): string {
  return crypto.randomBytes(24).toString('hex');
}

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function isTrackingUrlPubliclyUsable(
  rawUrl: string,
): Promise<{ usable: boolean; normalizedUrl: string; warning: string | null }> {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return {
      usable: false,
      normalizedUrl: '',
      warning: 'Open tracking выключен: публичный HTTPS Tracking Base URL не задан.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      usable: false,
      normalizedUrl: trimmed,
      warning: 'Некорректный формат Tracking Base URL (ожидается https://track.example.com).',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.local')) {
    return {
      usable: false,
      normalizedUrl: trimmed,
      warning:
        'Open tracking автоматически отключён для localhost / 127.0.0.1: почтовые серверы клиентов не смогут загрузить пиксель.',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      usable: false,
      normalizedUrl: trimmed,
      warning: 'Open tracking требует HTTPS URL (http:// блокируется большинством почтовых клиентов).',
    };
  }

  try {
    await validatePublicHttpUrl(trimmed);
    return { usable: true, normalizedUrl: parsed.toString().replace(/\/+$/, ''), warning: null };
  } catch (err) {
    return {
      usable: false,
      normalizedUrl: trimmed,
      warning: err instanceof Error ? err.message : 'Tracking Base URL не является публичным адресом.',
    };
  }
}

export function isTrackingUrlSyntaxPublicSync(rawUrl: string): {
  usable: boolean;
  normalizedUrl: string;
  warning: string | null;
} {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return {
      usable: false,
      normalizedUrl: '',
      warning: 'Open tracking выключен: публичный HTTPS Tracking Base URL не задан.',
    };
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.local')) {
      return {
        usable: false,
        normalizedUrl: trimmed,
        warning: 'Open tracking отключён для localhost / 127.0.0.1.',
      };
    }
    if (/^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) {
      return {
        usable: false,
        normalizedUrl: trimmed,
        warning: 'Open tracking отключён для приватного IP.',
      };
    }
    if (parsed.protocol !== 'https:') {
      return {
        usable: false,
        normalizedUrl: trimmed,
        warning: 'Open tracking требует HTTPS URL.',
      };
    }
    return { usable: true, normalizedUrl: parsed.toString().replace(/\/+$/, ''), warning: null };
  } catch {
    return {
      usable: false,
      normalizedUrl: trimmed,
      warning: 'Некорректный формат Tracking Base URL.',
    };
  }
}

export function buildTrackedHtmlBody(bodyText: string, baseUrl: string, token: string): string {
  const safeBase = baseUrl.replace(/\/+$/, '');
  const escaped = escapeHtml(bodyText).replace(/\r?\n/g, '<br />\n');
  const pixelUrl = `${safeBase}/api/outreach/track/open/${encodeURIComponent(token)}.gif`;
  return `<!doctype html><html><body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:14px;line-height:1.5;color:#111;">${escaped}<img src="${escapeHtml(pixelUrl)}" width="1" height="1" alt="" style="display:none;width:1px;height:1px;border:0;" /></body></html>`;
}

export interface TrackingHitResult {
  matched: boolean;
  ignoredReason?: string;
  firstOpen: boolean;
  messageId?: number;
  businessId?: number;
  toEmail?: string;
  businessName?: string;
}

export function recordOpenTrackingHit(
  db: DatabaseSync,
  rawToken: string,
  userAgent: string,
  nowMs = Date.now(),
): TrackingHitResult {
  const token = rawToken.trim().replace(/\.gif$/i, '');
  if (!TOKEN_REGEX.test(token)) {
    return { matched: false, ignoredReason: 'invalid_token', firstOpen: false };
  }

  const row = db
    .prepare(`
      SELECT m.id, m.business_id, m.account_id, m.campaign_id, m.to_email, m.status, m.sent_at, m.opened_at, m.open_count,
             b.name AS business_name
      FROM email_outreach_messages m
      LEFT JOIN businesses b ON b.id = m.business_id
      WHERE m.tracking_token = ?
    `)
    .get(token) as
    | {
        id: number;
        business_id: number;
        account_id: number | null;
        campaign_id: number | null;
        to_email: string;
        status: string;
        sent_at: string | null;
        opened_at: string | null;
        open_count: number;
        business_name: string | null;
      }
    | undefined;

  if (!row) {
    return { matched: false, ignoredReason: 'not_found', firstOpen: false };
  }

  // Ignore instant pre-fetch scanner hits (< 5 seconds after send)
  if (row.sent_at) {
    const sentMs = Date.parse(row.sent_at);
    if (Number.isFinite(sentMs) && nowMs - sentMs < SCANNER_GRACE_MS) {
      return { matched: true, ignoredReason: 'scanner_grace_period', firstOpen: false, messageId: row.id };
    }
  }

  const nowIso = new Date(nowMs).toISOString();
  const isFirstOpen = !row.opened_at;
  const cleanUa = userAgent.slice(0, 240);

  // Never overwrite 'replied' or 'bounced' back to 'opened'
  const nextStatus = row.status === 'sent' ? 'opened' : row.status;

  db.prepare(`
    UPDATE email_outreach_messages
    SET
      status = ?,
      opened_at = COALESCE(opened_at, ?),
      open_count = open_count + 1,
      first_open_ua = COALESCE(first_open_ua, ?),
      updated_at = ?
    WHERE id = ?
  `).run(nextStatus, nowIso, cleanUa || null, nowIso, row.id);

  if (isFirstOpen && row.account_id) {
    db.prepare('UPDATE mail_accounts SET opens_total = opens_total + 1, updated_at = ? WHERE id = ?').run(
      nowIso,
      row.account_id,
    );
  }
  if (isFirstOpen && row.campaign_id) {
    db.prepare('UPDATE email_campaigns SET opened_count = opened_count + 1, updated_at = ? WHERE id = ?').run(
      nowIso,
      row.campaign_id,
    );
  }

  return {
    matched: true,
    firstOpen: isFirstOpen,
    messageId: row.id,
    businessId: row.business_id,
    toEmail: row.to_email,
    businessName: row.business_name || row.to_email,
  };
}

export function shouldNotifyOnOpen(db: DatabaseSync): boolean {
  return getSetting(db, 'outreach_notify_on_open', '0') === '1';
}
