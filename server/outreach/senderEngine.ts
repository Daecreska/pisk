import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { logActivity } from '../db.ts';
import { getSetting } from '../queries.ts';
import { sendTelegramAlert } from '../worker.ts';
import { addToStopList, getOutreachSettings, isInStopList } from './analytics.ts';
import {
  createSmtpTransport,
  decryptAccountPassword,
  getAccountRowById,
  listMailAccounts,
  pickAvailableAccount,
} from './mailAccounts.ts';
import { extractDomainFromEmail, normalizeEmail, validateEmailSyntaxSync, validateEmailsBatch } from './mxValidator.ts';
import {
  DEFAULT_CAMPAIGN_STEPS,
  loadBusinessTemplateContext,
  renderCampaignStep,
} from './templates.ts';
import { buildTrackedHtmlBody, generateTrackingToken } from './tracking.ts';
import {
  DEFAULT_OUTREACH_TIMEZONE,
  PUBLIC_EMAIL_DOMAINS,
  type CampaignFilters,
  type CampaignStep,
  type MailAccountRow,
  type NotifyTgMode,
} from './types.ts';

const SKIPPED_CRM_STAGES = new Set(['Replied', 'Negotiation', 'Won', 'Lost', 'Archived']);
const MAX_PARALLEL_SMTP = 3;
const MAX_TRANSIENT_RETRIES = 5;
const DIGEST_INTERVAL_MS = 15 * 60 * 1000;

let senderTimer: NodeJS.Timeout | null = null;
let digestTimer: NodeJS.Timeout | null = null;
let tickRunning = false;
const inFlightAccounts = new Set<number>();
const inFlightEnrollments = new Set<number>();
const inFlightDomains = new Set<string>();
let digestSentCount = 0;

export function isSenderEngineRunning(): boolean {
  return Boolean(senderTimer);
}

export function isWithinSendingWindow(
  params: {
    timeZone: string;
    windowStart: string;
    windowEnd: string;
    skipWeekends: boolean;
  },
  now = new Date(),
): boolean {
  let tz = params.timeZone || DEFAULT_OUTREACH_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(now);
  } catch {
    tz = 'UTC';
  }

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);

  const weekday = parts.find((p) => p.type === 'weekday')?.value ?? '';
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');

  if (params.skipWeekends && (weekday === 'Sat' || weekday === 'Sun')) {
    return false;
  }

  const [sH, sM] = params.windowStart.split(':').map(Number);
  const [eH, eM] = params.windowEnd.split(':').map(Number);
  const curMin = hour * 60 + minute;
  const startMin = (Number.isFinite(sH) ? sH : 9) * 60 + (Number.isFinite(sM) ? sM : 30);
  const endMin = (Number.isFinite(eH) ? eH : 17) * 60 + (Number.isFinite(eM) ? eM : 30);

  return curMin >= startMin && curMin <= endMin;
}

export function isDomainOnCooldown(
  db: DatabaseSync,
  domain: string,
  maxPerDomainDays: number,
  nowMs = Date.now(),
): boolean {
  const cleanDomain = domain.trim().toLowerCase();
  if (!cleanDomain || maxPerDomainDays <= 0) return false;
  if (PUBLIC_EMAIL_DOMAINS.has(cleanDomain)) {
    return false;
  }
  const sinceIso = new Date(nowMs - maxPerDomainDays * 86_400_000).toISOString();
  const row = db
    .prepare(`
      SELECT 1 FROM email_outreach_messages
      WHERE to_domain = ?
        AND (
          (status IN ('sent', 'opened', 'replied', 'bounced') AND sent_at >= ?)
          OR (status = 'sending' AND created_at >= ?)
        )
      LIMIT 1
    `)
    .get(cleanDomain, sinceIso, sinceIso);
  return Boolean(row);
}

export function parseCampaignSteps(rawJson: string): CampaignStep[] {
  try {
    const arr = JSON.parse(rawJson) as CampaignStep[];
    if (Array.isArray(arr) && arr.length > 0) return arr;
  } catch {
    // fallback
  }
  return DEFAULT_CAMPAIGN_STEPS;
}

