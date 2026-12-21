import type { DatabaseSync } from 'node:sqlite';
import { getSetting, setSetting } from '../queries.ts';
import { getSecret } from '../secrets.ts';
import { listMailAccounts } from './mailAccounts.ts';
import { extractDomainFromEmail, normalizeEmail } from './mxValidator.ts';
import { isTrackingUrlSyntaxPublicSync } from './tracking.ts';
import { DEFAULT_OUTREACH_TIMEZONE, type OutreachSettings, type StopListReason } from './types.ts';

export function neutralizeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  const trimmedStart = str.replace(/^[\t\r ]+/, '');
  const needsPrefix =
    /^[=+\-@\t\r]/.test(str) || /^[=+\-@]/.test(trimmedStart);
  const safe = needsPrefix ? `'${str}` : str;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function getOutreachSettings(db: DatabaseSync): OutreachSettings {
  const trackingBaseUrl = getSetting(db, 'outreach_tracking_base_url', '').trim();
  const trackCheck = isTrackingUrlSyntaxPublicSync(trackingBaseUrl);
  const telegramConfigured = Boolean(
    getSecret(db, 'TELEGRAM_BOT_TOKEN') && getSecret(db, 'TELEGRAM_CHAT_ID'),
  );
  return {
    globalPaused: getSetting(db, 'outreach_global_paused', '0') === '1',
    imapPollMinutes: Math.max(2, Math.min(30, Number(getSetting(db, 'outreach_imap_poll_minutes', '5')) || 5)),
    trackingBaseUrl,
    trackingActive: trackCheck.usable,
    trackingWarning: trackCheck.warning,
    notifyOnOpen: getSetting(db, 'outreach_notify_on_open', '0') === '1',
    dailySummaryTime: getSetting(db, 'outreach_daily_summary_time', '18:30'),
    defaultTimezone: getSetting(db, 'outreach_default_timezone', DEFAULT_OUTREACH_TIMEZONE),
    defaultWindowStart: getSetting(db, 'outreach_default_window_start', '09:30'),
    defaultWindowEnd: getSetting(db, 'outreach_default_window_end', '17:30'),
    defaultSkipWeekends: getSetting(db, 'outreach_default_skip_weekends', '1') === '1',
    defaultSenderName: getSetting(db, 'outreach_default_sender_name', ''),
    defaultSenderContact: getSetting(db, 'outreach_default_sender_contact', ''),
    telegramConfigured,
  };
}

export function updateOutreachSettings(
  db: DatabaseSync,
  patch: Partial<{
    globalPaused: boolean;
    imapPollMinutes: number;
    trackingBaseUrl: string;
    notifyOnOpen: boolean;
    dailySummaryTime: string;
    defaultTimezone: string;
    defaultWindowStart: string;
    defaultWindowEnd: string;
    defaultSkipWeekends: boolean;
    defaultSenderName: string;
    defaultSenderContact: string;
  }>,
): OutreachSettings {
  if (typeof patch.globalPaused === 'boolean') {
    setSetting(db, 'outreach_global_paused', patch.globalPaused ? '1' : '0');
  }
  if (typeof patch.imapPollMinutes === 'number' && Number.isFinite(patch.imapPollMinutes)) {
    setSetting(db, 'outreach_imap_poll_minutes', String(Math.max(2, Math.min(30, Math.round(patch.imapPollMinutes)))));
  }
  if (typeof patch.trackingBaseUrl === 'string') {
    const clean = patch.trackingBaseUrl.trim().replace(/\/+$/, '');
    if (clean) {
      try {
        new URL(clean);
      } catch {
        throw new Error('Tracking Base URL должен быть корректным URL (например https://track.example.com).');
      }
    }
    setSetting(db, 'outreach_tracking_base_url', clean);
  }
  if (typeof patch.notifyOnOpen === 'boolean') {
    setSetting(db, 'outreach_notify_on_open', patch.notifyOnOpen ? '1' : '0');
  }
  if (typeof patch.dailySummaryTime === 'string' && /^\d{2}:\d{2}$/.test(patch.dailySummaryTime.trim())) {
    setSetting(db, 'outreach_daily_summary_time', patch.dailySummaryTime.trim());
  }
  if (typeof patch.defaultTimezone === 'string' && patch.defaultTimezone.trim()) {
    const tz = patch.defaultTimezone.trim();
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
      setSetting(db, 'outreach_default_timezone', tz);
    } catch {
      throw new Error(`Некорректный часовой пояс: ${tz}`);
    }
  }
  if (typeof patch.defaultWindowStart === 'string' && /^\d{2}:\d{2}$/.test(patch.defaultWindowStart.trim())) {
    setSetting(db, 'outreach_default_window_start', patch.defaultWindowStart.trim());
  }
  if (typeof patch.defaultWindowEnd === 'string' && /^\d{2}:\d{2}$/.test(patch.defaultWindowEnd.trim())) {
    setSetting(db, 'outreach_default_window_end', patch.defaultWindowEnd.trim());
  }
  if (typeof patch.defaultSkipWeekends === 'boolean') {
    setSetting(db, 'outreach_default_skip_weekends', patch.defaultSkipWeekends ? '1' : '0');
  }
  if (typeof patch.defaultSenderName === 'string') {
    setSetting(db, 'outreach_default_sender_name', patch.defaultSenderName.trim());
  }
  if (typeof patch.defaultSenderContact === 'string') {
    setSetting(db, 'outreach_default_sender_contact', patch.defaultSenderContact.trim());
  }
  return getOutreachSettings(db);
}

