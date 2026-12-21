import type { DatabaseSync } from 'node:sqlite';
import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';
import { logActivity } from '../db.ts';
import { getSetting } from '../queries.ts';
import { decryptValue, encryptValue } from '../secrets.ts';
import { extractDomainFromEmail, normalizeEmail, validateEmailSyntaxSync } from './mxValidator.ts';
import {
  DEFAULT_OUTREACH_TIMEZONE,
  MAIL_PROVIDER_PRESETS,
  type BulkImportAccountResult,
  type MailAccountPublic,
  type MailAccountRow,
  type MailAccountStatus,
  type MailAccountTestResult,
  type MailProviderPresetId,
} from './types.ts';

const ALLOWED_STATUSES: MailAccountStatus[] = ['active', 'paused', 'cooldown', 'auth_error', 'disabled'];

export function detectProviderPreset(email: string): MailProviderPresetId {
  const domain = extractDomainFromEmail(email);
  if (domain === 'gmail.com' || domain === 'googlemail.com') return 'gmail';
  if (domain.startsWith('yandex.') || domain === 'ya.ru') return 'yandex';
  if (domain === 'mail.ru' || domain === 'bk.ru' || domain === 'inbox.ru' || domain === 'list.ru' || domain === 'internet.ru') {
    return 'mailru';
  }
  return 'custom';
}

export function normalizeAppPassword(
  provider: MailProviderPresetId,
  rawPassword: string,
  smtpHost?: string,
): string {
  const trimmed = rawPassword.trim();
  const hostLower = (smtpHost || '').toLowerCase();
  const isGoogle =
    provider === 'gmail' || hostLower.includes('gmail.com') || hostLower.includes('googlemail.com');
  const normalized = isGoogle ? trimmed.replace(/\s+/g, '') : trimmed;
  if (!normalized) {
    throw new Error('Пароль приложения не может быть пустым.');
  }
  if (/[^\x21-\x7E]/.test(normalized)) {
    throw new Error('Пароль приложения должен содержать только печатные ASCII-символы без кириллицы и пробелов.');
  }
  return normalized;
}

export function getWarmupDay(warmupStartedAt: string, nowMs = Date.now()): number {
  const startedMs = Date.parse(warmupStartedAt);
  if (!Number.isFinite(startedMs)) return 0;
  return Math.max(0, Math.floor((nowMs - startedMs) / 86_400_000));
}

export function getEffectiveDailyLimit(
  account: Pick<MailAccountRow, 'daily_limit' | 'warmup_enabled' | 'warmup_started_at'>,
  nowMs = Date.now(),
): number {
  const cap = Math.max(1, Math.min(100, Number(account.daily_limit) || 20));
  if (!account.warmup_enabled) return cap;
  const day = getWarmupDay(account.warmup_started_at, nowMs);
  if (day <= 2) return Math.min(cap, 5);
  if (day <= 5) return Math.min(cap, 10);
  if (day <= 9) return Math.min(cap, 15);
  return cap;
}

export function getStartOfDayUtcIso(timeZone: string, now = new Date()): string {
  let tz = timeZone || DEFAULT_OUTREACH_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(now);
  } catch {
    tz = 'UTC';
  }

  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = fmt.formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? '0');
  const localAsUtcMs = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  const offsetMs = localAsUtcMs - now.getTime();
  const localMidnightAsUtc = Date.UTC(get('year'), get('month') - 1, get('day'), 0, 0, 0);
  return new Date(localMidnightAsUtc - offsetMs).toISOString();
}

export function getAccountSentToday(db: DatabaseSync, accountId: number, timeZone?: string): number {
  const tz = timeZone || getSetting(db, 'outreach_default_timezone', DEFAULT_OUTREACH_TIMEZONE);
  const dayStartIso = getStartOfDayUtcIso(tz);
  const row = db
    .prepare(`
      SELECT COUNT(*) AS cnt
      FROM email_outreach_messages
      WHERE account_id = ?
        AND status IN ('sent', 'opened', 'replied', 'bounced')
        AND sent_at >= ?
    `)
    .get(accountId, dayStartIso) as { cnt: number } | undefined;
  return row?.cnt ?? 0;
}

export function getAccountRowById(db: DatabaseSync, id: number): MailAccountRow | null {
  const row = db.prepare('SELECT * FROM mail_accounts WHERE id = ?').get(id) as MailAccountRow | undefined;
  return row ?? null;
}