export function queryCampaignCandidates(
  db: DatabaseSync,
  filters: CampaignFilters,
): Array<{
  business_id: number;
  name: string;
  city: string;
  category: string;
  email: string;
  domain: string;
  website_status: string;
  lead_score: number | null;
  crm_stage: string | null;
}> {
  const conds: string[] = [
    "b.email IS NOT NULL AND TRIM(b.email) != ''",
    'b.permanently_closed = 0',
    "b.activity_status != 'closed_confirmed'",
  ];
  const params: Array<string | number> = [];

  if (filters.city && filters.city !== 'All' && filters.city.trim()) {
    conds.push('LOWER(b.city) LIKE ?');
    params.push(`%${filters.city.trim().toLowerCase()}%`);
  }
  if (filters.category && filters.category !== 'All' && filters.category.trim()) {
    conds.push('b.category = ?');
    params.push(filters.category.trim());
  }
  if (filters.websiteStatus && filters.websiteStatus !== 'All') {
    conds.push('b.website_status = ?');
    params.push(filters.websiteStatus);
  }
  if (filters.requireNoWebsiteOrWeak) {
    conds.push("b.website_status IN ('confirmed_absent', 'weak', 'unreachable')");
  }
  if (filters.priorityTier && filters.priorityTier !== 'All') {
    conds.push('b.priority_tier = ?');
    params.push(filters.priorityTier);
  }
  if (typeof filters.minScore === 'number' && Number.isFinite(filters.minScore) && filters.minScore > 0) {
    conds.push('COALESCE(b.lead_score, 0) >= ?');
    params.push(filters.minScore);
  }
  if (Array.isArray(filters.businessIds) && filters.businessIds.length > 0) {
    const ids = filters.businessIds.map(Number).filter((n) => Number.isInteger(n) && n > 0);
    if (ids.length > 0) {
      conds.push(`b.id IN (${ids.map(() => '?').join(',')})`);
      params.push(...ids);
    }
  }

  const rows = db
    .prepare(`
      SELECT b.id AS business_id, b.name, b.city, b.category, b.email, b.website_status, b.lead_score,
             c.stage AS crm_stage
      FROM businesses b
      LEFT JOIN crm_records c ON c.business_id = b.id
      WHERE ${conds.join(' AND ')}
      ORDER BY COALESCE(b.lead_score, 0) DESC, b.id DESC
    `)
    .all(...params) as Array<{
    business_id: number;
    name: string;
    city: string;
    category: string;
    email: string;
    website_status: string;
    lead_score: number | null;
    crm_stage: string | null;
  }>;

  return rows.map((r) => ({
    ...r,
    email: normalizeEmail(r.email),
    domain: extractDomainFromEmail(r.email),
  }));
}

export async function previewCampaignRecipients(
  db: DatabaseSync,
  filters: CampaignFilters,
  options?: { maxPerDomainDays?: number; checkMx?: boolean },
) {
  const candidates = queryCampaignCandidates(db, filters);
  const maxPerDomainDays = options?.maxPerDomainDays ?? 7;

  const mxResults = new Map<string, { valid: boolean; reason?: string }>();
  if (options?.checkMx) {
    const batch = await validateEmailsBatch(
      db,
      candidates.map((c) => c.email),
    );
    for (const r of batch.results) {
      mxResults.set(r.email, { valid: r.valid, reason: r.reason });
    }
  }

  const accepted: Array<typeof candidates[number]> = [];
  const skipped: Array<{ business_id: number; name: string; email: string; reason: string }> = [];
  const seenEmails = new Set<string>();
  const seenCorpDomains = new Set<string>();

  for (const c of candidates) {
    const syntax = validateEmailSyntaxSync(c.email);
    if (!syntax.valid) {
      skipped.push({ business_id: c.business_id, name: c.name, email: c.email, reason: syntax.reason || 'Invalid email' });
      continue;
    }
    if (seenEmails.has(c.email)) {
      skipped.push({ business_id: c.business_id, name: c.name, email: c.email, reason: 'Duplicate email in selection' });
      continue;
    }
    if (isInStopList(db, c.email)) {
      skipped.push({ business_id: c.business_id, name: c.name, email: c.email, reason: 'In stop-list / unsubscribed' });
      continue;
    }
    if (c.crm_stage && SKIPPED_CRM_STAGES.has(c.crm_stage)) {
      skipped.push({ business_id: c.business_id, name: c.name, email: c.email, reason: `CRM stage: ${c.crm_stage}` });
      continue;
    }
    const alreadySent = db
      .prepare(
        "SELECT 1 FROM email_outreach_messages WHERE to_email = ? AND status IN ('sent','opened','replied','bounced') LIMIT 1",
      )
      .get(c.email);
    if (alreadySent) {
      skipped.push({ business_id: c.business_id, name: c.name, email: c.email, reason: 'Already contacted earlier' });
      continue;
    }
    if (isDomainOnCooldown(db, c.domain, maxPerDomainDays)) {
      skipped.push({
        business_id: c.business_id,
        name: c.name,
        email: c.email,
        reason: `Corporate domain cooldown (${maxPerDomainDays}d)`,
      });
      continue;
    }
    if (!PUBLIC_EMAIL_DOMAINS.has(c.domain) && seenCorpDomains.has(c.domain)) {
      skipped.push({
        business_id: c.business_id,
        name: c.name,
        email: c.email,
        reason: 'Another lead from same corporate domain in batch',
      });
      continue;
    }
    if (options?.checkMx) {
      const mx = mxResults.get(c.email);
      if (mx && !mx.valid) {
        skipped.push({
          business_id: c.business_id,
          name: c.name,
          email: c.email,
          reason: mx.reason || 'Domain has no MX records',
        });
        continue;
      }
    }

    seenEmails.add(c.email);
    if (!PUBLIC_EMAIL_DOMAINS.has(c.domain)) seenCorpDomains.add(c.domain);
    accepted.push(c);
  }

  return {
    totalCandidates: candidates.length,
    eligibleCount: accepted.length,
    skippedCount: skipped.length,
    sampleEligible: accepted.slice(0, 25),
    sampleSkipped: skipped.slice(0, 30),
    eligible: accepted,
    skipped,
  };
}

