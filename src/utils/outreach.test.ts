import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { closeDb, getDb } from '../../server/db';
import { setEncryptedSecret } from '../../server/secrets';
import {
  buildOutreachMessagesCsv,
  isInStopList,
  neutralizeCsvCell,
} from '../../server/outreach/analytics';
import {
  classifyIncomingMessage,
  extractBouncedRecipientFromText,
  matchOutgoingMessage,
  processParsedIncomingEmail,
  stripHtmlToPlainText,
} from '../../server/outreach/imapListener';
import {
  bulkImportMailAccounts,
  createMailAccount,
  decryptAccountPassword,
  getAccountRowById,
  getEffectiveDailyLimit,
  listMailAccounts,
  normalizeAppPassword,
  pickAvailableAccount,
} from '../../server/outreach/mailAccounts';
import {
  isDomainOnCooldown,
  isWithinSendingWindow,
  sendEnrollmentStep,
} from '../../server/outreach/senderEngine';
import {
  handleTelegramCallbackQuery,
  handleTelegramTextCommand,
} from '../../server/outreach/telegramBot';
import {
  TRANSPARENT_1X1_GIF,
  isTrackingUrlSyntaxPublicSync,
  recordOpenTrackingHit,
} from '../../server/outreach/tracking';

function withTempDb(fn: (db: ReturnType<typeof getDb>) => Promise<void> | void) {
  return async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'leadhunter-outreach-test-'));
    const dbPath = path.join(tmpDir, 'test.db');
    const keyPath = path.join(tmpDir, 'master.key');
    const prevDb = process.env.BUILDLY_DB_PATH;
    const prevKey = process.env.BUILDLY_MASTER_KEY_PATH;
    process.env.BUILDLY_DB_PATH = dbPath;
    process.env.BUILDLY_MASTER_KEY_PATH = keyPath;
    closeDb();
    try {
      const db = getDb();
      await fn(db);
    } finally {
      closeDb();
      if (prevDb === undefined) delete process.env.BUILDLY_DB_PATH;
      else process.env.BUILDLY_DB_PATH = prevDb;
      if (prevKey === undefined) delete process.env.BUILDLY_MASTER_KEY_PATH;
      else process.env.BUILDLY_MASTER_KEY_PATH = prevKey;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  };
}

function insertBusiness(
  db: ReturnType<typeof getDb>,
  overrides?: Partial<{
    name: string;
    email: string;
    city: string;
    category: string;
  }>,
): number {
  const now = new Date().toISOString();
  const info = db
    .prepare(`
      INSERT INTO businesses (
        name, category, city, address, phone, website, website_status, email,
        source, source_date, created_at, updated_at
      ) VALUES (?, ?, ?, '', '', '', 'confirmed_absent', ?, 'Manual', ?, ?, ?)
    `)
    .run(
      overrides?.name ?? 'ООО Тест',
      overrides?.category ?? 'Dental',
      overrides?.city ?? 'Минск',
      overrides?.email ?? 'info@uhg.by',
      now,
      now,
      now,
    );
  return Number(info.lastInsertRowid);
}

function insertCampaign(db: ReturnType<typeof getDb>, name = 'Тест кампания'): number {
  const now = new Date().toISOString();
  const info = db
    .prepare(`
      INSERT INTO email_campaigns (
        name, status, filters_json, steps_json, created_at, updated_at
      ) VALUES (?, 'running', '{}', '[]', ?, ?)
    `)
    .run(name, now, now);
  return Number(info.lastInsertRowid);
}

test(
  '1. mail_accounts encrypts app password in SQLite and never exposes plaintext or ciphertext in public projections',
  withTempDb((db) => {
    const plain = 'abcd efgh ijkl mnop';
    const created = createMailAccount(db, {
      email: 'sales1@gmail.com',
      password: plain,
      displayName: 'Алексей',
    });

    const row = getAccountRowById(db, created.account.id);
    assert.ok(row);
    assert.notEqual(row.password_encrypted, plain);
    assert.notEqual(row.password_encrypted, 'abcdefghijklmnop');
    assert.ok(row.password_iv.length > 0);
    assert.ok(row.password_auth_tag.length > 0);
    assert.equal(decryptAccountPassword(row), 'abcdefghijklmnop');

    const listed = listMailAccounts(db);
    assert.equal(listed.length, 1);
    const serialized = JSON.stringify(listed[0]);
    assert.ok(!serialized.includes('abcdefghijklmnop'));
    assert.ok(!serialized.includes(row.password_encrypted));
    assert.ok(!serialized.includes('password_iv'));
    assert.ok(!serialized.includes('password_auth_tag'));
    assert.ok(listed[0].passwordHint.length > 0);
  }),
);