export function decryptAccountPassword(account: MailAccountRow): string {
  return decryptValue({
    encryptedValue: account.password_encrypted,
    iv: account.password_iv,
    authTag: account.password_auth_tag,
  });
}

export function toPublicMailAccount(
  db: DatabaseSync,
  row: MailAccountRow,
  timeZone?: string,
): MailAccountPublic {
  const sentToday = getAccountSentToday(db, row.id, timeZone);
  const effectiveDailyLimit = getEffectiveDailyLimit(row);
  const warmupDay = getWarmupDay(row.warmup_started_at) + 1;
  const sentTotal = row.sent_total || 0;
  return {
    id: row.id,
    label: row.label,
    email: row.email,
    displayName: row.display_name,
    provider: row.provider,
    smtpHost: row.smtp_host,
    smtpPort: row.smtp_port,
    smtpSecure: row.smtp_secure === 1,
    imapHost: row.imap_host,
    imapPort: row.imap_port,
    imapSecure: row.imap_secure === 1,
    authUser: row.auth_user,
    passwordHint: row.password_hint,
    dailyLimit: row.daily_limit,
    effectiveDailyLimit,
    warmupEnabled: row.warmup_enabled === 1,
    warmupStartedAt: row.warmup_started_at,
    warmupDay,
    minDelaySec: row.min_delay_sec,
    status: row.status,
    cooldownUntil: row.cooldown_until,
    lastError: row.last_error,
    lastSentAt: row.last_sent_at,
    lastSmtpCheckAt: row.last_smtp_check_at,
    lastImapCheckAt: row.last_imap_check_at,
    sentToday,
    sentTotal,
    repliesTotal: row.replies_total || 0,
    bouncesTotal: row.bounces_total || 0,
    opensTotal: row.opens_total || 0,
    replyRate: sentTotal > 0 ? Number((((row.replies_total || 0) / sentTotal) * 100).toFixed(1)) : 0,
    bounceRate: sentTotal > 0 ? Number((((row.bounces_total || 0) / sentTotal) * 100).toFixed(1)) : 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listMailAccounts(db: DatabaseSync): MailAccountPublic[] {
  const tz = getSetting(db, 'outreach_default_timezone', DEFAULT_OUTREACH_TIMEZONE);
  const rows = db.prepare('SELECT * FROM mail_accounts ORDER BY id ASC').all() as unknown as MailAccountRow[];
  return rows.map((r) => toPublicMailAccount(db, r, tz));
}

export interface UpsertMailAccountInput {
  email: string;
  password: string;
  label?: string;
  displayName?: string;
  provider?: MailProviderPresetId;
  smtpHost?: string;
  smtpPort?: number;
  smtpSecure?: boolean;
  imapHost?: string;
  imapPort?: number;
  imapSecure?: boolean;
  authUser?: string;
  dailyLimit?: number;
  warmupEnabled?: boolean;
  minDelaySec?: number;
  upsertExisting?: boolean;
}

export function createMailAccount(
  db: DatabaseSync,
  input: UpsertMailAccountInput,
): { account: MailAccountPublic; mode: 'created' | 'updated' } {
  const email = normalizeEmail(input.email);
  const syntax = validateEmailSyntaxSync(email);
  if (!syntax.valid) {
    throw new Error(`Некорректный email (${email}): ${syntax.reason || 'invalid'}`);
  }

  const provider: MailProviderPresetId =
    input.provider && ['gmail', 'yandex', 'mailru', 'custom'].includes(input.provider)
      ? input.provider
      : detectProviderPreset(email);
  const preset = MAIL_PROVIDER_PRESETS[provider];

  const smtpHost = (input.smtpHost?.trim() || preset.smtpHost).trim();
  const imapHost = (input.imapHost?.trim() || preset.imapHost).trim();
  if (!smtpHost || !imapHost) {
    throw new Error('Для custom провайдера необходимо указать SMTP Host и IMAP Host.');
  }

  const smtpPort = Math.max(1, Math.min(65535, Math.round(Number(input.smtpPort) || preset.smtpPort)));
  const imapPort = Math.max(1, Math.min(65535, Math.round(Number(input.imapPort) || preset.imapPort)));
  const smtpSecure = input.smtpSecure !== undefined ? (input.smtpSecure ? 1 : 0) : smtpPort === 465 ? 1 : 0;
  const imapSecure = input.imapSecure !== undefined ? (input.imapSecure ? 1 : 0) : imapPort === 993 ? 1 : 0;

  const cleanPass = normalizeAppPassword(provider, input.password, smtpHost);
  const enc = encryptValue(cleanPass);

  const authUser = input.authUser?.trim() || email;
  const dailyLimit = Math.max(1, Math.min(100, Math.round(Number(input.dailyLimit) || 20)));
  const warmupEnabled = input.warmupEnabled === false ? 0 : 1;
  const minDelaySec = Math.max(15, Math.min(3600, Math.round(Number(input.minDelaySec) || 90)));
  const label = (input.label ?? '').trim();
  const displayName = (input.displayName ?? '').trim();
  const now = new Date().toISOString();

  const existing = db.prepare('SELECT id FROM mail_accounts WHERE email = ?').get(email) as { id: number } | undefined;
  if (existing && !input.upsertExisting) {
    throw new Error(`Ящик ${email} уже добавлен.`);
  }

  if (existing) {
    db.prepare(`
      UPDATE mail_accounts
      SET label = ?, display_name = ?, provider = ?, smtp_host = ?, smtp_port = ?, smtp_secure = ?,
          imap_host = ?, imap_port = ?, imap_secure = ?, auth_user = ?,
          password_encrypted = ?, password_iv = ?, password_auth_tag = ?, password_hint = ?,
          daily_limit = ?, warmup_enabled = ?, min_delay_sec = ?,
          status = 'active', last_error = NULL, cooldown_until = NULL, updated_at = ?
      WHERE id = ?
    `).run(
      label,
      displayName,
      provider,
      smtpHost,
      smtpPort,
      smtpSecure,
      imapHost,
      imapPort,
      imapSecure,
      authUser,
      enc.encryptedValue,
      enc.iv,
      enc.authTag,
      enc.hint,
      dailyLimit,
      warmupEnabled,
      minDelaySec,
      now,
      existing.id,
    );
    const updatedRow = getAccountRowById(db, existing.id)!;
    logActivity(db, 'info', 'outreach', `Updated mail account ${email}`);
    return { account: toPublicMailAccount(db, updatedRow), mode: 'updated' };
  }

  const info = db
    .prepare(`
      INSERT INTO mail_accounts (
        label, email, display_name, provider, smtp_host, smtp_port, smtp_secure,
        imap_host, imap_port, imap_secure, auth_user,
        password_encrypted, password_iv, password_auth_tag, password_hint,
        daily_limit, warmup_enabled, warmup_started_at, min_delay_sec,
        status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
    `)
    .run(
      label || email.split('@')[0],
      email,
      displayName,
      provider,
      smtpHost,
      smtpPort,
      smtpSecure,
      imapHost,
      imapPort,
      imapSecure,
      authUser,
      enc.encryptedValue,
      enc.iv,
      enc.authTag,
      enc.hint,
      dailyLimit,
      warmupEnabled,
      now,
      minDelaySec,
      now,
      now,
    );
  const createdRow = getAccountRowById(db, Number(info.lastInsertRowid))!;
  logActivity(db, 'success', 'outreach', `Added mail account ${email} (${provider})`);
  return { account: toPublicMailAccount(db, createdRow), mode: 'created' };
}

export function updateMailAccount(
  db: DatabaseSync,
  id: number,
  patch: {
    label?: string;
    displayName?: string;
    password?: string;
    smtpHost?: string;
    smtpPort?: number;
    smtpSecure?: boolean;
    imapHost?: string;
    imapPort?: number;
    imapSecure?: boolean;
    dailyLimit?: number;
    warmupEnabled?: boolean;
    minDelaySec?: number;
    status?: MailAccountStatus;
    resetWarmup?: boolean;
  },
): MailAccountPublic {
  const existing = getAccountRowById(db, id);
  if (!existing) {
    throw new Error('Почтовый ящик не найден.');
  }

  const now = new Date().toISOString();
  const label = patch.label !== undefined ? patch.label.trim() : existing.label;
  const displayName = patch.displayName !== undefined ? patch.displayName.trim() : existing.display_name;
  const smtpHost = patch.smtpHost !== undefined && patch.smtpHost.trim() ? patch.smtpHost.trim() : existing.smtp_host;
  const smtpPort = patch.smtpPort !== undefined ? Math.max(1, Math.min(65535, Math.round(patch.smtpPort))) : existing.smtp_port;
  const smtpSecure = patch.smtpSecure !== undefined ? (patch.smtpSecure ? 1 : 0) : existing.smtp_secure;
  const imapHost = patch.imapHost !== undefined && patch.imapHost.trim() ? patch.imapHost.trim() : existing.imap_host;
  const imapPort = patch.imapPort !== undefined ? Math.max(1, Math.min(65535, Math.round(patch.imapPort))) : existing.imap_port;
  const imapSecure = patch.imapSecure !== undefined ? (patch.imapSecure ? 1 : 0) : existing.imap_secure;
  const dailyLimit =
    patch.dailyLimit !== undefined ? Math.max(1, Math.min(100, Math.round(patch.dailyLimit))) : existing.daily_limit;
  const warmupEnabled = patch.warmupEnabled !== undefined ? (patch.warmupEnabled ? 1 : 0) : existing.warmup_enabled;
  const warmupStartedAt = patch.resetWarmup ? now : existing.warmup_started_at;
  const minDelaySec =
    patch.minDelaySec !== undefined ? Math.max(15, Math.min(3600, Math.round(patch.minDelaySec))) : existing.min_delay_sec;
  const status: MailAccountStatus =
    patch.status && ALLOWED_STATUSES.includes(patch.status) ? patch.status : existing.status;

  let encVal = existing.password_encrypted;
  let encIv = existing.password_iv;
  let encTag = existing.password_auth_tag;
  let encHint = existing.password_hint;

  if (patch.password && patch.password.trim()) {
    const cleanPass = normalizeAppPassword(existing.provider, patch.password, smtpHost);
    const enc = encryptValue(cleanPass);
    encVal = enc.encryptedValue;
    encIv = enc.iv;
    encTag = enc.authTag;
    encHint = enc.hint;
  }

  const clearCooldown = status === 'active' ? null : existing.cooldown_until;
  const clearError = status === 'active' ? null : existing.last_error;

  db.prepare(`
    UPDATE mail_accounts
    SET label = ?, display_name = ?, smtp_host = ?, smtp_port = ?, smtp_secure = ?,
        imap_host = ?, imap_port = ?, imap_secure = ?,
        password_encrypted = ?, password_iv = ?, password_auth_tag = ?, password_hint = ?,
        daily_limit = ?, warmup_enabled = ?, warmup_started_at = ?, min_delay_sec = ?,
        status = ?, cooldown_until = ?, last_error = ?, updated_at = ?
    WHERE id = ?
  `).run(
    label,
    displayName,
    smtpHost,
    smtpPort,
    smtpSecure,
    imapHost,
    imapPort,
    imapSecure,
    encVal,
    encIv,
    encTag,
    encHint,
    dailyLimit,
    warmupEnabled,
    warmupStartedAt,
    minDelaySec,
    status,
    clearCooldown,
    clearError,
    now,
    id,
  );

  return toPublicMailAccount(db, getAccountRowById(db, id)!);
}

export function deleteMailAccount(db: DatabaseSync, id: number): boolean {
  const info = db.prepare('DELETE FROM mail_accounts WHERE id = ?').run(id);
  return Number(info.changes) > 0;
}

export function bulkImportMailAccounts(
  db: DatabaseSync,
  rawText: string,
  options?: { updateExisting?: boolean; defaultDailyLimit?: number; defaultWarmup?: boolean },
): BulkImportAccountResult {
  const lines = rawText.split(/\r?\n/);
  const result: BulkImportAccountResult = {
    detected: 0,
    added: 0,
    updated: 0,
    skippedDuplicates: 0,
    errors: [],
  };

  const maxLines = 50;
  const seenEmails = new Set<string>();

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    result.detected++;
    if (result.detected > maxLines) {
      result.errors.push({ line: i + 1, reason: `Превышен лимит массового импорта (${maxLines} строк за раз).` });
      break;
    }

    let parts: string[];
    if (trimmed.includes('\t')) {
      parts = trimmed.split('\t');
    } else if (trimmed.includes(';')) {
      parts = trimmed.split(';');
    } else {
      parts = trimmed.split(':');
    }

    const email = normalizeEmail(parts[0] ?? '');
    const password = (parts[1] ?? '').trim();
    const displayName = (parts[2] ?? '').trim();
    const rawLimit = (parts[3] ?? '').trim();
    const dailyLimit = rawLimit ? Number(rawLimit) : options?.defaultDailyLimit ?? 20;

    if (!email || !password) {
      result.errors.push({ line: i + 1, reason: 'Ожидается формат email:app_password[:display_name[:daily_limit]]' });
      continue;
    }

    if (seenEmails.has(email)) {
      result.skippedDuplicates++;
      continue;
    }
    seenEmails.add(email);

    const provider = detectProviderPreset(email);
    if (provider === 'custom') {
      result.errors.push({
        line: i + 1,
        reason: `Неизвестный домен (${extractDomainFromEmail(email)}). Добавьте custom SMTP/IMAP ящик вручную.`,
      });
      continue;
    }

    const existing = db.prepare('SELECT id FROM mail_accounts WHERE email = ?').get(email);
    if (existing && !options?.updateExisting) {
      result.skippedDuplicates++;
      continue;
    }

    try {
      const saved = createMailAccount(db, {
        email,
        password,
        displayName,
        provider,
        dailyLimit: Number.isFinite(dailyLimit) && dailyLimit >= 1 ? dailyLimit : 20,
        warmupEnabled: options?.defaultWarmup !== false,
        upsertExisting: Boolean(options?.updateExisting),
      });
      if (saved.mode === 'created') result.added++;
      else result.updated++;
    } catch (err) {
      result.errors.push({
        line: i + 1,
        reason: err instanceof Error ? err.message : 'Ошибка добавления ящика',
      });
    }
  }

  return result;
}

export function pickAvailableAccount(
  db: DatabaseSync,
  options?: {
    preferredAccountId?: number | null;
    excludeIds?: Set<number>;
    nowMs?: number;
    timeZone?: string;
    ignoreJitter?: boolean;
  },
): MailAccountRow | null {
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const tz = options?.timeZone || getSetting(db, 'outreach_default_timezone', DEFAULT_OUTREACH_TIMEZONE);

  // Release expired cooldowns automatically
  db.prepare(`
    UPDATE mail_accounts
    SET status = 'active', cooldown_until = NULL, updated_at = ?
    WHERE status = 'cooldown' AND cooldown_until IS NOT NULL AND cooldown_until <= ?
  `).run(nowIso, nowIso);

  const canSendNow = (acc: MailAccountRow): { ok: boolean; sentToday: number; effectiveLimit: number } => {
    if (options?.excludeIds?.has(acc.id)) return { ok: false, sentToday: 0, effectiveLimit: 0 };
    if (acc.status !== 'active') return { ok: false, sentToday: 0, effectiveLimit: 0 };
    const effectiveLimit = getEffectiveDailyLimit(acc, nowMs);
    const sentToday = getAccountSentToday(db, acc.id, tz);
    if (sentToday >= effectiveLimit) return { ok: false, sentToday, effectiveLimit };
    if (acc.last_sent_at) {
      const lastMs = Date.parse(acc.last_sent_at);
      if (Number.isFinite(lastMs)) {
        const minMs = Math.max(15, Number(acc.min_delay_sec) || 90) * 1000;
        const requiredWait = options?.ignoreJitter ? minMs : minMs * (0.85 + Math.random() * 0.3);
        if (nowMs - lastMs < requiredWait) {
          return { ok: false, sentToday, effectiveLimit };
        }
      }
    }
    return { ok: true, sentToday, effectiveLimit };
  };

  // Sticky Sender: strictly enforce the assigned account for follow-up steps 2-3
  if (options?.preferredAccountId !== undefined && options?.preferredAccountId !== null) {
    const preferred = getAccountRowById(db, options.preferredAccountId);
    if (!preferred) return null;
    return canSendNow(preferred).ok ? preferred : null;
  }

  // Step 1: pick active mailbox with lowest utilization ratio (sentToday / effectiveLimit), then oldest last_sent_at
  const allActive = db
    .prepare("SELECT * FROM mail_accounts WHERE status = 'active' ORDER BY id ASC")
    .all() as unknown as MailAccountRow[];

  const candidates: Array<{ account: MailAccountRow; ratio: number; lastSentMs: number }> = [];
  for (const acc of allActive) {
    const check = canSendNow(acc);
    if (!check.ok) continue;
    candidates.push({
      account: acc,
      ratio: check.effectiveLimit > 0 ? check.sentToday / check.effectiveLimit : 1,
      lastSentMs: acc.last_sent_at ? Date.parse(acc.last_sent_at) || 0 : 0,
    });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    if (Math.abs(a.ratio - b.ratio) > 0.0001) return a.ratio - b.ratio;
    return a.lastSentMs - b.lastSentMs;
  });
  return candidates[0].account;
}