export async function startCampaignById(
  db: DatabaseSync,
  campaignId: number,
  options?: { checkMx?: boolean },
) {
  const campaign = db.prepare('SELECT * FROM email_campaigns WHERE id = ?').get(campaignId) as
    | {
        id: number;
        name: string;
        status: string;
        filters_json: string;
        max_per_domain_days: number;
      }
    | undefined;
  if (!campaign) throw new Error('Кампания не найдена.');

  const filters = JSON.parse(campaign.filters_json || '{}') as CampaignFilters;
  const preview = await previewCampaignRecipients(db, filters, {
    maxPerDomainDays: campaign.max_per_domain_days,
    checkMx: options?.checkMx !== false,
  });

  const now = new Date().toISOString();
  let enrolled = 0;

  db.exec('BEGIN');
  try {
    const stmt = db.prepare(`
      INSERT OR IGNORE INTO email_campaign_enrollments (
        campaign_id, business_id, to_email, to_domain, current_step, next_step_number,
        next_send_at, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 0, 1, ?, 'pending', ?, ?)
    `);
    for (const lead of preview.eligible) {
      const info = stmt.run(campaignId, lead.business_id, lead.email, lead.domain, now, now, now);
      if (Number(info.changes) > 0) enrolled++;
    }

    const skippedStmt = db.prepare(`
      INSERT OR IGNORE INTO email_campaign_enrollments (
        campaign_id, business_id, to_email, to_domain, current_step, next_step_number,
        next_send_at, status, last_error, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 0, 1, NULL, 'skipped', ?, ?, ?)
    `);
    for (const sk of preview.skipped) {
      skippedStmt.run(campaignId, sk.business_id, sk.email, extractDomainFromEmail(sk.email), sk.reason, now, now);
    }

    const totalRow = db
      .prepare("SELECT COUNT(*) AS cnt FROM email_campaign_enrollments WHERE campaign_id = ? AND status != 'skipped'")
      .get(campaignId) as { cnt: number };

    db.prepare(`
      UPDATE email_campaigns
      SET status = 'running', total_enrolled = ?, started_at = COALESCE(started_at, ?), updated_at = ?
      WHERE id = ?
    `).run(totalRow.cnt, now, now, campaignId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  logActivity(db, 'success', 'outreach', `Campaign #${campaignId} (${campaign.name}) started: ${enrolled} enrolled, ${preview.skippedCount} skipped`);
  return { enrolled, skipped: preview.skippedCount };
}

function classifySmtpError(err: unknown): 'auth_error' | 'rate_limit' | 'hard_bounce' | 'transient' | 'other' {
  const msg = err instanceof Error ? err.message : String(err);
  const responseCode = (err as { responseCode?: number })?.responseCode;
  const code = (err as { code?: string })?.code;

  if (code === 'EAUTH' || responseCode === 535 || responseCode === 534 || /535|534|invalid login|username and password/i.test(msg)) {
    return 'auth_error';
  }
  if (
    responseCode === 421 ||
    responseCode === 454 ||
    /550 5\.4\.5|daily user sending limit|too many|rate limit|sending quota|temporarily deferred/i.test(msg)
  ) {
    return 'rate_limit';
  }
  if (/550 5\.1\.1|user unknown|recipient address rejected|no such user|mailbox unavailable|address rejected/i.test(msg)) {
    return 'hard_bounce';
  }
  if (
    code === 'ETIMEDOUT' ||
    code === 'ECONNRESET' ||
    code === 'ECONNREFUSED' ||
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN' ||
    code === 'ESOCKET' ||
    responseCode === 450 ||
    responseCode === 451 ||
    responseCode === 452 ||
    /timeout|timed\s*out|etimedout|econnreset|econnrefused|enotfound|eai_again|temporary|try again/i.test(msg)
  ) {
    return 'transient';
  }
  return 'other';
}

function generateMessageId(fromEmail: string): string {
  const domain = extractDomainFromEmail(fromEmail) || 'leadhunter.local';
  return `<lh.${Date.now()}.${crypto.randomBytes(8).toString('hex')}@${domain}>`;
}

function advanceCrmToContacted(db: DatabaseSync, businessId: number, summary: string): void {
  const now = new Date().toISOString();
  const existing = db.prepare('SELECT id, stage FROM crm_records WHERE business_id = ?').get(businessId) as
    | { id: number; stage: string }
    | undefined;
  let crmId: number;
  if (!existing) {
    const info = db
      .prepare(`
        INSERT INTO crm_records (business_id, stage, notes, offer_text, follow_up_date, updated_at)
        VALUES (?, 'Contacted', '', '', NULL, ?)
      `)
      .run(businessId, now);
    crmId = Number(info.lastInsertRowid);
  } else {
    crmId = existing.id;
    if (['New', 'Analyzed', 'Ready to Contact'].includes(existing.stage)) {
      db.prepare("UPDATE crm_records SET stage = 'Contacted', updated_at = ? WHERE id = ?").run(now, crmId);
    }
  }
  db.prepare(`
    INSERT INTO crm_interactions (crm_id, business_id, channel, direction, summary, outcome, created_at)
    VALUES (?, ?, 'email', 'outbound', ?, 'sent', ?)
  `).run(crmId, businessId, summary, now);
}

export type SmtpTransportLike = {
  sendMail: (mailOptions: Record<string, unknown>) => Promise<unknown>;
  close: () => void;
};

export async function sendEnrollmentStep(
  db: DatabaseSync,
  campaign: {
    id: number;
    name: string;
    steps_json: string;
    sender_signature: string;
    max_per_domain_days: number;
    notify_tg_mode: NotifyTgMode;
    open_tracking_enabled: number;
  },
  enrollment: {
    id: number;
    business_id: number;
    to_email: string;
    to_domain: string;
    assigned_account_id: number | null;
    next_step_number: number;
    root_message_id: string | null;
    root_subject: string | null;
  },
  account: MailAccountRow,
  transportFactory?: (acc: MailAccountRow, password: string) => SmtpTransportLike,
): Promise<void> {
  const nowIso = new Date().toISOString();
  const steps = parseCampaignSteps(campaign.steps_json);
  const step = steps.find((s) => s.stepNumber === enrollment.next_step_number) ?? steps[0];
  const biz = loadBusinessTemplateContext(db, enrollment.business_id);
  if (!biz) {
    db.prepare("UPDATE email_campaign_enrollments SET status = 'skipped', last_error = 'Business missing', updated_at = ? WHERE id = ?").run(
      nowIso,
      enrollment.id,
    );
    return;
  }

  const rendered = renderCampaignStep({
    db,
    step,
    business: biz,
    rootSubject: enrollment.root_subject,
    senderSignature: campaign.sender_signature,
  });

  const outreachSettings = getOutreachSettings(db);
  const useTracking = Boolean(campaign.open_tracking_enabled && outreachSettings.trackingActive && outreachSettings.trackingBaseUrl);
  const trackingToken = generateTrackingToken();
  const htmlBody = useTracking ? buildTrackedHtmlBody(rendered.bodyText, outreachSettings.trackingBaseUrl, trackingToken) : null;
  const messageId = generateMessageId(account.email);
  const inReplyTo = step.replyInThread && enrollment.root_message_id ? enrollment.root_message_id : null;
  const references = inReplyTo;

  // Insert queued/sending message row
  const msgInfo = db
    .prepare(`
      INSERT INTO email_outreach_messages (
        campaign_id, enrollment_id, business_id, account_id, from_email, to_email, to_domain,
        step_number, subject, body_text, body_html, smtp_message_id, in_reply_to, references_header,
        tracking_token, status, attempt_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'sending', 1, ?, ?)
    `)
    .run(
      campaign.id,
      enrollment.id,
      enrollment.business_id,
      account.id,
      account.email,
      enrollment.to_email,
      enrollment.to_domain,
      step.stepNumber,
      rendered.subject,
      rendered.bodyText,
      htmlBody,
      messageId,
      inReplyTo,
      references,
      trackingToken,
      nowIso,
      nowIso,
    );
  const msgRowId = Number(msgInfo.lastInsertRowid);

  let password: string;
  try {
    password = decryptAccountPassword(account);
  } catch {
    db.prepare("UPDATE mail_accounts SET status = 'auth_error', last_error = 'Decrypt failed', updated_at = ? WHERE id = ?").run(
      nowIso,
      account.id,
    );
    db.prepare("UPDATE email_outreach_messages SET status = 'failed', error_message = 'Decrypt failed', updated_at = ? WHERE id = ?").run(
      nowIso,
      msgRowId,
    );
    return;
  }

  const transporter: SmtpTransportLike = transportFactory
    ? transportFactory(account, password)
    : createSmtpTransport(account, password);
  try {
    await transporter.sendMail({
      from: account.display_name ? `"${account.display_name.replace(/"/g, '')}" <${account.email}>` : account.email,
      to: enrollment.to_email,
      subject: rendered.subject,
      text: rendered.bodyText,
      html: htmlBody || undefined,
      messageId,
      inReplyTo: inReplyTo || undefined,
      references: references || undefined,
      headers: {
        'List-Unsubscribe': `<mailto:${account.email}?subject=unsubscribe>`,
      },
    });

    const sentAt = new Date().toISOString();
    db.prepare("UPDATE email_outreach_messages SET status = 'sent', sent_at = ?, error_message = NULL, updated_at = ? WHERE id = ?").run(
      sentAt,
      sentAt,
      msgRowId,
    );
    db.prepare(
      'UPDATE mail_accounts SET sent_total = sent_total + 1, last_sent_at = ?, last_error = NULL, updated_at = ? WHERE id = ?',
    ).run(sentAt, sentAt, account.id);

    const nextStep = steps.find((s) => s.stepNumber === step.stepNumber + 1);
    const rootMsgId = enrollment.root_message_id || messageId;
    const rootSubj = enrollment.root_subject || rendered.subject;

    if (nextStep) {
      const delayMs = Math.max(1, Number(nextStep.delayDays) || 3) * 86_400_000;
      const nextSendAt = new Date(Date.now() + delayMs).toISOString();
      db.prepare(`
        UPDATE email_campaign_enrollments
        SET assigned_account_id = ?, current_step = ?, next_step_number = ?, next_send_at = ?,
            root_message_id = ?, root_subject = ?, status = 'active', last_error = NULL, updated_at = ?
        WHERE id = ?
      `).run(account.id, step.stepNumber, nextStep.stepNumber, nextSendAt, rootMsgId, rootSubj, sentAt, enrollment.id);
    } else {
      db.prepare(`
        UPDATE email_campaign_enrollments
        SET assigned_account_id = ?, current_step = ?, next_send_at = NULL,
            root_message_id = ?, root_subject = ?, status = 'completed', last_error = NULL, updated_at = ?
        WHERE id = ?
      `).run(account.id, step.stepNumber, rootMsgId, rootSubj, sentAt, enrollment.id);
    }

    db.prepare('UPDATE email_campaigns SET sent_count = sent_count + 1, updated_at = ? WHERE id = ?').run(
      sentAt,
      campaign.id,
    );

    advanceCrmToContacted(
      db,
      enrollment.business_id,
      `Шаг ${step.stepNumber}: отправлено с ${account.email} → ${enrollment.to_email} (${rendered.subject})`,
    );

    if (campaign.notify_tg_mode === 'digest') {
      digestSentCount++;
    } else if (campaign.notify_tg_mode === 'each') {
      void sendTelegramAlert(
        db,
        `📤 Отправлено письмо (Шаг ${step.stepNumber})\nЯщик: ${account.email}\nКомпания: ${biz.name}\nКому: ${enrollment.to_email}\nТема: ${rendered.subject}`,
      ).catch(() => undefined);
    }
  } catch (err) {
    const failIso = new Date().toISOString();
    const errText = err instanceof Error ? err.message : 'SMTP send failed';
    const kind = classifySmtpError(err);

    if (kind === 'auth_error') {
      db.prepare("UPDATE mail_accounts SET status = 'auth_error', last_error = ?, updated_at = ? WHERE id = ?").run(
        errText.slice(0, 300),
        failIso,
        account.id,
      );
      db.prepare("UPDATE email_outreach_messages SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?").run(
        errText.slice(0, 300),
        failIso,
        msgRowId,
      );
      void sendTelegramAlert(
        db,
        `⚠️ Ошибка авторизации SMTP у ящика ${account.email}. Ящик остановлен, остальные продолжают работу.\n${errText.slice(0, 200)}`,
      ).catch(() => undefined);
    } else if (kind === 'rate_limit') {
      const cooldownUntil = new Date(Date.now() + 12 * 3_600_000).toISOString();
      db.prepare(
        "UPDATE mail_accounts SET status = 'cooldown', cooldown_until = ?, last_error = ?, updated_at = ? WHERE id = ?",
      ).run(cooldownUntil, errText.slice(0, 300), failIso, account.id);
      db.prepare("UPDATE email_outreach_messages SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?").run(
        errText.slice(0, 300),
        failIso,
        msgRowId,
      );
      void sendTelegramAlert(
        db,
        `⏳ Ящик ${account.email} получил лимит SMTP и переведён в cooldown на 12 ч. Остальные продолжают работу.`,
      ).catch(() => undefined);
    } else if (kind === 'hard_bounce') {
      addToStopList(db, enrollment.to_email, 'bounce', { sourceBusinessId: enrollment.business_id });
      db.prepare("UPDATE email_outreach_messages SET status = 'bounced', error_message = ?, updated_at = ? WHERE id = ?").run(
        errText.slice(0, 300),
        failIso,
        msgRowId,
      );
      db.prepare("UPDATE email_campaign_enrollments SET status = 'bounced', next_send_at = NULL, last_error = ?, updated_at = ? WHERE id = ?").run(
        errText.slice(0, 300),
        failIso,
        enrollment.id,
      );
      db.prepare('UPDATE mail_accounts SET bounces_total = bounces_total + 1, updated_at = ? WHERE id = ?').run(
        failIso,
        account.id,
      );
      db.prepare('UPDATE email_campaigns SET bounced_count = bounced_count + 1, updated_at = ? WHERE id = ?').run(
        failIso,
        campaign.id,
      );
    } else if (kind === 'transient') {
      db.prepare("UPDATE email_outreach_messages SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?").run(
        errText.slice(0, 300),
        failIso,
        msgRowId,
      );
      const attemptRow = db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM email_outreach_messages WHERE enrollment_id = ? AND step_number = ? AND status = 'failed'",
        )
        .get(enrollment.id, step.stepNumber) as { cnt: number } | undefined;
      const failedAttempts = attemptRow?.cnt ?? 1;
      if (failedAttempts >= MAX_TRANSIENT_RETRIES) {
        db.prepare(
          "UPDATE email_campaign_enrollments SET status = 'failed', next_send_at = NULL, last_error = ?, updated_at = ? WHERE id = ?",
        ).run(`Max transient retries (${MAX_TRANSIENT_RETRIES}): ${errText.slice(0, 220)}`, failIso, enrollment.id);
        db.prepare('UPDATE email_campaigns SET failed_count = failed_count + 1, updated_at = ? WHERE id = ?').run(
          failIso,
          campaign.id,
        );
      } else {
        const retryAt = new Date(Date.now() + 30 * 60_000).toISOString();
        db.prepare('UPDATE email_campaign_enrollments SET next_send_at = ?, last_error = ?, updated_at = ? WHERE id = ?').run(
          retryAt,
          errText.slice(0, 300),
          failIso,
          enrollment.id,
        );
      }
    } else {
      db.prepare("UPDATE email_outreach_messages SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?").run(
        errText.slice(0, 300),
        failIso,
        msgRowId,
      );
      db.prepare("UPDATE email_campaign_enrollments SET status = 'failed', next_send_at = NULL, last_error = ?, updated_at = ? WHERE id = ?").run(
        errText.slice(0, 300),
        failIso,
        enrollment.id,
      );
      db.prepare('UPDATE email_campaigns SET failed_count = failed_count + 1, updated_at = ? WHERE id = ?').run(
        failIso,
        campaign.id,
      );
    }
    logActivity(db, 'error', 'outreach', `SMTP error (${kind}) ${account.email} -> ${enrollment.to_email}: ${errText}`);
  } finally {
    transporter.close();
  }
}

async function runSenderTick(db: DatabaseSync): Promise<void> {
  if (tickRunning) return;
  if (getSetting(db, 'outreach_global_paused', '0') === '1') return;
  tickRunning = true;
  try {
    const runningCampaigns = db
      .prepare("SELECT * FROM email_campaigns WHERE status = 'running' ORDER BY id ASC")
      .all() as Array<{
      id: number;
      name: string;
      steps_json: string;
      sender_signature: string;
      schedule_timezone: string;
      send_window_start: string;
      send_window_end: string;
      skip_weekends: number;
      max_per_domain_days: number;
      notify_tg_mode: NotifyTgMode;
      open_tracking_enabled: number;
    }>;

    const now = new Date();
    const nowIso = now.toISOString();
    const tasks: Array<Promise<void>> = [];

    for (const campaign of runningCampaigns) {
      if (
        !isWithinSendingWindow(
          {
            timeZone: campaign.schedule_timezone,
            windowStart: campaign.send_window_start,
            windowEnd: campaign.send_window_end,
            skipWeekends: campaign.skip_weekends === 1,
          },
          now,
        )
      ) {
        continue;
      }

      const activeRemaining = db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM email_campaign_enrollments WHERE campaign_id = ? AND status IN ('pending','active')",
        )
        .get(campaign.id) as { cnt: number };
      if ((activeRemaining?.cnt ?? 0) === 0) {
        db.prepare("UPDATE email_campaigns SET status = 'completed', finished_at = ?, updated_at = ? WHERE id = ?").run(
          nowIso,
          nowIso,
          campaign.id,
        );
        continue;
      }

      const dueRows = db
        .prepare(`
          SELECT e.*, b.permanently_closed, b.activity_status, c.stage AS crm_stage
          FROM email_campaign_enrollments e
          JOIN businesses b ON b.id = e.business_id
          LEFT JOIN crm_records c ON c.business_id = e.business_id
          WHERE e.campaign_id = ?
            AND e.status IN ('pending', 'active')
            AND e.next_send_at IS NOT NULL
            AND e.next_send_at <= ?
          ORDER BY e.next_step_number DESC, e.id ASC
          LIMIT 25
        `)
        .all(campaign.id, nowIso) as Array<{
        id: number;
        business_id: number;
        to_email: string;
        to_domain: string;
        assigned_account_id: number | null;
        next_step_number: number;
        root_message_id: string | null;
        root_subject: string | null;
        permanently_closed: number;
        activity_status: string;
        crm_stage: string | null;
      }>;

      for (const e of dueRows) {
        if (tasks.length >= MAX_PARALLEL_SMTP) break;
        if (inFlightEnrollments.has(e.id)) continue;

        // Real-time safety guards
        if (isInStopList(db, e.to_email)) {
          db.prepare("UPDATE email_campaign_enrollments SET status = 'opt_out', next_send_at = NULL, updated_at = ? WHERE id = ?").run(
            nowIso,
            e.id,
          );
          continue;
        }
        if (e.permanently_closed === 1 || e.activity_status === 'closed_confirmed') {
          db.prepare("UPDATE email_campaign_enrollments SET status = 'skipped', next_send_at = NULL, last_error = 'Company closed', updated_at = ? WHERE id = ?").run(
            nowIso,
            e.id,
          );
          continue;
        }
        if (e.crm_stage && SKIPPED_CRM_STAGES.has(e.crm_stage)) {
          db.prepare("UPDATE email_campaign_enrollments SET status = 'cancelled', next_send_at = NULL, last_error = ?, updated_at = ? WHERE id = ?").run(
            `CRM stage: ${e.crm_stage}`,
            nowIso,
            e.id,
          );
          continue;
        }
        const cleanDomain = e.to_domain.trim().toLowerCase();
        const isCorpDomain = Boolean(cleanDomain && !PUBLIC_EMAIL_DOMAINS.has(cleanDomain));
        if (e.next_step_number === 1) {
          const dup = db
            .prepare(
              "SELECT 1 FROM email_outreach_messages WHERE to_email = ? AND status IN ('sending','sent','opened','replied','bounced') LIMIT 1",
            )
            .get(e.to_email);
          if (dup) {
            db.prepare("UPDATE email_campaign_enrollments SET status = 'skipped', next_send_at = NULL, last_error = 'Duplicate recipient', updated_at = ? WHERE id = ?").run(
              nowIso,
              e.id,
            );
            continue;
          }
          if (isCorpDomain && inFlightDomains.has(cleanDomain)) {
            continue;
          }
          if (isDomainOnCooldown(db, e.to_domain, campaign.max_per_domain_days)) {
            db.prepare("UPDATE email_campaign_enrollments SET status = 'skipped', next_send_at = NULL, last_error = 'Corporate domain cooldown', updated_at = ? WHERE id = ?").run(
              nowIso,
              e.id,
            );
            continue;
          }
        }

        const preferredId = e.next_step_number > 1 ? e.assigned_account_id : null;
        const account = pickAvailableAccount(db, {
          preferredAccountId: preferredId,
          excludeIds: inFlightAccounts,
          timeZone: campaign.schedule_timezone,
        });
        if (!account) continue;

        inFlightAccounts.add(account.id);
        inFlightEnrollments.add(e.id);
        if (e.next_step_number === 1 && isCorpDomain) {
          inFlightDomains.add(cleanDomain);
        }
        tasks.push(
          sendEnrollmentStep(db, campaign, e, account).finally(() => {
            inFlightAccounts.delete(account.id);
            inFlightEnrollments.delete(e.id);
            if (e.next_step_number === 1 && isCorpDomain) {
              inFlightDomains.delete(cleanDomain);
            }
          }),
        );
      }
    }

    if (tasks.length > 0) {
      await Promise.allSettled(tasks);
    }
  } finally {
    tickRunning = false;
  }
}