export function addToStopList(
  db: DatabaseSync,
  rawEmail: string,
  reason: StopListReason = 'manual',
  options?: { blockDomain?: boolean; sourceBusinessId?: number | null },
): void {
  const email = normalizeEmail(rawEmail);
  if (!email) return;
  const domain = options?.blockDomain ? extractDomainFromEmail(email) : null;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO email_stop_list (email, domain, reason, source_business_id, created_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET
      domain = COALESCE(excluded.domain, email_stop_list.domain),
      reason = excluded.reason,
      source_business_id = COALESCE(excluded.source_business_id, email_stop_list.source_business_id)
  `).run(email, domain, reason, options?.sourceBusinessId ?? null, now);
}

export function isInStopList(db: DatabaseSync, rawEmail: string): boolean {
  const email = normalizeEmail(rawEmail);
  if (!email) return true;
  const domain = extractDomainFromEmail(email);
  const hit = db
    .prepare(
      'SELECT 1 FROM email_stop_list WHERE email = ? OR (domain IS NOT NULL AND domain != \'\' AND domain = ?) LIMIT 1',
    )
    .get(email, domain);
  return Boolean(hit);
}

export function getOutreachOverview(
  db: DatabaseSync,
  days = 14,
  runtimeStatus?: {
    senderRunning: boolean;
    imapRunning: boolean;
    telegramPollingRunning: boolean;
    lastImapPollAt: string | null;
  },
) {
  const safeDays = Math.max(7, Math.min(60, Math.round(days) || 14));
  const accounts = listMailAccounts(db);
  const settings = getOutreachSettings(db);

  const activeAccounts = accounts.filter((a) => a.status === 'active').length;
  const pausedOrErrorAccounts = accounts.filter(
    (a) => a.status === 'paused' || a.status === 'cooldown' || a.status === 'auth_error',
  ).length;
  const effectiveDailyCapacity = accounts
    .filter((a) => a.status === 'active')
    .reduce((sum, a) => sum + a.effectiveDailyLimit, 0);
  const sentToday = accounts.reduce((sum, a) => sum + a.sentToday, 0);

  const msgAgg = db
    .prepare(`
      SELECT
        SUM(CASE WHEN status IN ('sent', 'opened', 'replied', 'bounced') THEN 1 ELSE 0 END) AS sent_total,
        SUM(CASE WHEN opened_at IS NOT NULL THEN 1 ELSE 0 END) AS opened_total,
        SUM(CASE WHEN status = 'replied' THEN 1 ELSE 0 END) AS replied_total,
        SUM(CASE WHEN status = 'bounced' THEN 1 ELSE 0 END) AS bounced_total
      FROM email_outreach_messages
    `)
    .get() as {
    sent_total: number | null;
    opened_total: number | null;
    replied_total: number | null;
    bounced_total: number | null;
  };

  const replyAgg = db
    .prepare(`
      SELECT
        SUM(CASE WHEN classification = 'human_reply' THEN 1 ELSE 0 END) AS human_replies,
        SUM(CASE WHEN classification = 'opt_out' THEN 1 ELSE 0 END) AS opt_outs,
        SUM(CASE WHEN classification = 'human_reply' AND is_handled = 0 THEN 1 ELSE 0 END) AS unhandled_replies
      FROM email_outreach_replies
    `)
    .get() as {
    human_replies: number | null;
    opt_outs: number | null;
    unhandled_replies: number | null;
  };

  const stopRow = db.prepare('SELECT COUNT(*) AS cnt FROM email_stop_list').get() as { cnt: number };

  const sentTotal = msgAgg.sent_total ?? 0;
  const openedTotal = msgAgg.opened_total ?? 0;
  const repliedTotal = Math.max(msgAgg.replied_total ?? 0, replyAgg.human_replies ?? 0);
  const bouncedTotal = msgAgg.bounced_total ?? 0;
  const optOutTotal = replyAgg.opt_outs ?? 0;
  const unhandledReplies = replyAgg.unhandled_replies ?? 0;

  // Daily series (strictly real SQL data)
  const dailyMap = new Map<string, { date: string; sent: number; opened: number; replied: number; bounced: number }>();
  const now = new Date();
  for (let i = safeDays - 1; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86_400_000);
    const key = d.toISOString().slice(0, 10);
    dailyMap.set(key, { date: key, sent: 0, opened: 0, replied: 0, bounced: 0 });
  }
  const sinceIso = `${Array.from(dailyMap.keys())[0]}T00:00:00.000Z`;

  const dailySentRows = db
    .prepare(`
      SELECT substr(sent_at, 1, 10) AS day,
             COUNT(*) AS sent,
             SUM(CASE WHEN opened_at IS NOT NULL THEN 1 ELSE 0 END) AS opened,
             SUM(CASE WHEN status = 'bounced' THEN 1 ELSE 0 END) AS bounced
      FROM email_outreach_messages
      WHERE sent_at IS NOT NULL AND sent_at >= ?
      GROUP BY day
    `)
    .all(sinceIso) as Array<{ day: string; sent: number; opened: number; bounced: number }>;

  for (const row of dailySentRows) {
    const bucket = dailyMap.get(row.day);
    if (bucket) {
      bucket.sent = row.sent || 0;
      bucket.opened = row.opened || 0;
      bucket.bounced = row.bounced || 0;
    }
  }

  const dailyReplyRows = db
    .prepare(`
      SELECT substr(received_at, 1, 10) AS day, COUNT(*) AS cnt
      FROM email_outreach_replies
      WHERE classification = 'human_reply' AND received_at >= ?
      GROUP BY day
    `)
    .all(sinceIso) as Array<{ day: string; cnt: number }>;

  for (const row of dailyReplyRows) {
    const bucket = dailyMap.get(row.day);
    if (bucket) {
      bucket.replied = row.cnt || 0;
    }
  }

  const stepBreakdown = db
    .prepare(`
      SELECT
        step_number,
        COUNT(*) AS sent,
        SUM(CASE WHEN opened_at IS NOT NULL THEN 1 ELSE 0 END) AS opened,
        SUM(CASE WHEN status = 'replied' THEN 1 ELSE 0 END) AS replied,
        SUM(CASE WHEN status = 'bounced' THEN 1 ELSE 0 END) AS bounced
      FROM email_outreach_messages
      WHERE status IN ('sent', 'opened', 'replied', 'bounced')
      GROUP BY step_number
      ORDER BY step_number ASC
    `)
    .all() as Array<{ step_number: number; sent: number; opened: number; replied: number; bounced: number }>;

  const campaignRows = db
    .prepare(`
      SELECT
        c.id, c.name, c.status, c.total_enrolled,
        (SELECT COUNT(*) FROM email_outreach_messages m WHERE m.campaign_id = c.id AND m.status IN ('sent','opened','replied','bounced')) AS sent_count,
        (SELECT COUNT(*) FROM email_outreach_messages m WHERE m.campaign_id = c.id AND m.opened_at IS NOT NULL) AS opened_count,
        (SELECT COUNT(*) FROM email_outreach_replies r WHERE r.campaign_id = c.id AND r.classification = 'human_reply') AS replied_count,
        (SELECT COUNT(*) FROM email_outreach_messages m WHERE m.campaign_id = c.id AND m.status = 'bounced') AS bounced_count
      FROM email_campaigns c
      ORDER BY c.id DESC
      LIMIT 20
    `)
    .all();

  return {
    kpis: {
      activeAccounts,
      totalAccounts: accounts.length,
      pausedOrErrorAccounts,
      effectiveDailyCapacity,
      sentToday,
      sentTotal,
      openedTotal,
      openRate: sentTotal > 0 ? Number(((openedTotal / sentTotal) * 100).toFixed(1)) : 0,
      repliedTotal,
      replyRate: sentTotal > 0 ? Number(((repliedTotal / sentTotal) * 100).toFixed(1)) : 0,
      bouncedTotal,
      bounceRate: sentTotal > 0 ? Number(((bouncedTotal / sentTotal) * 100).toFixed(1)) : 0,
      optOutTotal,
      unhandledReplies,
      stopListCount: stopRow.cnt ?? 0,
      trackingActive: settings.trackingActive,
    },
    settings,
    runtime: runtimeStatus ?? {
      senderRunning: false,
      imapRunning: false,
      telegramPollingRunning: false,
      lastImapPollAt: null,
    },
    accounts,
    dailySeries: Array.from(dailyMap.values()),
    stepBreakdown,
    campaigns: campaignRows,
  };
}

export function buildOutreachMessagesCsv(db: DatabaseSync, filters?: { status?: string; accountId?: number; campaignId?: number }): string {
  const conds: string[] = [];
  const params: Array<string | number> = [];
  if (filters?.status && filters.status !== 'all') {
    conds.push('m.status = ?');
    params.push(filters.status);
  }
  if (filters?.accountId) {
    conds.push('m.account_id = ?');
    params.push(filters.accountId);
  }
  if (filters?.campaignId) {
    conds.push('m.campaign_id = ?');
    params.push(filters.campaignId);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const rows = db
    .prepare(`
      SELECT m.id, m.sent_at, m.created_at, m.from_email, m.to_email, b.name AS business_name,
             c.name AS campaign_name, m.step_number, m.subject, m.status, m.open_count, m.opened_at, m.replied_at, m.error_message
      FROM email_outreach_messages m
      LEFT JOIN businesses b ON b.id = m.business_id
      LEFT JOIN email_campaigns c ON c.id = m.campaign_id
      ${where}
      ORDER BY m.id DESC
      LIMIT 5000
    `)
    .all(...params) as Array<Record<string, unknown>>;

  const headers = [
    'ID',
    'Sent At',
    'Created At',
    'From',
    'To',
    'Company',
    'Campaign',
    'Step',
    'Subject',
    'Status',
    'Opens',
    'Opened At',
    'Replied At',
    'Error',
  ];
  const lines = [headers.join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.id,
        r.sent_at ?? '',
        r.created_at ?? '',
        r.from_email ?? '',
        r.to_email ?? '',
        r.business_name ?? '',
        r.campaign_name ?? '',
        r.step_number ?? 1,
        r.subject ?? '',
        r.status ?? '',
        r.open_count ?? 0,
        r.opened_at ?? '',
        r.replied_at ?? '',
        r.error_message ?? '',
      ]
        .map(neutralizeCsvCell)
        .join(','),
    );
  }
  return `\uFEFF${lines.join('\r\n')}`;
}