test(
  '2. bulkImportMailAccounts parses email:pass, strips Gmail spaces, auto-detects providers, skips duplicates, and reports errors',
  withTempDb((db) => {
    const raw = [
      '# Comment line to ignore',
      'sender1@gmail.com:abcd efgh ijkl mnop:Иван:25',
      'sender2@yandex.ru;yandexpass123;Мария;15',
      'sender3@mail.ru\tmailrupass456\tПётр',
      'sender1@gmail.com:duplicatepass',
      'badlinewithoutseparator',
      'user@unknowncorp.example:somepass',
      'not-an-email:somepass',
    ].join('\n');

    const res = bulkImportMailAccounts(db, raw);
    assert.equal(res.detected, 7);
    assert.equal(res.added, 3);
    assert.equal(res.skippedDuplicates, 1);
    assert.equal(res.errors.length, 3);

    const accounts = listMailAccounts(db);
    const gmail = accounts.find((a) => a.email === 'sender1@gmail.com');
    const yandex = accounts.find((a) => a.email === 'sender2@yandex.ru');
    const mailru = accounts.find((a) => a.email === 'sender3@mail.ru');

    assert.ok(gmail && yandex && mailru);
    assert.equal(gmail.provider, 'gmail');
    assert.equal(gmail.dailyLimit, 25);
    assert.equal(decryptAccountPassword(getAccountRowById(db, gmail.id)!), 'abcdefghijklmnop');
    assert.equal(yandex.provider, 'yandex');
    assert.equal(mailru.provider, 'mailru');
  }),
);

test(
  '3. warmup getEffectiveDailyLimit stages and pickAvailableAccount round-robin + strict Sticky Sender',
  withTempDb((db) => {
    const nowMs = Date.UTC(2026, 5, 15, 10, 0, 0);
    const isoDaysAgo = (days: number) => new Date(nowMs - days * 86_400_000).toISOString();

    assert.equal(
      getEffectiveDailyLimit({ daily_limit: 30, warmup_enabled: 1, warmup_started_at: isoDaysAgo(0) }, nowMs),
      5,
    );
    assert.equal(
      getEffectiveDailyLimit({ daily_limit: 30, warmup_enabled: 1, warmup_started_at: isoDaysAgo(2) }, nowMs),
      5,
    );
    assert.equal(
      getEffectiveDailyLimit({ daily_limit: 30, warmup_enabled: 1, warmup_started_at: isoDaysAgo(3) }, nowMs),
      10,
    );
    assert.equal(
      getEffectiveDailyLimit({ daily_limit: 30, warmup_enabled: 1, warmup_started_at: isoDaysAgo(5) }, nowMs),
      10,
    );
    assert.equal(
      getEffectiveDailyLimit({ daily_limit: 30, warmup_enabled: 1, warmup_started_at: isoDaysAgo(6) }, nowMs),
      15,
    );
    assert.equal(
      getEffectiveDailyLimit({ daily_limit: 30, warmup_enabled: 1, warmup_started_at: isoDaysAgo(9) }, nowMs),
      15,
    );
    assert.equal(
      getEffectiveDailyLimit({ daily_limit: 30, warmup_enabled: 1, warmup_started_at: isoDaysAgo(10) }, nowMs),
      30,
    );

    const a1 = createMailAccount(db, {
      email: 'box1@gmail.com',
      password: 'pass1password1',
      dailyLimit: 20,
      warmupEnabled: false,
      minDelaySec: 15,
    }).account;
    const a2 = createMailAccount(db, {
      email: 'box2@yandex.ru',
      password: 'pass2password2',
      dailyLimit: 20,
      warmupEnabled: false,
      minDelaySec: 15,
    }).account;

    const bizId = insertBusiness(db, { email: 'lead1@client.by' });
    const campId = insertCampaign(db);
    const todaySent = new Date().toISOString();
    // Mark 2 messages sent today from box1 so box2 has lower utilization
    for (let i = 0; i < 2; i++) {
      db.prepare(`
        INSERT INTO email_outreach_messages (
          campaign_id, business_id, account_id, from_email, to_email, to_domain,
          step_number, subject, body_text, status, sent_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'client.by', 1, 'S', 'B', 'sent', ?, ?, ?)
      `).run(campId, bizId, a1.id, a1.email, `l${i}@client.by`, todaySent, todaySent, todaySent);
    }

    const pickedFirst = pickAvailableAccount(db, { ignoreJitter: true });
    assert.equal(pickedFirst?.id, a2.id);

    // Sticky Sender strictly waits for assigned account instead of switching to another box
    db.prepare("UPDATE mail_accounts SET status = 'paused' WHERE id = ?").run(a1.id);
    const stickyWhilePaused = pickAvailableAccount(db, { preferredAccountId: a1.id, ignoreJitter: true });
    assert.equal(stickyWhilePaused, null);

    db.prepare("UPDATE mail_accounts SET status = 'active' WHERE id = ?").run(a1.id);
    const stickyWhenActive = pickAvailableAccount(db, { preferredAccountId: a1.id, ignoreJitter: true });
    assert.equal(stickyWhenActive?.id, a1.id);
  }),
);

test(
  '4. corporate domain cooldown blocks second lead at uhg.by while allowing public email domains',
  withTempDb((db) => {
    const bizId = insertBusiness(db, { email: 'director@uhg.by' });
    const campId = insertCampaign(db);
    const acc = createMailAccount(db, { email: 'sender@gmail.com', password: 'passpassword1234' }).account;
    const nowIso = new Date().toISOString();

    for (const [email, domain] of [
      ['director@uhg.by', 'uhg.by'],
      ['one@gmail.com', 'gmail.com'],
      ['two@mail.ru', 'mail.ru'],
      ['three@yandex.ru', 'yandex.ru'],
    ]) {
      db.prepare(`
        INSERT INTO email_outreach_messages (
          campaign_id, business_id, account_id, from_email, to_email, to_domain,
          step_number, subject, body_text, status, sent_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 1, 'Hi', 'Body', 'sent', ?, ?, ?)
      `).run(campId, bizId, acc.id, acc.email, email, domain, nowIso, nowIso, nowIso);
    }

    assert.equal(isDomainOnCooldown(db, 'uhg.by', 7), true);
    assert.equal(isDomainOnCooldown(db, 'gmail.com', 7), false);
    assert.equal(isDomainOnCooldown(db, 'mail.ru', 7), false);
    assert.equal(isDomainOnCooldown(db, 'yandex.ru', 7), false);
  }),
);

