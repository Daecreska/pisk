import type { Express } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { sendTelegramAlert } from '../worker.ts';
import {
  addToStopList,
  buildOutreachMessagesCsv,
  getOutreachOverview,
  getOutreachSettings,
  updateOutreachSettings,
} from './analytics.ts';
import {
  getLastImapPollAt,
  isImapListenerRunning,
  pollAllMailboxesNow,
} from './imapListener.ts';
import {
  bulkImportMailAccounts,
  createMailAccount,
  deleteMailAccount,
  listMailAccounts,
  testAllMailAccounts,
  testMailAccount,
  updateMailAccount,
} from './mailAccounts.ts';
import { normalizeEmail, validateEmailsBatch } from './mxValidator.ts';
import {
  isSenderEngineRunning,
  previewCampaignRecipients,
  replyToThread,
  startCampaignById,
} from './senderEngine.ts';
import {
  generateReplyDraft,
  isTelegramPollingRunning,
} from './telegramBot.ts';
import {
  DEFAULT_CAMPAIGN_STEPS,
  loadBusinessTemplateContext,
  polishEmailDraftWithAi,
  renderCampaignStep,
} from './templates.ts';
import {
  isTrackingUrlPubliclyUsable,
  recordOpenTrackingHit,
  shouldNotifyOnOpen,
  TRANSPARENT_1X1_GIF,
} from './tracking.ts';
import {
  DEFAULT_OUTREACH_TIMEZONE,
  type CampaignFilters,
  type CampaignStep,
  type MailAccountStatus,
  type MailProviderPresetId,
  type NotifyTgMode,
  type StopListReason,
} from './types.ts';

const ALLOWED_CRM_STAGES = new Set([
  'New',
  'Analyzed',
  'Ready to Contact',
  'Contacted',
  'Replied',
  'Negotiation',
  'Won',
  'Lost',
  'Archived',
]);