export function createSmtpTransport(account: MailAccountRow, password: string) {
  return nodemailer.createTransport({
    host: account.smtp_host,
    port: account.smtp_port,
    secure: account.smtp_secure === 1,
    auth: {
      user: account.auth_user,
      pass: password,
    },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
  });
}

export function createImapClient(account: MailAccountRow, password: string) {
  return new ImapFlow({
    host: account.imap_host,
    port: account.imap_port,
    secure: account.imap_secure === 1,
    auth: {
      user: account.auth_user,
      pass: password,
    },
    logger: false,
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
  });
}

export async function testMailAccount(
  db: DatabaseSync,
  accountId: number,
  options?: { sendSelfTestEmail?: boolean },
): Promise<MailAccountTestResult> {
  const account = getAccountRowById(db, accountId);
  if (!account) {
    throw new Error('Почтовый ящик не найден.');
  }

  const checkedAt = new Date().toISOString();
  let password: string;
  try {
    password = decryptAccountPassword(account);
  } catch {
    const errText = 'Не удалось расшифровать пароль (изменился мастер-ключ). Введите пароль заново.';
    db.prepare(
      "UPDATE mail_accounts SET status = 'auth_error', last_error = ?, updated_at = ? WHERE id = ?",
    ).run(errText, checkedAt, account.id);
    return {
      accountId: account.id,
      email: account.email,
      smtpOk: false,
      smtpError: errText,
      imapOk: false,
      imapError: errText,
      selfTestSent: false,
      selfTestError: null,
      checkedAt,
      status: 'auth_error',
    };
  }

  let smtpOk = false;
  let smtpError: string | null = null;
  let selfTestSent = false;
  let selfTestError: string | null = null;
  const transporter = createSmtpTransport(account, password);
  try {
    await transporter.verify();
    smtpOk = true;
    if (options?.sendSelfTestEmail) {
      try {
        await transporter.sendMail({
          from: account.display_name ? `"${account.display_name.replace(/"/g, '')}" <${account.email}>` : account.email,
          to: account.email,
          subject: `LeadHunter SMTP test (${checkedAt.slice(0, 16).replace('T', ' ')})`,
          text: `Тестовое письмо из LeadHunter успешно отправлено с ящика ${account.email}.\nSMTP: ${account.smtp_host}:${account.smtp_port}\nIMAP: ${account.imap_host}:${account.imap_port}`,
        });
        selfTestSent = true;
      } catch (err) {
        selfTestError = err instanceof Error ? err.message : 'Self-test send failed';
      }
    }
  } catch (err) {
    smtpError = err instanceof Error ? err.message : 'SMTP verification failed';
  } finally {
    transporter.close();
  }

  let imapOk = false;
  let imapError: string | null = null;
  const imapClient = createImapClient(account, password);
  try {
    await imapClient.connect();
    await imapClient.noop();
    imapOk = true;
  } catch (err) {
    imapError = err instanceof Error ? err.message : 'IMAP connection failed';
  } finally {
    try {
      if (imapClient.usable) await imapClient.logout();
      else imapClient.close();
    } catch {
      // ignore close error
    }
  }

  const combinedErr = [smtpError ? `SMTP: ${smtpError}` : null, imapError ? `IMAP: ${imapError}` : null]
    .filter(Boolean)
    .join(' | ');
  const isAuthErr = /535|534|auth|invalid login|username and password|credentials/i.test(combinedErr);

  let nextStatus: MailAccountStatus = account.status;
  if (smtpOk && imapOk) {
    if (account.status === 'auth_error') nextStatus = 'active';
  } else if (isAuthErr) {
    nextStatus = 'auth_error';
  }

  db.prepare(`
    UPDATE mail_accounts
    SET last_smtp_check_at = ?, last_imap_check_at = ?, status = ?, last_error = ?, updated_at = ?
    WHERE id = ?
  `).run(checkedAt, checkedAt, nextStatus, combinedErr || null, checkedAt, account.id);

  logActivity(
    db,
    smtpOk && imapOk ? 'success' : 'error',
    'outreach',
    `Mailbox check ${account.email}: SMTP=${smtpOk ? 'OK' : 'ERR'} IMAP=${imapOk ? 'OK' : 'ERR'}`,
  );

  return {
    accountId: account.id,
    email: account.email,
    smtpOk,
    smtpError,
    imapOk,
    imapError,
    selfTestSent,
    selfTestError,
    checkedAt,
    status: nextStatus,
  };
}

export async function testAllMailAccounts(db: DatabaseSync): Promise<MailAccountTestResult[]> {
  const rows = db
    .prepare("SELECT id FROM mail_accounts WHERE status != 'disabled' ORDER BY id ASC")
    .all() as Array<{ id: number }>;
  const results: MailAccountTestResult[] = [];
  for (const r of rows) {
    results.push(await testMailAccount(db, r.id));
  }
  return results;
}