test(
  '5. classifyIncomingMessage & processParsedIncomingEmail handle bounce, auto_reply, opt_out, and human_reply properly',
  withTempDb(async (db) => {
    const acc = createMailAccount(db, { email: 'out@gmail.com', password: 'abcdefghijklmnop' }).account;
    const accRow = getAccountRowById(db, acc.id)!;
    const campId = insertCampaign(db);

    const makeLeadAndSentMsg = (email: string, smtpMsgId: string) => {
      const bizId = insertBusiness(db, { name: `Co ${email}`, email });
      const now = new Date().toISOString();
      const enrInfo = db
        .prepare(`
          INSERT INTO email_campaign_enrollments (
            campaign_id, business_id, assigned_account_id, to_email, to_domain,
            current_step, next_step_number, next_send_at, root_message_id, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 1, 2, ?, ?, 'active', ?, ?)
        `)
        .run(campId, bizId, acc.id, email, email.split('@')[1], now, smtpMsgId, now, now);
      const enrId = Number(enrInfo.lastInsertRowid);
      db.prepare(`
        INSERT INTO email_outreach_messages (
          campaign_id, enrollment_id, business_id, account_id, from_email, to_email, to_domain,
          step_number, subject, body_text, smtp_message_id, status, sent_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'Вопрос по сайту', 'Текст', ?, 'sent', ?, ?, ?)
      `).run(campId, enrId, bizId, acc.id, acc.email, email, email.split('@')[1], smtpMsgId, now, now, now);
      return { bizId, enrId };
    };

    // a) Bounce (NDR)
    const b1 = makeLeadAndSentMsg('missing@bounced.by', '<msg-bounce@gmail.com>');
    const resBounce = await processParsedIncomingEmail(
      db,
      accRow,
      {
        messageId: '<ndr-1@googlemail.com>',
        fromEmail: 'mailer-daemon@googlemail.com',
        fromName: 'Mail Delivery Subsystem',
        toEmail: acc.email,
        subject: 'Delivery Status Notification (Failure)',
        fullText: '550 5.1.1 Address not found\nFinal-Recipient: rfc822; missing@bounced.by',
        headers: { 'auto-submitted': 'auto-replied' },
        receivedAt: new Date().toISOString(),
      },
      { sendNotifications: false, useAi: false },
    );
    assert.equal(resBounce.classification, 'bounce');
    assert.equal(isInStopList(db, 'missing@bounced.by'), true);
    const crmB1 = db.prepare('SELECT stage FROM crm_records WHERE business_id = ?').get(b1.bizId);
    assert.equal(crmB1, undefined); // Must NOT move to Replied

    // b) Auto-reply / OOO
    const b2 = makeLeadAndSentMsg('vacation@client.by', '<msg-ooo@gmail.com>');
    const resOoo = await processParsedIncomingEmail(
      db,
      accRow,
      {
        messageId: '<ooo-1@client.by>',
        inReplyTo: '<msg-ooo@gmail.com>',
        fromEmail: 'vacation@client.by',
        fromName: 'Директор',
        toEmail: acc.email,
        subject: 'Автоответ: в отпуске до понедельника',
        fullText: 'Буду в офисе на следующей неделе.',
        headers: { 'auto-submitted': 'auto-replied' },
        receivedAt: new Date().toISOString(),
      },
      { sendNotifications: false, useAi: false },
    );
    assert.equal(resOoo.classification, 'auto_reply');
    const enr2 = db.prepare('SELECT status FROM email_campaign_enrollments WHERE id = ?').get(b2.enrId) as {
      status: string;
    };
    assert.equal(enr2.status, 'paused_ooo');
    assert.equal(db.prepare('SELECT stage FROM crm_records WHERE business_id = ?').get(b2.bizId), undefined);

    // c) Opt-out
    const b3 = makeLeadAndSentMsg('stop@client.by', '<msg-stop@gmail.com>');
    const resStop = await processParsedIncomingEmail(
      db,
      accRow,
      {
        messageId: '<stop-1@client.by>',
        inReplyTo: '<msg-stop@gmail.com>',
        fromEmail: 'stop@client.by',
        fromName: 'Игорь',
        toEmail: acc.email,
        subject: 'Re: Вопрос по сайту',
        fullText: 'Стоп, пожалуйста не пишите больше.',
        headers: {},
        receivedAt: new Date().toISOString(),
      },
      { sendNotifications: false, useAi: false },
    );
    assert.equal(resStop.classification, 'opt_out');
    assert.equal(isInStopList(db, 'stop@client.by'), true);
    const crm3 = db.prepare('SELECT stage FROM crm_records WHERE business_id = ?').get(b3.bizId) as { stage: string };
    assert.equal(crm3.stage, 'Archived');
    const enr3 = db.prepare('SELECT status, next_send_at FROM email_campaign_enrollments WHERE id = ?').get(b3.enrId) as {
      status: string;
      next_send_at: string | null;
    };
    assert.equal(enr3.status, 'opt_out');
    assert.equal(enr3.next_send_at, null);

    // d) Real human reply
    const b4 = makeLeadAndSentMsg('owner@warmlead.by', '<msg-human@gmail.com>');
    db.prepare(`
      INSERT INTO email_outreach_messages (
        campaign_id, enrollment_id, business_id, account_id, from_email, to_email, to_domain,
        step_number, subject, body_text, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'owner@warmlead.by', 'warmlead.by', 2, 'Follow up', 'Body', 'queued', ?, ?)
    `).run(campId, b4.enrId, b4.bizId, acc.id, acc.email, new Date().toISOString(), new Date().toISOString());

    const resHuman = await processParsedIncomingEmail(
      db,
      accRow,
      {
        messageId: '<human-1@warmlead.by>',
        inReplyTo: '<msg-human@gmail.com>',
        fromEmail: 'owner@warmlead.by',
        fromName: 'Ольга',
        toEmail: acc.email,
        subject: 'Re: Вопрос по сайту',
        fullText: 'Интересно, пришлите стоимость и примеры.',
        headers: {},
        receivedAt: new Date().toISOString(),
      },
      { sendNotifications: false, useAi: false },
    );
    assert.equal(resHuman.classification, 'human_reply');
    const crm4 = db.prepare('SELECT stage FROM crm_records WHERE business_id = ?').get(b4.bizId) as { stage: string };
    assert.equal(crm4.stage, 'Replied');
    const enr4 = db.prepare('SELECT status, next_send_at FROM email_campaign_enrollments WHERE id = ?').get(b4.enrId) as {
      status: string;
      next_send_at: string | null;
    };
    assert.equal(enr4.status, 'replied');
    assert.equal(enr4.next_send_at, null);
    const queuedLeft = db
      .prepare("SELECT COUNT(*) AS cnt FROM email_outreach_messages WHERE to_email = 'owner@warmlead.by' AND status = 'queued'")
      .get() as { cnt: number };
    assert.equal(queuedLeft.cnt, 0);

    // Quick direct classifyIncomingMessage sanity check for unmatched
    const unmatched = classifyIncomingMessage({
      fromEmail: 'random@newsletter.example',
      subject: 'Weekly digest',
      text: 'Latest news',
      headers: {},
      matchedOriginalMessage: false,
    });
    assert.equal(unmatched.classification, 'unmatched');
  }),
);

