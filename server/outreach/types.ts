export type MailProviderPresetId = 'gmail' | 'yandex' | 'mailru' | 'custom';

export type MailAccountStatus = 'active' | 'paused' | 'cooldown' | 'auth_error' | 'disabled';

export type CampaignStatus = 'draft' | 'running' | 'paused' | 'completed' | 'cancelled';

export type NotifyTgMode = 'each' | 'digest' | 'replies_only';

export type EnrollmentStatus =
  | 'pending'
  | 'active'
  | 'replied'
  | 'paused_ooo'
  | 'bounced'
  | 'opt_out'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'skipped';

export type OutreachMessageStatus =
  | 'queued'
  | 'sending'
  | 'sent'
  | 'opened'
  | 'replied'
  | 'bounced'
  | 'failed'
  | 'cancelled';

export type ReplyClassification = 'human_reply' | 'bounce' | 'auto_reply' | 'opt_out' | 'unmatched';

export type ReplyIntent =
  | 'interested'
  | 'question'
  | 'referral'
  | 'not_interested'
  | 'opt_out'
  | 'ooo'
  | 'bounce'
  | 'unknown';

export type StopListReason = 'manual' | 'opt_out' | 'bounce' | 'complaint';

export interface ProviderPresetConfig {
  id: MailProviderPresetId;
  label: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
}

export const MAIL_PROVIDER_PRESETS: Record<MailProviderPresetId, ProviderPresetConfig> = {
  gmail: {
    id: 'gmail',
    label: 'Gmail / Google Workspace',
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    smtpSecure: true,
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    imapSecure: true,
  },
  yandex: {
    id: 'yandex',
    label: 'Yandex Mail',
    smtpHost: 'smtp.yandex.ru',
    smtpPort: 465,
    smtpSecure: true,
    imapHost: 'imap.yandex.ru',
    imapPort: 993,
    imapSecure: true,
  },
  mailru: {
    id: 'mailru',
    label: 'Mail.ru',
    smtpHost: 'smtp.mail.ru',
    smtpPort: 465,
    smtpSecure: true,
    imapHost: 'imap.mail.ru',
    imapPort: 993,
    imapSecure: true,
  },
  custom: {
    id: 'custom',
    label: 'Custom SMTP / IMAP',
    smtpHost: '',
    smtpPort: 465,
    smtpSecure: true,
    imapHost: '',
    imapPort: 993,
    imapSecure: true,
  },
};

export const PUBLIC_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yandex.ru',
  'yandex.by',
  'yandex.kz',
  'yandex.ua',
  'yandex.com',
  'ya.ru',
  'mail.ru',
  'inbox.ru',
  'bk.ru',
  'list.ru',
  'internet.ru',
  'icloud.com',
  'me.com',
  'mac.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'yahoo.com',
  'rambler.ru',
  'tut.by',
  'proton.me',
  'protonmail.com',
]);

export interface MailAccountRow {
  id: number;
  label: string;
  email: string;
  display_name: string;
  provider: MailProviderPresetId;
  smtp_host: string;
  smtp_port: number;
  smtp_secure: number;
  imap_host: string;
  imap_port: number;
  imap_secure: number;
  auth_user: string;
  password_encrypted: string;
  password_iv: string;
  password_auth_tag: string;
  password_hint: string;
  daily_limit: number;
  warmup_enabled: number;
  warmup_started_at: string;
  min_delay_sec: number;
  status: MailAccountStatus;
  cooldown_until: string | null;
  last_error: string | null;
  last_sent_at: string | null;
  last_smtp_check_at: string | null;
  last_imap_check_at: string | null;
  last_imap_uid: number;
  imap_uid_validity: string | null;
  sent_total: number;
  replies_total: number;
  bounces_total: number;
  opens_total: number;
  created_at: string;
  updated_at: string;
}

export interface MailAccountPublic {
  id: number;
  label: string;
  email: string;
  displayName: string;
  provider: MailProviderPresetId;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  authUser: string;
  passwordHint: string;
  dailyLimit: number;
  effectiveDailyLimit: number;
  warmupEnabled: boolean;
  warmupStartedAt: string;
  warmupDay: number;
  minDelaySec: number;
  status: MailAccountStatus;
  cooldownUntil: string | null;
  lastError: string | null;
  lastSentAt: string | null;
  lastSmtpCheckAt: string | null;
  lastImapCheckAt: string | null;
  sentToday: number;
  sentTotal: number;
  repliesTotal: number;
  bouncesTotal: number;
  opensTotal: number;
  replyRate: number;
  bounceRate: number;
  createdAt: string;
  updatedAt: string;
}

export interface CampaignStep {
  stepNumber: number;
  delayDays: number;
  subjectTemplate: string;
  bodyTemplate: string;
  replyInThread: boolean;
}

export interface CampaignFilters {
  city?: string;
  category?: string;
  websiteStatus?: string;
  priorityTier?: string;
  minScore?: number | null;
  requireNoWebsiteOrWeak?: boolean;
  businessIds?: number[];
}

export interface OutreachSettings {
  globalPaused: boolean;
  imapPollMinutes: number;
  trackingBaseUrl: string;
  trackingActive: boolean;
  trackingWarning: string | null;
  notifyOnOpen: boolean;
  dailySummaryTime: string;
  defaultTimezone: string;
  defaultWindowStart: string;
  defaultWindowEnd: string;
  defaultSkipWeekends: boolean;
  defaultSenderName: string;
  defaultSenderContact: string;
  telegramConfigured: boolean;
}

export interface EmailValidationResult {
  email: string;
  domain: string;
  valid: boolean;
  reason?: string;
  hasMx?: boolean;
  mxRecords?: string[];
}

export interface BulkImportAccountResult {
  detected: number;
  added: number;
  updated: number;
  skippedDuplicates: number;
  errors: Array<{ line: number; reason: string }>;
}

export interface MailAccountTestResult {
  accountId: number;
  email: string;
  smtpOk: boolean;
  smtpError: string | null;
  imapOk: boolean;
  imapError: string | null;
  selfTestSent: boolean;
  selfTestError: string | null;
  checkedAt: string;
  status: MailAccountStatus;
}

export interface ImapPollSummary {
  polledAt: string;
  accountsChecked: number;
  accountsFailed: number;
  newReplies: number;
  newBounces: number;
  newAutoReplies: number;
  newOptOuts: number;
  unmatched: number;
  details: Array<{
    accountId: number;
    email: string;
    ok: boolean;
    processed: number;
    error?: string;
  }>;
}

export const DEFAULT_OUTREACH_TIMEZONE = 'Europe/Minsk';