export function registerOutreachRoutes(app: Express, db: DatabaseSync): void {
  // Overview & Settings
  app.get('/api/outreach/overview', (req, res) => {
    try {
      const days = Number(req.query.days) || 14;
      const data = getOutreachOverview(db, days, {
        senderRunning: isSenderEngineRunning(),
        imapRunning: isImapListenerRunning(),
        telegramPollingRunning: isTelegramPollingRunning(),
        lastImapPollAt: getLastImapPollAt(),
      });
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load outreach overview' });
    }
  });

  app.get('/api/outreach/settings', (_req, res) => {
    try {
      res.json(getOutreachSettings(db));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load outreach settings' });
    }
  });

  app.put('/api/outreach/settings', async (req, res) => {
    try {
      const body = req.body as Record<string, unknown>;
      if (typeof body.trackingBaseUrl === 'string' && body.trackingBaseUrl.trim()) {
        const rawTrack = body.trackingBaseUrl.trim();
        let parsedTrack: URL;
        try {
          parsedTrack = new URL(rawTrack);
        } catch {
          res.status(400).json({ error: 'Некорректный формат Tracking Base URL (ожидается https://track.example.com).' });
          return;
        }
        if (parsedTrack.protocol !== 'http:' && parsedTrack.protocol !== 'https:') {
          res.status(400).json({ error: 'Tracking Base URL должен начинаться с https:// (или http://).' });
          return;
        }
        await isTrackingUrlPubliclyUsable(rawTrack);
      }
      const next = updateOutreachSettings(db, {
        globalPaused: typeof body.globalPaused === 'boolean' ? body.globalPaused : undefined,
        imapPollMinutes: typeof body.imapPollMinutes === 'number' ? body.imapPollMinutes : undefined,
        trackingBaseUrl: typeof body.trackingBaseUrl === 'string' ? body.trackingBaseUrl : undefined,
        notifyOnOpen: typeof body.notifyOnOpen === 'boolean' ? body.notifyOnOpen : undefined,
        dailySummaryTime: typeof body.dailySummaryTime === 'string' ? body.dailySummaryTime : undefined,
        defaultTimezone: typeof body.defaultTimezone === 'string' ? body.defaultTimezone : undefined,
        defaultWindowStart: typeof body.defaultWindowStart === 'string' ? body.defaultWindowStart : undefined,
        defaultWindowEnd: typeof body.defaultWindowEnd === 'string' ? body.defaultWindowEnd : undefined,
        defaultSkipWeekends: typeof body.defaultSkipWeekends === 'boolean' ? body.defaultSkipWeekends : undefined,
        defaultSenderName: typeof body.defaultSenderName === 'string' ? body.defaultSenderName : undefined,
        defaultSenderContact: typeof body.defaultSenderContact === 'string' ? body.defaultSenderContact : undefined,
      });
      res.json(next);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save outreach settings' });
    }
  });

  app.post('/api/outreach/global-pause', (req, res) => {
    try {
      const paused = Boolean(req.body?.paused);
      const settings = updateOutreachSettings(db, { globalPaused: paused });
      res.json({ paused: settings.globalPaused, settings });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to toggle global pause' });
    }
  });

  // Mailboxes Pool
  app.get('/api/outreach/accounts', (_req, res) => {
    try {
      res.json({ accounts: listMailAccounts(db) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load mail accounts' });
    }
  });

  app.post('/api/outreach/accounts/bulk', (req, res) => {
    try {
      const rawText = typeof req.body?.rawText === 'string' ? req.body.rawText : '';
      if (!rawText.trim()) {
        res.status(400).json({ error: 'Вставьте хотя бы одну строку email:app_password.' });
        return;
      }
      const report = bulkImportMailAccounts(db, rawText, {
        updateExisting: Boolean(req.body?.updateExisting),
        defaultDailyLimit:
          typeof req.body?.defaultDailyLimit === 'number' ? req.body.defaultDailyLimit : undefined,
        defaultWarmup: req.body?.defaultWarmup !== false,
      });
      res.status(201).json({ report, accounts: listMailAccounts(db) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Bulk import failed' });
    }
  });

  app.post('/api/outreach/accounts/test-all', async (_req, res) => {
    try {
      const results = await testAllMailAccounts(db);
      res.json({ results, accounts: listMailAccounts(db) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Bulk account test failed' });
    }
  });

  app.post('/api/outreach/accounts', (req, res) => {
    try {
      const b = req.body as Record<string, unknown>;
      const created = createMailAccount(db, {
        email: typeof b.email === 'string' ? b.email : '',
        password: typeof b.password === 'string' ? b.password : '',
        label: typeof b.label === 'string' ? b.label : undefined,
        displayName: typeof b.displayName === 'string' ? b.displayName : undefined,
        provider: typeof b.provider === 'string' ? (b.provider as MailProviderPresetId) : undefined,
        smtpHost: typeof b.smtpHost === 'string' ? b.smtpHost : undefined,
        smtpPort: typeof b.smtpPort === 'number' ? b.smtpPort : undefined,
        smtpSecure: typeof b.smtpSecure === 'boolean' ? b.smtpSecure : undefined,
        imapHost: typeof b.imapHost === 'string' ? b.imapHost : undefined,
        imapPort: typeof b.imapPort === 'number' ? b.imapPort : undefined,
        imapSecure: typeof b.imapSecure === 'boolean' ? b.imapSecure : undefined,
        authUser: typeof b.authUser === 'string' ? b.authUser : undefined,
        dailyLimit: typeof b.dailyLimit === 'number' ? b.dailyLimit : undefined,
        warmupEnabled: typeof b.warmupEnabled === 'boolean' ? b.warmupEnabled : undefined,
        minDelaySec: typeof b.minDelaySec === 'number' ? b.minDelaySec : undefined,
        upsertExisting: Boolean(b.upsertExisting),
      });
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create mail account' });
    }
  });

  app.patch('/api/outreach/accounts/:id', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid account ID.' });
        return;
      }
      const b = req.body as Record<string, unknown>;
      const updated = updateMailAccount(db, id, {
        label: typeof b.label === 'string' ? b.label : undefined,
        displayName: typeof b.displayName === 'string' ? b.displayName : undefined,
        password: typeof b.password === 'string' ? b.password : undefined,
        smtpHost: typeof b.smtpHost === 'string' ? b.smtpHost : undefined,
        smtpPort: typeof b.smtpPort === 'number' ? b.smtpPort : undefined,
        smtpSecure: typeof b.smtpSecure === 'boolean' ? b.smtpSecure : undefined,
        imapHost: typeof b.imapHost === 'string' ? b.imapHost : undefined,
        imapPort: typeof b.imapPort === 'number' ? b.imapPort : undefined,
        imapSecure: typeof b.imapSecure === 'boolean' ? b.imapSecure : undefined,
        dailyLimit: typeof b.dailyLimit === 'number' ? b.dailyLimit : undefined,
        warmupEnabled: typeof b.warmupEnabled === 'boolean' ? b.warmupEnabled : undefined,
        minDelaySec: typeof b.minDelaySec === 'number' ? b.minDelaySec : undefined,
        status: typeof b.status === 'string' ? (b.status as MailAccountStatus) : undefined,
        resetWarmup: Boolean(b.resetWarmup),
      });
      res.json({ account: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update mail account' });
    }
  });

  app.delete('/api/outreach/accounts/:id', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid account ID.' });
        return;
      }
      const ok = deleteMailAccount(db, id);
      if (!ok) {
        res.status(404).json({ error: 'Почтовый ящик не найден.' });
        return;
      }
      res.json({ deleted: true, id });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete mail account' });
    }
  });

  app.post('/api/outreach/accounts/:id/test', async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid account ID.' });
        return;
      }
      const result = await testMailAccount(db, id, {
        sendSelfTestEmail: Boolean(req.body?.sendSelfTest),
      });
      res.json({ result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Account test failed' });
    }
  });

  // Campaigns & Templates
  app.get('/api/outreach/campaigns', (_req, res) => {
    try {
      const rows = db
        .prepare(`
          SELECT c.*,
            (SELECT COUNT(*) FROM email_campaign_enrollments e WHERE e.campaign_id = c.id AND e.status IN ('pending','active')) AS active_enrollments,
            (SELECT COUNT(*) FROM email_campaign_enrollments e WHERE e.campaign_id = c.id AND e.status = 'completed') AS completed_enrollments,
            (SELECT COUNT(*) FROM email_campaign_enrollments e WHERE e.campaign_id = c.id AND e.status = 'skipped') AS skipped_enrollments
          FROM email_campaigns c
          ORDER BY c.id DESC
        `)
        .all();
      res.json({ campaigns: rows, defaultSteps: DEFAULT_CAMPAIGN_STEPS });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load campaigns' });
    }
  });

  app.post('/api/outreach/campaigns/preview-recipients', async (req, res) => {
    try {
      const filters = (req.body?.filters ?? {}) as CampaignFilters;
      const maxPerDomainDays = Number(req.body?.maxPerDomainDays) || 7;
      const checkMx = Boolean(req.body?.checkMx);
      const preview = await previewCampaignRecipients(db, filters, { maxPerDomainDays, checkMx });
      res.json({
        totalCandidates: preview.totalCandidates,
        eligibleCount: preview.eligibleCount,
        skippedCount: preview.skippedCount,
        sampleEligible: preview.sampleEligible,
        sampleSkipped: preview.sampleSkipped,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Preview failed' });
    }
  });

  app.post('/api/outreach/campaigns', (req, res) => {
    try {
      const b = req.body as Record<string, unknown>;
      const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim() : '';
      if (!name) {
        res.status(400).json({ error: 'Название кампании обязательно.' });
        return;
      }
      const stepsRaw = Array.isArray(b.steps) && b.steps.length > 0 ? (b.steps as CampaignStep[]) : DEFAULT_CAMPAIGN_STEPS;
      const steps = stepsRaw.slice(0, 3).map((s, idx) => ({
        stepNumber: idx + 1,
        delayDays: idx === 0 ? 0 : Math.max(1, Math.min(60, Math.round(Number(s.delayDays) || 3))),
        subjectTemplate: typeof s.subjectTemplate === 'string' ? s.subjectTemplate : '',
        bodyTemplate: typeof s.bodyTemplate === 'string' ? s.bodyTemplate : '',
        replyInThread: idx === 0 ? false : Boolean(s.replyInThread),
      }));

      const filters = (b.filters && typeof b.filters === 'object' ? b.filters : {}) as CampaignFilters;
      const notifyMode: NotifyTgMode =
        b.notifyTgMode === 'each' || b.notifyTgMode === 'replies_only' || b.notifyTgMode === 'digest'
          ? b.notifyTgMode
          : 'digest';
      const now = new Date().toISOString();

      const info = db
        .prepare(`
          INSERT INTO email_campaigns (
            name, status, filters_json, steps_json, sender_signature,
            schedule_timezone, send_window_start, send_window_end, skip_weekends,
            max_per_domain_days, notify_tg_mode, open_tracking_enabled,
            created_at, updated_at
          ) VALUES (?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          name,
          JSON.stringify(filters),
          JSON.stringify(steps),
          typeof b.senderSignature === 'string' ? b.senderSignature.trim() : '',
          typeof b.scheduleTimezone === 'string' && b.scheduleTimezone.trim()
            ? b.scheduleTimezone.trim()
            : DEFAULT_OUTREACH_TIMEZONE,
          typeof b.sendWindowStart === 'string' && /^\d{2}:\d{2}$/.test(b.sendWindowStart) ? b.sendWindowStart : '09:30',
          typeof b.sendWindowEnd === 'string' && /^\d{2}:\d{2}$/.test(b.sendWindowEnd) ? b.sendWindowEnd : '17:30',
          b.skipWeekends === false ? 0 : 1,
          Math.max(0, Math.min(90, Math.round(Number(b.maxPerDomainDays ?? 7)))),
          notifyMode,
          b.openTrackingEnabled ? 1 : 0,
          now,
          now,
        );

      const created = db.prepare('SELECT * FROM email_campaigns WHERE id = ?').get(Number(info.lastInsertRowid));
      res.status(201).json({ campaign: created });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create campaign' });
    }
  });

  app.post('/api/outreach/campaigns/:id/start', async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid campaign ID.' });
        return;
      }
      const result = await startCampaignById(db, id, { checkMx: req.body?.checkMx !== false });
      const campaign = db.prepare('SELECT * FROM email_campaigns WHERE id = ?').get(id);
      res.json({ ...result, campaign });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to start campaign' });
    }
  });

  app.post('/api/outreach/campaigns/:id/pause', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid campaign ID.' });
        return;
      }
      db.prepare("UPDATE email_campaigns SET status = 'paused', updated_at = ? WHERE id = ?").run(
        new Date().toISOString(),
        id,
      );
      res.json({ campaign: db.prepare('SELECT * FROM email_campaigns WHERE id = ?').get(id) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to pause campaign' });
    }
  });

  app.post('/api/outreach/campaigns/:id/resume', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid campaign ID.' });
        return;
      }
      db.prepare("UPDATE email_campaigns SET status = 'running', updated_at = ? WHERE id = ?").run(
        new Date().toISOString(),
        id,
      );
      res.json({ campaign: db.prepare('SELECT * FROM email_campaigns WHERE id = ?').get(id) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to resume campaign' });
    }
  });

  app.post('/api/outreach/campaigns/:id/cancel', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid campaign ID.' });
        return;
      }
      const now = new Date().toISOString();
      db.prepare("UPDATE email_campaigns SET status = 'cancelled', finished_at = ?, updated_at = ? WHERE id = ?").run(
        now,
        now,
        id,
      );
      db.prepare(
        "UPDATE email_campaign_enrollments SET status = 'cancelled', next_send_at = NULL, updated_at = ? WHERE campaign_id = ? AND status IN ('pending','active','paused_ooo')",
      ).run(now, id);
      res.json({ campaign: db.prepare('SELECT * FROM email_campaigns WHERE id = ?').get(id) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to cancel campaign' });
    }
  });

  app.get('/api/outreach/campaigns/:id/enrollments', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid campaign ID.' });
        return;
      }
      const rows = db
        .prepare(`
          SELECT e.*, b.name AS business_name, b.city, b.category, a.email AS assigned_email
          FROM email_campaign_enrollments e
          LEFT JOIN businesses b ON b.id = e.business_id
          LEFT JOIN mail_accounts a ON a.id = e.assigned_account_id
          WHERE e.campaign_id = ?
          ORDER BY e.id DESC
          LIMIT 300
        `)
        .all(id);
      res.json({ enrollments: rows });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load enrollments' });
    }
  });

  app.post('/api/outreach/templates/preview', (req, res) => {
    try {
      const businessId = Number(req.body?.businessId);
      let biz = Number.isInteger(businessId) && businessId > 0 ? loadBusinessTemplateContext(db, businessId) : null;
      if (!biz) {
        const first = db.prepare('SELECT id FROM businesses ORDER BY COALESCE(lead_score, 0) DESC, id DESC LIMIT 1').get() as
          | { id: number }
          | undefined;
        if (first) biz = loadBusinessTemplateContext(db, first.id);
      }
      if (!biz) {
        biz = {
          id: 0,
          name: 'Пример компании (база пуста)',
          category: 'Стоматология',
          city: 'Минск',
          address: 'ул. Примерная 10',
          website: 'https://example-clinic.by',
          website_status: 'weak',
          rating: 4.7,
          reviews_count: 58,
          is_https: 0,
          has_viewport_meta: 0,
          has_online_booking: 0,
        };
      }
      const step = (req.body?.step ?? DEFAULT_CAMPAIGN_STEPS[0]) as CampaignStep;
      const rendered = renderCampaignStep({
        db,
        step,
        business: biz,
        rootSubject: typeof req.body?.rootSubject === 'string' ? req.body.rootSubject : undefined,
        senderSignature: typeof req.body?.senderSignature === 'string' ? req.body.senderSignature : undefined,
      });
      res.json({ business: { id: biz.id, name: biz.name, city: biz.city, category: biz.category }, ...rendered });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Template preview failed' });
    }
  });

  app.post('/api/outreach/templates/polish-ai', async (req, res) => {
    try {
      const businessId = Number(req.body?.businessId);
      const subject = typeof req.body?.subject === 'string' ? req.body.subject : '';
      const bodyText = typeof req.body?.bodyText === 'string' ? req.body.bodyText : '';
      const result = await polishEmailDraftWithAi(db, { businessId, subject, bodyText });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'AI draft polish failed' });
    }
  });

  app.post('/api/outreach/mx/validate-batch', async (req, res) => {
    try {
      const emails = Array.isArray(req.body?.emails)
        ? (req.body.emails as unknown[]).filter((e): e is string => typeof e === 'string')
        : [];
      const result = await validateEmailsBatch(db, emails, { forceRefresh: Boolean(req.body?.forceRefresh) });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'MX validation failed' });
    }
  });

  // IMAP & Unified Inbox
  app.post('/api/outreach/imap/poll-now', async (_req, res) => {
    try {
      const summary = await pollAllMailboxesNow(db);
      res.json(summary);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'IMAP poll failed' });
    }
  });

  app.get('/api/outreach/replies', (req, res) => {
    try {
      const classification = typeof req.query.classification === 'string' ? req.query.classification : 'all';
      const intent = typeof req.query.intent === 'string' ? req.query.intent : 'all';
      const accountId = Number(req.query.accountId) || 0;
      const handled = typeof req.query.handled === 'string' ? req.query.handled : 'all';
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

      const conds: string[] = [];
      const params: Array<string | number> = [];

      if (classification && classification !== 'all') {
        conds.push('r.classification = ?');
        params.push(classification);
      }
      if (intent && intent !== 'all') {
        conds.push('r.intent = ?');
        params.push(intent);
      }
      if (accountId > 0) {
        conds.push('r.account_id = ?');
        params.push(accountId);
      }
      if (handled === 'unhandled' || handled === '0') {
        conds.push('r.is_handled = 0');
      } else if (handled === 'handled' || handled === '1') {
        conds.push('r.is_handled = 1');
      }
      if (search) {
        const like = `%${search}%`;
        conds.push('(r.from_email LIKE ? OR r.subject LIKE ? OR r.snippet LIKE ? OR b.name LIKE ?)');
        params.push(like, like, like, like);
      }

      const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
      const replies = db
        .prepare(`
          SELECT
            r.*,
            a.email AS account_email,
            b.name AS business_name,
            b.city AS business_city,
            b.lead_score AS business_lead_score,
            b.priority_tier AS business_priority_tier,
            c.stage AS crm_stage
          FROM email_outreach_replies r
          LEFT JOIN mail_accounts a ON a.id = r.account_id
          LEFT JOIN businesses b ON b.id = r.business_id
          LEFT JOIN crm_records c ON c.business_id = r.business_id
          ${where}
          ORDER BY r.received_at DESC, r.id DESC
          LIMIT 250
        `)
        .all(...params);

      res.json({ replies });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load replies' });
    }
  });

  app.patch('/api/outreach/replies/:id', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid reply ID.' });
        return;
      }
      const reply = db
        .prepare('SELECT id, business_id, from_email FROM email_outreach_replies WHERE id = ?')
        .get(id) as { id: number; business_id: number | null; from_email: string } | undefined;
      if (!reply) {
        res.status(404).json({ error: 'Ответ не найден.' });
        return;
      }

      const now = new Date().toISOString();
      if (typeof req.body?.is_handled === 'boolean') {
        db.prepare('UPDATE email_outreach_replies SET is_handled = ? WHERE id = ?').run(
          req.body.is_handled ? 1 : 0,
          id,
        );
      }

      if (typeof req.body?.crm_stage === 'string' && ALLOWED_CRM_STAGES.has(req.body.crm_stage) && reply.business_id) {
        db.prepare(`
          INSERT INTO crm_records (business_id, stage, notes, offer_text, follow_up_date, updated_at)
          VALUES (?, ?, '', '', NULL, ?)
          ON CONFLICT(business_id) DO UPDATE SET stage = excluded.stage, updated_at = excluded.updated_at
        `).run(reply.business_id, req.body.crm_stage, now);
      }

      if (req.body?.add_to_stop_list) {
        addToStopList(db, reply.from_email, 'opt_out', { sourceBusinessId: reply.business_id });
        db.prepare(
          "UPDATE email_campaign_enrollments SET status = 'opt_out', next_send_at = NULL, updated_at = ? WHERE to_email = ? AND status IN ('pending','active','paused_ooo')",
        ).run(now, normalizeEmail(reply.from_email));
        db.prepare('UPDATE email_outreach_replies SET is_handled = 1 WHERE id = ?').run(id);
      }

      res.json({ updated: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update reply' });
    }
  });

  app.post('/api/outreach/replies/:id/send-reply', async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid reply ID.' });
        return;
      }
      const bodyText = typeof req.body?.bodyText === 'string' ? req.body.bodyText : '';
      const subject = typeof req.body?.subject === 'string' ? req.body.subject : undefined;
      const result = await replyToThread(db, id, bodyText, subject);
      res.json({ sent: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to send reply' });
    }
  });

  app.post('/api/outreach/replies/:id/draft-ai', async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid reply ID.' });
        return;
      }
      const result = await generateReplyDraft(db, id);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to generate draft' });
    }
  });

  // Messages log & CSV export
  app.get('/api/outreach/messages/export.csv', (req, res) => {
    try {
      const csv = buildOutreachMessagesCsv(db, {
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        accountId: Number(req.query.accountId) || undefined,
        campaignId: Number(req.query.campaignId) || undefined,
      });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="leadhunter-outreach-log-${new Date().toISOString().slice(0, 10)}.csv"`,
      );
      res.send(csv);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'CSV export failed' });
    }
  });

  app.get('/api/outreach/messages', (req, res) => {
    try {
      const status = typeof req.query.status === 'string' ? req.query.status : 'all';
      const accountId = Number(req.query.accountId) || 0;
      const campaignId = Number(req.query.campaignId) || 0;
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const limit = Math.max(10, Math.min(250, Number(req.query.limit) || 100));
      const offset = Math.max(0, Number(req.query.offset) || 0);

      const conds: string[] = [];
      const params: Array<string | number> = [];
      if (status && status !== 'all') {
        conds.push('m.status = ?');
        params.push(status);
      }
      if (accountId > 0) {
        conds.push('m.account_id = ?');
        params.push(accountId);
      }
      if (campaignId > 0) {
        conds.push('m.campaign_id = ?');
        params.push(campaignId);
      }
      if (search) {
        const like = `%${search}%`;
        conds.push('(m.to_email LIKE ? OR m.from_email LIKE ? OR m.subject LIKE ? OR b.name LIKE ?)');
        params.push(like, like, like, like);
      }

      const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
      const totalRow = db
        .prepare(`SELECT COUNT(*) AS cnt FROM email_outreach_messages m LEFT JOIN businesses b ON b.id = m.business_id ${where}`)
        .get(...params) as { cnt: number };
      const messages = db
        .prepare(`
          SELECT m.id, m.campaign_id, m.enrollment_id, m.business_id, m.account_id,
                 m.from_email, m.to_email, m.to_domain, m.step_number, m.subject,
                 m.status, m.attempt_count, m.error_message, m.sent_at, m.opened_at,
                 m.open_count, m.replied_at, m.created_at,
                 b.name AS business_name, c.name AS campaign_name
          FROM email_outreach_messages m
          LEFT JOIN businesses b ON b.id = m.business_id
          LEFT JOIN email_campaigns c ON c.id = m.campaign_id
          ${where}
          ORDER BY m.id DESC
          LIMIT ? OFFSET ?
        `)
        .all(...params, limit, offset);

      res.json({ total: totalRow.cnt ?? 0, messages });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load messages' });
    }
  });

  // Stop-list
  app.get('/api/outreach/stoplist', (_req, res) => {
    try {
      const items = db.prepare('SELECT * FROM email_stop_list ORDER BY created_at DESC LIMIT 1000').all();
      res.json({ items });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load stop-list' });
    }
  });

  app.post('/api/outreach/stoplist', (req, res) => {
    try {
      const email = typeof req.body?.email === 'string' ? normalizeEmail(req.body.email) : '';
      if (!email || !email.includes('@')) {
        res.status(400).json({ error: 'Укажите корректный email.' });
        return;
      }
      const allowedReasons: StopListReason[] = ['manual', 'opt_out', 'bounce', 'complaint'];
      const reason: StopListReason = allowedReasons.includes(req.body?.reason) ? req.body.reason : 'manual';
      addToStopList(db, email, reason, { blockDomain: Boolean(req.body?.blockDomain) });
      res.status(201).json({ added: true, email });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add to stop-list' });
    }
  });

  app.delete('/api/outreach/stoplist/:email', (req, res) => {
    try {
      let decoded: string;
      try {
        decoded = decodeURIComponent(req.params.email);
      } catch {
        res.status(400).json({ error: 'Некорректный email в URL.' });
        return;
      }
      const email = normalizeEmail(decoded);
      if (!email) {
        res.status(400).json({ error: 'Укажите корректный email.' });
        return;
      }
      db.prepare('DELETE FROM email_stop_list WHERE email = ?').run(email);
      res.json({ deleted: true, email });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to remove from stop-list' });
    }
  });

  // Public 1x1 Open Tracking Pixel
  app.get('/api/outreach/track/open/:tokenFile', (req, res) => {
    try {
      const ua = String(req.headers['user-agent'] || '');
      const hit = recordOpenTrackingHit(db, req.params.tokenFile, ua);
      if (hit.matched && hit.firstOpen && shouldNotifyOnOpen(db)) {
        void sendTelegramAlert(
          db,
          `👀 Открыто письмо (примерно): ${hit.businessName} (${hit.toEmail})\nПримечание: прокси Gmail/Apple Mail могут давать ложные срабатывания.`,
        ).catch(() => undefined);
      }
    } catch {
      // Never error out a tracking pixel response
    }
    res.setHeader('Content-Type', 'image/gif');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.send(TRANSPARENT_1X1_GIF);
  });
}