test(
  '6. matchOutgoingMessage resolves via In-Reply-To / References, NDR recipient extraction, and from_email fallback',
  withTempDb((db) => {
    const bizId = insertBusiness(db, { email: 'director@firm.by' });
    const campId = insertCampaign(db);
    const acc = createMailAccount(db, { email: 's@gmail.com', password: 'abcdefghijklmnop' }).account;
    const now = new Date().toISOString();

    const msgInfo = db
      .prepare(`
        INSERT INTO email_outreach_messages (
          campaign_id, business_id, account_id, from_email, to_email, to_domain,
          step_number, subject, body_text, smtp_message_id, status, sent_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'director@firm.by', 'firm.by', 1, 'Hi', 'Body', '<lh.abc123@gmail.com>', 'sent', ?, ?, ?)
      `)
      .run(campId, bizId, acc.id, acc.email, now, now, now);
    const msgId = Number(msgInfo.lastInsertRowid);

    const byInReplyTo = matchOutgoingMessage(db, {
      inReplyTo: '<lh.abc123@gmail.com>',
      fromEmail: 'other@firm.by',
    });
    assert.equal(byInReplyTo?.id, msgId);

    const byRefs = matchOutgoingMessage(db, {
      references: '<noise@x.com> <lh.abc123@gmail.com>',
      fromEmail: 'other@firm.by',
    });
    assert.equal(byRefs?.id, msgId);

    const extracted = extractBouncedRecipientFromText('Final-Recipient: rfc822; director@firm.by\nAction: failed');
    assert.equal(extracted, 'director@firm.by');
    const byBounce = matchOutgoingMessage(db, {
      fromEmail: 'mailer-daemon@gmail.com',
      bouncedRecipient: extracted,
    });
    assert.equal(byBounce?.id, msgId);

    const byFallback = matchOutgoingMessage(db, { fromEmail: 'director@firm.by' });
    assert.equal(byFallback?.id, msgId);
  }),
);