export async function replyToThread(
  db: DatabaseSync,
  replyId: number,
  bodyText: string,
  subjectOverride?: string,
): Promise<{ messageId: string; fromEmail: string; toEmail: string }> {
  const cleanText = bodyText.trim();
  if (!cleanText) throw new Error('Текст ответа не может быть пустым.');

  const reply = db
    .prepare('SELECT * FROM email_outreach_replies WHERE id = ?')
    .get(replyId) as
    | {
        id: number;
        account_id: number;
        business_id: number | null;
        campaign_id: number | null;
        enrollment_id: number | null;
        from_email: string;
        subject: string;
        message_id_header: string | null;
        references_header: string | null;
      }
    | undefined;
  if (!reply) throw new Error('Ответ не найден.');

  const account = getAccountRowById(db, reply.account_id);
  if (!account) throw new Error('Исходный почтовый ящик не найден или был удалён.');

  const password = decryptAccountPassword(account);
  const subject = subjectOverride?.trim() || (reply.subject.startsWith('Re:') ? reply.subject : `Re: ${reply.subject}`);
  const outMsgId = generateMessageId(account.email);
  const refs = [reply.references_header, reply.message_id_header].filter(Boolean).join(' ').trim() || undefined;

  const transporter = createSmtpTransport(account, password);
  try {
    await transporter.sendMail({
      from: account.display_name ? `"${account.display_name.replace(/"/g, '')}" <${account.email}>` : account.email,
      to: reply.from_email,
      subject,
      text: cleanText,
      messageId: outMsgId,
      inReplyTo: reply.message_id_header || undefined,
      references: refs,
    });
  } finally {
    transporter.close();
  }

  const now = new Date().toISOString();
  if (reply.business_id) {
    db.prepare(`
      INSERT INTO email_outreach_messages (
        campaign_id, enrollment_id, business_id, account_id, from_email, to_email, to_domain,
        step_number, subject, body_text, smtp_message_id, in_reply_to, references_header,
        status, attempt_count, sent_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 99, ?, ?, ?, ?, ?, 'sent', 1, ?, ?, ?)
    `).run(
      reply.campaign_id,
      reply.enrollment_id,
      reply.business_id,
      account.id,
      account.email,
      reply.from_email.toLowerCase(),
      extractDomainFromEmail(reply.from_email),
      subject,
      cleanText,
      outMsgId,
      reply.message_id_header,
      refs ?? null,
      now,
      now,
      now,
    );

    const crm = db.prepare('SELECT id FROM crm_records WHERE business_id = ?').get(reply.business_id) as
      | { id: number }
      | undefined;
    db.prepare(`
      INSERT INTO crm_interactions (crm_id, business_id, channel, direction, summary, outcome, created_at)
      VALUES (?, ?, 'email', 'outbound', ?, 'reply_sent', ?)
    `).run(crm?.id ?? null, reply.business_id, `Ответ из Inbox (${account.email}): ${cleanText.slice(0, 180)}`, now);
  }

  db.prepare('UPDATE email_outreach_replies SET is_handled = 1 WHERE id = ?').run(replyId);
  db.prepare('UPDATE mail_accounts SET sent_total = sent_total + 1, last_sent_at = ?, updated_at = ? WHERE id = ?').run(
    now,
    now,
    account.id,
  );
  return { messageId: outMsgId, fromEmail: account.email, toEmail: reply.from_email };
}