test(
  '7. open tracking GIF, 5s scanner grace period, non-downgrading status, single increment, and localhost/private URL guard',
  withTempDb((db) => {
    assert.equal(TRANSPARENT_1X1_GIF.subarray(0, 6).toString('ascii'), 'GIF89a');
    assert.equal(isTrackingUrlSyntaxPublicSync('http://localhost:3000').usable, false);
    assert.equal(isTrackingUrlSyntaxPublicSync('https://127.0.0.1:3000').usable, false);
    assert.equal(isTrackingUrlSyntaxPublicSync('https://192.168.1.5').usable, false);
    assert.equal(isTrackingUrlSyntaxPublicSync('http://track.example.com').usable, false);
    assert.equal(isTrackingUrlSyntaxPublicSync('https://track.example.com').usable, true);

    const bizId = insertBusiness(db, { email: 'open@client.by' });
    const campId = insertCampaign(db);
    const acc = createMailAccount(db, { email: 't@gmail.com', password: 'abcdefghijklmnop' }).account;
    const sentMs = Date.UTC(2026, 5, 15, 12, 0, 0);
    const sentIso = new Date(sentMs).toISOString();
    const token = 'a'.repeat(48);

    const msgInfo = db
      .prepare(`
        INSERT INTO email_outreach_messages (
          campaign_id, business_id, account_id, from_email, to_email, to_domain,
          step_number, subject, body_text, tracking_token, status, sent_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'open@client.by', 'client.by', 1, 'Hi', 'Body', ?, 'sent', ?, ?, ?)
      `)
      .run(campId, bizId, acc.id, acc.email, token, sentIso, sentIso, sentIso);
    const msgId = Number(msgInfo.lastInsertRowid);

    // Scanner hit within 2s must be ignored
    const scannerHit = recordOpenTrackingHit(db, `${token}.gif`, 'Scanner/1.0', sentMs + 2000);
    assert.equal(scannerHit.ignoredReason, 'scanner_grace_period');
    assert.equal(scannerHit.firstOpen, false);

    // First real open after 60s
    const open1 = recordOpenTrackingHit(db, `${token}.gif`, 'Mozilla/5.0', sentMs + 60_000);
    assert.equal(open1.matched, true);
    assert.equal(open1.firstOpen, true);

    // Second open increments open_count on message, NOT opens_total on account
    const open2 = recordOpenTrackingHit(db, `${token}.gif`, 'Mozilla/5.0', sentMs + 120_000);
    assert.equal(open2.firstOpen, false);

    const msgRow = db.prepare('SELECT status, open_count FROM email_outreach_messages WHERE id = ?').get(msgId) as {
      status: string;
      open_count: number;
    };
    assert.equal(msgRow.status, 'opened');
    assert.equal(msgRow.open_count, 2);

    const accRow = getAccountRowById(db, acc.id)!;
    assert.equal(accRow.opens_total, 1);

    // Replied message must NOT be overwritten back to 'opened'
    db.prepare("UPDATE email_outreach_messages SET status = 'replied' WHERE id = ?").run(msgId);
    recordOpenTrackingHit(db, `${token}.gif`, 'Mozilla/5.0', sentMs + 180_000);
    const afterReplied = db.prepare('SELECT status FROM email_outreach_messages WHERE id = ?').get(msgId) as {
      status: string;
    };
    assert.equal(afterReplied.status, 'replied');
  }),
);

test(
  '8. Telegram callbacks & commands reject unauthorized chat_id and update CRM/stop-list for authorized TELEGRAM_CHAT_ID',
  withTempDb(async (db) => {
    setEncryptedSecret(db, 'TELEGRAM_CHAT_ID', '123456789');
    const bizId = insertBusiness(db, { email: 'tg@client.by' });
    const acc = createMailAccount(db, { email: 'tgbox@gmail.com', password: 'abcdefghijklmnop' }).account;
    const now = new Date().toISOString();
    const replyInfo = db
      .prepare(`
        INSERT INTO email_outreach_replies (
          account_id, business_id, message_id_header, from_email, to_email,
          subject, snippet, full_text, classification, intent, received_at, created_at
        ) VALUES (?, ?, '<tg-reply@client.by>', 'tg@client.by', ?, 'Re: Hi', 'Интересно', 'Интересно', 'human_reply', 'interested', ?, ?)
      `)
      .run(acc.id, bizId, acc.email, now, now);
    const replyId = Number(replyInfo.lastInsertRowid);

    // Unauthorized sender must be rejected silently
    const badCb = await handleTelegramCallbackQuery(db, {
      id: 'cb-1',
      data: `crm:won:${replyId}`,
      from: { id: 999999 },
      message: { chat: { id: 999999 } },
    });
    assert.equal(badCb.authorized, false);
    assert.equal(badCb.handled, false);
    assert.equal(await handleTelegramTextCommand(db, { text: '/pause', chat: { id: 999999 } }), null);
    assert.equal(db.prepare('SELECT stage FROM crm_records WHERE business_id = ?').get(bizId), undefined);

    // Authorized callbacks
    const negCb = await handleTelegramCallbackQuery(db, {
      id: 'cb-2',
      data: `crm:neg:${replyId}`,
      from: { id: 123456789 },
      message: { chat: { id: 123456789 } },
    });
    assert.equal(negCb.authorized, true);
    assert.equal(
      (db.prepare('SELECT stage FROM crm_records WHERE business_id = ?').get(bizId) as { stage: string }).stage,
      'Negotiation',
    );

    await handleTelegramCallbackQuery(db, {
      id: 'cb-3',
      data: `crm:won:${replyId}`,
      from: { id: 123456789 },
      message: { chat: { id: 123456789 } },
    });
    assert.equal(
      (db.prepare('SELECT stage FROM crm_records WHERE business_id = ?').get(bizId) as { stage: string }).stage,
      'Won',
    );

    await handleTelegramCallbackQuery(db, {
      id: 'cb-4',
      data: `crm:lost:${replyId}`,
      from: { id: 123456789 },
      message: { chat: { id: 123456789 } },
    });
    assert.equal(
      (db.prepare('SELECT stage FROM crm_records WHERE business_id = ?').get(bizId) as { stage: string }).stage,
      'Lost',
    );

    await handleTelegramCallbackQuery(db, {
      id: 'cb-5',
      data: `crm:stop:${replyId}`,
      from: { id: 123456789 },
      message: { chat: { id: 123456789 } },
    });
    assert.equal(
      (db.prepare('SELECT stage FROM crm_records WHERE business_id = ?').get(bizId) as { stage: string }).stage,
      'Archived',
    );
    assert.equal(isInStopList(db, 'tg@client.by'), true);

    const statusOut = await handleTelegramTextCommand(db, { text: '/status', chat: { id: 123456789 } });
    assert.ok(statusOut && statusOut.includes('LeadHunter Outreach'));
    const pauseOut = await handleTelegramTextCommand(db, { text: '/pause', chat: { id: 123456789 } });
    assert.ok(pauseOut && pauseOut.includes('пауз'));
    const resumeOut = await handleTelegramTextCommand(db, { text: '/resume', chat: { id: 123456789 } });
    assert.ok(resumeOut && resumeOut.includes('снята'));
  }),
);