async function flushDigestIfNeeded(db: DatabaseSync): Promise<void> {
  if (digestSentCount <= 0) return;
  const count = digestSentCount;
  digestSentCount = 0;
  try {
    const accounts = listMailAccounts(db);
    const active = accounts.filter((a) => a.status === 'active').length;
    const sentToday = accounts.reduce((s, a) => s + a.sentToday, 0);
    const cap = accounts.filter((a) => a.status === 'active').reduce((s, a) => s + a.effectiveDailyLimit, 0);
    await sendTelegramAlert(
      db,
      `📊 Отправлено за 15 мин: ${count} писем (ящики: ${active}/${accounts.length} активны). Всего сегодня: ${sentToday}/${cap}`,
    );
  } catch {
    // non-fatal if Telegram not configured
  }
}

export function recoverStuckSendingMessages(db: DatabaseSync): number {
  const now = new Date().toISOString();
  const info = db
    .prepare(
      "UPDATE email_outreach_messages SET status = 'failed', error_message = 'Interrupted by server restart', updated_at = ? WHERE status = 'sending'",
    )
    .run(now);
  const changed = Number(info.changes);
  if (changed > 0) {
    logActivity(db, 'warn', 'outreach', `Recovered ${changed} interrupted 'sending' outreach messages on startup`);
  }
  return changed;
}

export function startSenderEngine(db: DatabaseSync): void {
  if (senderTimer) return;
  try {
    recoverStuckSendingMessages(db);
  } catch (err) {
    console.warn('[Outreach Sender] Startup recovery warning:', err instanceof Error ? err.message : err);
  }
  senderTimer = setInterval(() => {
    void runSenderTick(db).catch((err) => {
      console.warn('[Outreach Sender] Tick error:', err instanceof Error ? err.message : err);
    });
  }, 15_000);
  senderTimer.unref?.();
  digestTimer = setInterval(() => {
    void flushDigestIfNeeded(db).catch((err) => {
      console.warn('[Outreach Sender] Digest error:', err instanceof Error ? err.message : err);
    });
  }, DIGEST_INTERVAL_MS);
  digestTimer.unref?.();
}

export function stopSenderEngine(): void {
  if (senderTimer) {
    clearInterval(senderTimer);
    senderTimer = null;
  }
  if (digestTimer) {
    clearInterval(digestTimer);
    digestTimer = null;
  }
}