test('9. isWithinSendingWindow checks Europe/Minsk weekday window and skips weekends', () => {
  const cfg = {
    timeZone: 'Europe/Minsk', // UTC+3
    windowStart: '09:30',
    windowEnd: '17:30',
    skipWeekends: true,
  };
  // Wednesday 2026-06-17 08:00 UTC = 11:00 Minsk (inside window)
  assert.equal(isWithinSendingWindow(cfg, new Date('2026-06-17T08:00:00.000Z')), true);
  // Wednesday 2026-06-17 06:00 UTC = 09:00 Minsk (before 09:30)
  assert.equal(isWithinSendingWindow(cfg, new Date('2026-06-17T06:00:00.000Z')), false);
  // Wednesday 2026-06-17 15:00 UTC = 18:00 Minsk (after 17:30)
  assert.equal(isWithinSendingWindow(cfg, new Date('2026-06-17T15:00:00.000Z')), false);
  // Saturday 2026-06-20 09:00 UTC = 12:00 Minsk (weekend skipped)
  assert.equal(isWithinSendingWindow(cfg, new Date('2026-06-20T09:00:00.000Z')), false);
  // Saturday with skipWeekends=false
  assert.equal(isWithinSendingWindow({ ...cfg, skipWeekends: false }, new Date('2026-06-20T09:00:00.000Z')), true);
});

test(
  '10. neutralizeCsvCell and buildOutreachMessagesCsv emit UTF-8 BOM and neutralize formula injection',
  withTempDb((db) => {
    assert.equal(neutralizeCsvCell('=cmd|\'/C calc\'!A0'), "'=cmd|'/C calc'!A0");
    assert.equal(neutralizeCsvCell('+1234'), "'+1234");
    assert.equal(neutralizeCsvCell('-1234'), "'-1234");
    assert.equal(neutralizeCsvCell('@SUM(A1:A2)'), "'@SUM(A1:A2)");

    const bizId = insertBusiness(db, { name: '=HYPERLINK("http://evil")', email: 'csv@client.by' });
    const campId = insertCampaign(db, '+FormulaCamp');
    const acc = createMailAccount(db, { email: 'csv@gmail.com', password: 'abcdefghijklmnop' }).account;
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO email_outreach_messages (
        campaign_id, business_id, account_id, from_email, to_email, to_domain,
        step_number, subject, body_text, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'csv@client.by', 'client.by', 1, '@danger', 'Body', 'sent', ?, ?)
    `).run(campId, bizId, acc.id, acc.email, now, now);

    const csv = buildOutreachMessagesCsv(db);
    assert.equal(csv.startsWith('\uFEFF'), true);
    assert.ok(csv.includes("\"'=HYPERLINK(\"\"http://evil\"\")\""));
    assert.ok(csv.includes("'+FormulaCamp"));
    assert.ok(csv.includes("'@danger"));
  }),
);

test(
  '11. End-to-end mock SMTP: Step 1 -> DB write -> CRM=Contacted -> Step 2 Sticky Sender with In-Reply-To, anti-dup, stop-list, circuit breakers, and halt on reply/opt-out/bounce',
  withTempDb(async (db) => {
    const acc = createMailAccount(db, {
      email: 'e2e1@gmail.com',
      password: 'abcd efgh ijkl mnop',
      displayName: 'E2E Sender',
      warmupEnabled: false,
      dailyLimit: 20,
    }).account;
    const accRow = getAccountRowById(db, acc.id)!;

    const steps = [
      {
        stepNumber: 1,
        delayDays: 0,
        subjectTemplate: 'Аудит для {{name}}',
        bodyTemplate: 'Здравствуйте, заметили точки роста для {{name}} в {{city}}.',
        replyInThread: false,
      },
      {
        stepNumber: 2,
        delayDays: 3,
        subjectTemplate: 'Напоминание для {{name}}',
        bodyTemplate: 'Успели посмотреть письмо по {{name}}?',
        replyInThread: true,
      },
    ];

    const now = new Date().toISOString();
    const campInfo = db
      .prepare(`
        INSERT INTO email_campaigns (
          name, status, filters_json, steps_json, sender_signature, max_per_domain_days,
          notify_tg_mode, open_tracking_enabled, created_at, updated_at
        ) VALUES ('E2E Campaign', 'running', '{}', ?, 'С уважением, Команда', 7, 'replies_only', 0, ?, ?)
      `)
      .run(JSON.stringify(steps), now, now);
    const campId = Number(campInfo.lastInsertRowid);
    const campaign = db.prepare('SELECT * FROM email_campaigns WHERE id = ?').get(campId) as {
      id: number;
      name: string;
      steps_json: string;
      sender_signature: string;
      max_per_domain_days: number;
      notify_tg_mode: 'each' | 'digest' | 'replies_only';
      open_tracking_enabled: number;
    };

    const bizId = insertBusiness(db, { name: 'Клиника Смайл', email: 'ceo@smile-e2e.by', city: 'Минск' });
    const enrInfo = db
      .prepare(`
        INSERT INTO email_campaign_enrollments (
          campaign_id, business_id, to_email, to_domain, current_step, next_step_number,
          next_send_at, status, created_at, updated_at
        ) VALUES (?, ?, 'ceo@smile-e2e.by', 'smile-e2e.by', 0, 1, ?, 'pending', ?, ?)
      `)
      .run(campId, bizId, now, now, now);
    const enrId = Number(enrInfo.lastInsertRowid);

    const capturedMails: Array<Record<string, unknown>> = [];
    const okTransport = () => ({
      sendMail: async (opts: Record<string, unknown>) => {
        capturedMails.push(opts);
        return { messageId: opts.messageId };
      },
      close: () => undefined,
    });

    // Step 1 send via mock SMTP
    const enr1 = db.prepare('SELECT * FROM email_campaign_enrollments WHERE id = ?').get(enrId) as {
      id: number;
      business_id: number;
      to_email: string;
      to_domain: string;
      assigned_account_id: number | null;
      next_step_number: number;
      root_message_id: string | null;
      root_subject: string | null;
    };
    await sendEnrollmentStep(db, campaign, enr1, accRow, okTransport);

    assert.equal(capturedMails.length, 1);
    assert.equal(capturedMails[0].to, 'ceo@smile-e2e.by');
    assert.equal(capturedMails[0].subject, 'Аудит для Клиника Смайл');
    assert.equal(capturedMails[0].inReplyTo, undefined);

    const crmAfterStep1 = db.prepare('SELECT stage FROM crm_records WHERE business_id = ?').get(bizId) as {
      stage: string;
    };
    assert.equal(crmAfterStep1.stage, 'Contacted');

    const enrAfterStep1 = db.prepare('SELECT * FROM email_campaign_enrollments WHERE id = ?').get(enrId) as {
      assigned_account_id: number;
      current_step: number;
      next_step_number: number;
      root_message_id: string;
      root_subject: string;
      status: string;
    };
    assert.equal(enrAfterStep1.assigned_account_id, acc.id);
    assert.equal(enrAfterStep1.current_step, 1);
    assert.equal(enrAfterStep1.next_step_number, 2);
    assert.equal(enrAfterStep1.status, 'active');
    assert.ok(enrAfterStep1.root_message_id);

    // Step 2 send via same Sticky Sender with In-Reply-To / References
    await sendEnrollmentStep(db, campaign, enrAfterStep1 as unknown as typeof enr1, accRow, okTransport);
    assert.equal(capturedMails.length, 2);
    assert.equal(capturedMails[1].inReplyTo, enrAfterStep1.root_message_id);
    assert.equal(capturedMails[1].references, enrAfterStep1.root_message_id);
    assert.equal(capturedMails[1].subject, `Re: ${enrAfterStep1.root_subject}`);

    const enrAfterStep2 = db.prepare('SELECT status FROM email_campaign_enrollments WHERE id = ?').get(enrId) as {
      status: string;
    };
    assert.equal(enrAfterStep2.status, 'completed');

    // Circuit breakers: 535 auth_error, 421 rate_limit -> cooldown, 550 5.1.1 hard_bounce -> stop-list
    const biz2 = insertBusiness(db, { name: 'BadAuth', email: 'bad1@domain-b.by' });
    const enr2Id = Number(
      db
        .prepare(`
          INSERT INTO email_campaign_enrollments (
            campaign_id, business_id, to_email, to_domain, current_step, next_step_number,
            next_send_at, status, created_at, updated_at
          ) VALUES (?, ?, 'bad1@domain-b.by', 'domain-b.by', 0, 1, ?, 'pending', ?, ?)
        `)
        .run(campId, biz2, now, now, now).lastInsertRowid,
    );
    const enr2 = db.prepare('SELECT * FROM email_campaign_enrollments WHERE id = ?').get(enr2Id) as typeof enr1;

    await sendEnrollmentStep(db, campaign, enr2, accRow, () => ({
      sendMail: async () => {
        const err = Object.assign(new Error('535 5.7.8 Username and Password not accepted'), { responseCode: 535 });
        throw err;
      },
      close: () => undefined,
    }));
    assert.equal(getAccountRowById(db, acc.id)?.status, 'auth_error');

    await sendEnrollmentStep(db, campaign, enr2, accRow, () => ({
      sendMail: async () => {
        const err = Object.assign(new Error('421 4.7.0 Too many messages sent'), { responseCode: 421 });
        throw err;
      },
      close: () => undefined,
    }));
    const afterCooldown = getAccountRowById(db, acc.id)!;
    assert.equal(afterCooldown.status, 'cooldown');
    assert.ok(afterCooldown.cooldown_until);

    await sendEnrollmentStep(db, campaign, enr2, accRow, () => ({
      sendMail: async () => {
        const err = Object.assign(new Error('550 5.1.1 User unknown'), { responseCode: 550 });
        throw err;
      },
      close: () => undefined,
    }));
    assert.equal(isInStopList(db, 'bad1@domain-b.by'), true);
    assert.equal(
      (db.prepare('SELECT status FROM email_campaign_enrollments WHERE id = ?').get(enr2Id) as { status: string }).status,
      'bounced',
    );
  }),
);

test(
  '12. Opt-out handles guillemets/quotes/parens, HTML-only emails strip scripts/tags safely, custom Gmail host strips spaces, and transient SMTP retries cap at 5',
  withTempDb(async (db) => {
    // Google Workspace custom host password space stripping
    assert.equal(
      normalizeAppPassword('custom', 'abcd efgh ijkl mnop', 'smtp.gmail.com'),
      'abcdefghijklmnop',
    );
    assert.equal(
      normalizeAppPassword('custom', 'abcd efgh ijkl mnop', 'smtp.googlemail.com'),
      'abcdefghijklmnop',
    );

    // Opt-out boundary checks with Russian guillemets / quotes / parens
    for (const phrase of ['«стоп»', '"стоп"', '(стоп)', '«не пишите»']) {
      const c = classifyIncomingMessage({
        fromEmail: 'lead@corp.by',
        subject: 'Re: Аудит',
        text: phrase,
        headers: {},
        matchedOriginalMessage: true,
      });
      assert.equal(c.classification, 'opt_out', `Expected opt_out for ${phrase}`);
    }

    // Safe HTML-to-plain-text fallback
    const stripped = stripHtmlToPlainText(
      '<html><head><style>body{color:red}</style></head><body><script>alert(1)</script><p>Здравствуйте,&nbsp;«стоп»</p><div>&amp; тест</div></body></html>',
    );
    assert.ok(!stripped.includes('<script'));
    assert.ok(!stripped.includes('alert(1)'));
    assert.ok(!stripped.includes('color:red'));
    assert.ok(stripped.includes('Здравствуйте, «стоп»'));
    assert.ok(stripped.includes('& тест'));

    // Transient retry cap (5 attempts -> enrollment marked failed)
    const acc = createMailAccount(db, {
      email: 'retry@gmail.com',
      password: 'abcd efgh ijkl mnop',
      warmupEnabled: false,
    }).account;
    const accRow = getAccountRowById(db, acc.id)!;
    const campId = insertCampaign(db, 'RetryCap');
    const campaign = db.prepare('SELECT * FROM email_campaigns WHERE id = ?').get(campId) as {
      id: number;
      name: string;
      steps_json: string;
      sender_signature: string;
      max_per_domain_days: number;
      notify_tg_mode: 'each' | 'digest' | 'replies_only';
      open_tracking_enabled: number;
    };
    const bizId = insertBusiness(db, { name: 'RetryBiz', email: 'retry@client.by' });
    const now = new Date().toISOString();
    const enrId = Number(
      db
        .prepare(`
          INSERT INTO email_campaign_enrollments (
            campaign_id, business_id, to_email, to_domain, current_step, next_step_number,
            next_send_at, status, created_at, updated_at
          ) VALUES (?, ?, 'retry@client.by', 'client.by', 0, 1, ?, 'pending', ?, ?)
        `)
        .run(campId, bizId, now, now, now).lastInsertRowid,
    );
    const enr = db.prepare('SELECT * FROM email_campaign_enrollments WHERE id = ?').get(enrId) as {
      id: number;
      business_id: number;
      to_email: string;
      to_domain: string;
      assigned_account_id: number | null;
      next_step_number: number;
      root_message_id: string | null;
      root_subject: string | null;
    };
    const transientFactory = () => ({
      sendMail: async () => {
        throw new Error('ETIMEDOUT connection timed out');
      },
      close: () => undefined,
    });

    for (let i = 1; i <= 4; i++) {
      await sendEnrollmentStep(db, campaign, enr, accRow, transientFactory);
      const mid = db.prepare('SELECT status, next_send_at FROM email_campaign_enrollments WHERE id = ?').get(enrId) as {
        status: string;
        next_send_at: string | null;
      };
      assert.equal(mid.status, 'pending');
      assert.ok(mid.next_send_at);
    }

    // 5th transient failure must terminate the enrollment as 'failed'
    await sendEnrollmentStep(db, campaign, enr, accRow, transientFactory);
    const finalEnr = db.prepare('SELECT status, next_send_at FROM email_campaign_enrollments WHERE id = ?').get(enrId) as {
      status: string;
      next_send_at: string | null;
    };
    assert.equal(finalEnr.status, 'failed');
    assert.equal(finalEnr.next_send_at, null);
  }),
);
