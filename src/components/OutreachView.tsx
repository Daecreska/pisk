import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Inbox,
  Mail,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Send,
  Settings2,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import type { BusinessRecord, NavSection } from '../types/dashboard';

interface OutreachOverviewData {
  kpis: {
    activeAccounts: number;
    totalAccounts: number;
    pausedOrErrorAccounts: number;
    effectiveDailyCapacity: number;
    sentToday: number;
    sentTotal: number;
    openedTotal: number;
    openRate: number;
    repliedTotal: number;
    replyRate: number;
    bouncedTotal: number;
    bounceRate: number;
    optOutTotal: number;
    unhandledReplies: number;
    stopListCount: number;
    trackingActive: boolean;
  };
  settings: OutreachSettingsDto;
  runtime: {
    senderRunning: boolean;
    imapRunning: boolean;
    telegramPollingRunning: boolean;
    lastImapPollAt: string | null;
  };
  accounts: MailAccountDto[];
  dailySeries: Array<{ date: string; sent: number; opened: number; replied: number; bounced: number }>;
  stepBreakdown: Array<{ step_number: number; sent: number; opened: number; replied: number; bounced: number }>;
  campaigns: Array<{
    id: number;
    name: string;
    status: string;
    total_enrolled: number;
    sent_count: number;
    opened_count: number;
    replied_count: number;
    bounced_count: number;
  }>;
}

interface OutreachSettingsDto {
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

interface MailAccountDto {
  id: number;
  label: string;
  email: string;
  displayName: string;
  provider: 'gmail' | 'yandex' | 'mailru' | 'custom';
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
  warmupDay: number;
  minDelaySec: number;
  status: 'active' | 'paused' | 'cooldown' | 'auth_error' | 'disabled';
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
}

interface CampaignStepDto {
  stepNumber: number;
  delayDays: number;
  subjectTemplate: string;
  bodyTemplate: string;
  replyInThread: boolean;
}

interface CampaignDto {
  id: number;
  name: string;
  status: string;
  total_enrolled: number;
  sent_count: number;
  opened_count: number;
  replied_count: number;
  bounced_count: number;
  failed_count: number;
  opt_out_count: number;
  active_enrollments?: number;
  completed_enrollments?: number;
  skipped_enrollments?: number;
  schedule_timezone: string;
  send_window_start: string;
  send_window_end: string;
  notify_tg_mode: string;
  created_at: string;
}

interface ReplyDto {
  id: number;
  account_id: number;
  account_email: string;
  business_id: number | null;
  business_name: string | null;
  business_city: string | null;
  business_lead_score: number | null;
  business_priority_tier: string | null;
  crm_stage: string | null;
  from_email: string;
  from_name: string;
  to_email: string;
  subject: string;
  snippet: string;
  full_text: string;
  classification: 'human_reply' | 'bounce' | 'auto_reply' | 'opt_out' | 'unmatched';
  intent: string;
  ai_summary: string | null;
  ai_suggested_reply: string | null;
  is_handled: number;
  received_at: string;
}

interface MessageLogDto {
  id: number;
  from_email: string;
  to_email: string;
  business_name: string | null;
  campaign_name: string | null;
  step_number: number;
  subject: string;
  status: string;
  error_message: string | null;
  sent_at: string | null;
  open_count: number;
  created_at: string;
}

interface StopListDto {
  email: string;
  domain: string | null;
  reason: string;
  created_at: string;
}

interface OutreachViewProps {
  businesses: BusinessRecord[];
  categories: string[];
  onNavigate: (section: NavSection) => void;
  onUnhandledRepliesChange?: (count: number) => void;
  onNotify?: (type: 'success' | 'error', message: string) => void;
}

type OutreachTab = 'overview' | 'mailboxes' | 'campaigns' | 'inbox' | 'log';

const STATUS_BADGE: Record<string, string> = {
  active: 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/30',
  running: 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/30',
  sent: 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/30',
  opened: 'bg-[#3B82F6]/15 text-[#60A5FA] border-[#3B82F6]/30',
  replied: 'bg-[#FF7A45]/15 text-[#FF7A45] border-[#FF7A45]/30',
  paused: 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/30',
  cooldown: 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/30',
  draft: 'bg-[#272930] text-[#A1A5B0] border-[#353842]',
  completed: 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/30',
  auth_error: 'bg-[#EF4444]/15 text-[#EF4444] border-[#EF4444]/30',
  bounced: 'bg-[#EF4444]/15 text-[#EF4444] border-[#EF4444]/30',
  failed: 'bg-[#EF4444]/15 text-[#EF4444] border-[#EF4444]/30',
  cancelled: 'bg-[#272930] text-[#737782] border-[#353842]',
  disabled: 'bg-[#272930] text-[#737782] border-[#353842]',
  queued: 'bg-[#272930] text-[#A1A5B0] border-[#353842]',
  sending: 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/30',
};

const TEMPLATE_VARS = [
  '{{name}}',
  '{{category}}',
  '{{city}}',
  '{{website}}',
  '{{problem}}',
  '{{first_line}}',
  '{{sender_name}}',
  '{{sender_contact}}',
];

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const OutreachView: React.FC<OutreachViewProps> = ({
  businesses,
  categories,
  onNavigate,
  onUnhandledRepliesChange,
  onNotify,
}) => {
  const [tab, setTab] = useState<OutreachTab>('overview');
  const [days, setDays] = useState<7 | 14 | 30>(14);
  const [overview, setOverview] = useState<OutreachOverviewData | null>(null);
  const [campaigns, setCampaigns] = useState<CampaignDto[]>([]);
  const [replies, setReplies] = useState<ReplyDto[]>([]);
  const [messages, setMessages] = useState<MessageLogDto[]>([]);
  const [messagesTotal, setMessagesTotal] = useState(0);
  const [stopList, setStopList] = useState<StopListDto[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [localMsg, setLocalMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Mailboxes tab state
  const [bulkText, setBulkText] = useState('');
  const [bulkReport, setBulkReport] = useState<{
    detected: number;
    added: number;
    updated: number;
    skippedDuplicates: number;
    errors: Array<{ line: number; reason: string }>;
  } | null>(null);
  const [singleForm, setSingleForm] = useState({
    email: '',
    password: '',
    displayName: '',
    provider: 'gmail' as 'gmail' | 'yandex' | 'mailru' | 'custom',
    smtpHost: '',
    smtpPort: 465,
    imapHost: '',
    imapPort: 993,
    dailyLimit: 20,
    warmupEnabled: true,
    minDelaySec: 90,
  });
  const [confirmDeleteAccId, setConfirmDeleteAccId] = useState<number | null>(null);

  // Campaigns tab state
  const [campName, setCampName] = useState('Холодный аудит сайтов');
  const [campFilters, setCampFilters] = useState({
    city: '',
    category: 'All',
    priorityTier: 'All',
    websiteStatus: 'All',
    minScore: 0,
    requireNoWebsiteOrWeak: false,
  });
  const [campSchedule, setCampSchedule] = useState({
    scheduleTimezone: 'Europe/Minsk',
    sendWindowStart: '09:30',
    sendWindowEnd: '17:30',
    skipWeekends: true,
    maxPerDomainDays: 7,
    notifyTgMode: 'digest' as 'each' | 'digest' | 'replies_only',
    openTrackingEnabled: false,
    senderSignature: '',
  });
  const [steps, setSteps] = useState<CampaignStepDto[]>([]);
  const [activeStepIdx, setActiveStepIdx] = useState(0);
  const [recipientPreview, setRecipientPreview] = useState<{
    totalCandidates: number;
    eligibleCount: number;
    skippedCount: number;
    sampleSkipped: Array<{ name: string; email: string; reason: string }>;
  } | null>(null);
  const [templatePreview, setTemplatePreview] = useState<{
    business: { id: number; name: string; city: string; category: string };
    subject: string;
    bodyText: string;
  } | null>(null);

  // Inbox tab state
  const [replyClassFilter, setReplyClassFilter] = useState('human_reply');
  const [replyIntentFilter, setReplyIntentFilter] = useState('all');
  const [replyUnhandledOnly, setReplyUnhandledOnly] = useState(false);
  const [replySearch, setReplySearch] = useState('');
  const [selectedReplyId, setSelectedReplyId] = useState<number | null>(null);
  const [replyBodyText, setReplyBodyText] = useState('');

  // Log & Settings state
  const [msgStatusFilter, setMsgStatusFilter] = useState('all');
  const [msgSearch, setMsgSearch] = useState('');
  const [stopEmailInput, setStopEmailInput] = useState('');
  const [stopBlockDomain, setStopBlockDomain] = useState(false);
  const [settingsDraft, setSettingsDraft] = useState<OutreachSettingsDto | null>(null);

  const notify = useCallback(
    (type: 'success' | 'error', text: string) => {
      setLocalMsg({ type, text });
      onNotify?.(type, text);
    },
    [onNotify],
  );

  const readJsonSafe = useCallback(async (res: Response): Promise<Record<string, unknown>> => {
    try {
      const parsed: unknown = await res.json();
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }, []);

  const loadOverview = useCallback(async () => {
    try {
      const res = await fetch(`/api/outreach/overview?days=${days}`);
      if (!res.ok) {
        const errData = await readJsonSafe(res);
        if (errData.error) notify('error', String(errData.error));
        return;
      }
      const data = (await res.json()) as OutreachOverviewData;
      setOverview(data);
      setSettingsDraft((prev) => prev ?? data.settings);
      onUnhandledRepliesChange?.(data.kpis?.unhandledReplies ?? 0);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Ошибка загрузки обзора рассылок.');
    }
  }, [days, onUnhandledRepliesChange, notify, readJsonSafe]);

  const loadCampaigns = useCallback(async () => {
    try {
      const res = await fetch('/api/outreach/campaigns');
      if (!res.ok) {
        const errData = await readJsonSafe(res);
        if (errData.error) notify('error', String(errData.error));
        return;
      }
      const data = (await res.json()) as { campaigns?: CampaignDto[]; defaultSteps?: CampaignStepDto[] };
      setCampaigns(data.campaigns ?? []);
      setSteps((prev) => (prev.length > 0 ? prev : data.defaultSteps ?? []));
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Ошибка загрузки кампаний.');
    }
  }, [notify, readJsonSafe]);

  const loadReplies = useCallback(async () => {
    try {
      const params = new URLSearchParams({
        classification: replyClassFilter,
        intent: replyIntentFilter,
        handled: replyUnhandledOnly ? 'unhandled' : 'all',
        search: replySearch,
      });
      const res = await fetch(`/api/outreach/replies?${params.toString()}`);
      if (!res.ok) {
        const errData = await readJsonSafe(res);
        if (errData.error) notify('error', String(errData.error));
        return;
      }
      const data = (await res.json()) as { replies?: ReplyDto[] };
      setReplies(data.replies ?? []);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Ошибка загрузки входящих.');
    }
  }, [replyClassFilter, replyIntentFilter, replyUnhandledOnly, replySearch, notify, readJsonSafe]);

  const loadMessagesAndStopList = useCallback(async () => {
    try {
      const params = new URLSearchParams({
        status: msgStatusFilter,
        search: msgSearch,
        limit: '100',
      });
      const [mRes, sRes] = await Promise.all([
        fetch(`/api/outreach/messages?${params.toString()}`),
        fetch('/api/outreach/stoplist'),
      ]);
      if (mRes.ok) {
        const data = (await mRes.json()) as { total?: number; messages?: MessageLogDto[] };
        setMessages(data.messages ?? []);
        setMessagesTotal(data.total ?? 0);
      }
      if (sRes.ok) {
        const data = (await sRes.json()) as { items?: StopListDto[] };
        setStopList(data.items ?? []);
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Ошибка загрузки журнала и стоп-листа.');
    }
  }, [msgStatusFilter, msgSearch, notify]);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadOverview(), loadCampaigns(), loadReplies(), loadMessagesAndStopList()]);
  }, [loadOverview, loadCampaigns, loadReplies, loadMessagesAndStopList]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    if (tab === 'inbox') void loadReplies();
  }, [tab, loadReplies]);

  useEffect(() => {
    if (tab === 'log') void loadMessagesAndStopList();
  }, [tab, loadMessagesAndStopList]);

  const handleGlobalPause = async () => {
    if (!overview) return;
    setBusy('global-pause');
    try {
      const next = !overview.settings.globalPaused;
      const res = await fetch('/api/outreach/global-pause', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paused: next }),
      });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        notify('error', String(data.error || 'Не удалось переключить глобальную паузу.'));
        return;
      }
      notify('success', next ? 'Все рассылки поставлены на глобальную паузу.' : 'Глобальная пауза снята.');
      await loadOverview();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Ошибка сети при переключении паузы.');
    } finally {
      setBusy(null);
    }
  };

  const handlePollImapNow = async () => {
    setBusy('imap-poll');
    try {
      const res = await fetch('/api/outreach/imap/poll-now', { method: 'POST' });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        notify('error', String(data.error || 'IMAP опрос завершился ошибкой.'));
        return;
      }
      notify(
        'success',
        `IMAP проверен (${Number(data.accountsChecked) || 0} ящ.): ответов ${Number(data.newReplies) || 0}, bounces ${Number(data.newBounces) || 0}, отписок ${Number(data.newOptOuts) || 0}.`,
      );
      await refreshAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Ошибка сети при опросе IMAP.');
    } finally {
      setBusy(null);
    }
  };

  const handleAddSingleAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('add-account');
    try {
      const res = await fetch('/api/outreach/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(singleForm),
      });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        notify('error', String(data.error || 'Не удалось добавить ящик.'));
        return;
      }
      notify('success', `Ящик ${singleForm.email} добавлен и пароль зашифрован (AES-256-GCM).`);
      setSingleForm((prev) => ({ ...prev, email: '', password: '', displayName: '' }));
      await loadOverview();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Ошибка сети при добавлении ящика.');
    } finally {
      setBusy(null);
    }
  };

  const handleBulkImport = async () => {
    if (!bulkText.trim()) return;
    setBusy('bulk-import');
    try {
      const res = await fetch('/api/outreach/accounts/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText: bulkText }),
      });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        notify('error', String(data.error || 'Ошибка массового импорта.'));
        return;
      }
      const report = data.report as {
        detected: number;
        added: number;
        updated: number;
        skippedDuplicates: number;
        errors: Array<{ line: number; reason: string }>;
      };
      setBulkReport(report);
      notify(
        'success',
        `Импорт завершён: добавлено ${report?.added ?? 0}, ошибок ${report?.errors?.length ?? 0}.`,
      );
      setBulkText('');
      await loadOverview();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Ошибка сети при массовом импорте.');
    } finally {
      setBusy(null);
    }
  };

  const handlePatchAccount = async (id: number, patch: Record<string, unknown>) => {
    try {
      const res = await fetch(`/api/outreach/accounts/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        notify('error', String(data.error || 'Не удалось обновить ящик.'));
        return;
      }
      await loadOverview();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Ошибка сети при обновлении ящика.');
    }
  };

  const handleDeleteAccount = async (id: number) => {
    try {
      const res = await fetch(`/api/outreach/accounts/${id}`, { method: 'DELETE' });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        notify('error', String(data.error || 'Не удалось удалить ящик.'));
        return;
      }
      setConfirmDeleteAccId(null);
      notify('success', 'Почтовый ящик удалён.');
      await loadOverview();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Ошибка сети при удалении ящика.');
    }
  };

  const handleTestAccount = async (id: number, sendSelfTest = false) => {
    setBusy(`test-${id}-${sendSelfTest ? 'self' : 'conn'}`);
    try {
      const res = await fetch(`/api/outreach/accounts/${id}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sendSelfTest }),
      });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        notify('error', String(data.error || 'Ошибка теста.'));
        return;
      }
      const r = data.result as {
        email: string;
        smtpOk: boolean;
        smtpError?: string;
        imapOk: boolean;
        imapError?: string;
        selfTestSent?: boolean;
      };
      notify(
        r?.smtpOk && r?.imapOk ? 'success' : 'error',
        `${r?.email ?? id}: SMTP=${r?.smtpOk ? 'OK' : r?.smtpError || 'ERR'} · IMAP=${r?.imapOk ? 'OK' : r?.imapError || 'ERR'}${r?.selfTestSent ? ' · Тестовое письмо отправлено' : ''}`,
      );
      await loadOverview();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Ошибка сети при проверке ящика.');
    } finally {
      setBusy(null);
    }
  };

  const handleTestAllAccounts = async () => {
    setBusy('test-all');
    try {
      const res = await fetch('/api/outreach/accounts/test-all', { method: 'POST' });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        notify('error', String(data.error || 'Ошибка массовой проверки.'));
        return;
      }
      const results = (data.results ?? []) as Array<{ smtpOk: boolean; imapOk: boolean }>;
      const okCount = results.filter((r) => r.smtpOk && r.imapOk).length;
      notify(
        okCount === results.length ? 'success' : 'error',
        `Проверено ящиков: ${okCount}/${results.length} полностью исправны.`,
      );
      await loadOverview();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Ошибка сети при проверке всех ящиков.');
    } finally {
      setBusy(null);
    }
  };

  const handlePreviewRecipients = async (checkMx: boolean) => {
    setBusy(checkMx ? 'preview-mx' : 'preview');
    try {
      const res = await fetch('/api/outreach/campaigns/preview-recipients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filters: campFilters,
          maxPerDomainDays: campSchedule.maxPerDomainDays,
          checkMx,
        }),
      });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        notify('error', String(data.error || 'Ошибка расчёта аудитории.'));
        return;
      }
      const preview = data as {
        totalCandidates: number;
        eligibleCount: number;
        skippedCount: number;
        sampleSkipped: Array<{ name: string; email: string; reason: string }>;
      };
      setRecipientPreview(preview);
      notify(
        'success',
        `Подходящих лидов: ${preview.eligibleCount ?? 0} из ${preview.totalCandidates ?? 0} (пропущено: ${preview.skippedCount ?? 0}).`,
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Ошибка сети при проверке аудитории.');
    } finally {
      setBusy(null);
    }
  };

  const handlePreviewTemplate = async () => {
    const activeStep = steps[activeStepIdx];
    if (!activeStep) return;
    try {
      const res = await fetch('/api/outreach/templates/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          step: activeStep,
          senderSignature: campSchedule.senderSignature,
          rootSubject: templatePreview?.subject,
        }),
      });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        notify('error', String(data.error || 'Не удалось построить предпросмотр шаблона.'));
        return;
      }
      setTemplatePreview(
        data as {
          business: { id: number; name: string; city: string; category: string };
          subject: string;
          bodyText: string;
        },
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Ошибка сети при предпросмотре шаблона.');
    }
  };

  const handlePolishWithAi = async () => {
    const activeStep = steps[activeStepIdx];
    if (!activeStep || businesses.length === 0) {
      notify('error', 'Добавьте хотя бы одну компанию в базу для AI-доработки.');
      return;
    }
    setBusy('polish-ai');
    try {
      const res = await fetch('/api/outreach/templates/polish-ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessId: businesses[0].id,
          subject: activeStep.subjectTemplate,
          bodyText: activeStep.bodyTemplate,
        }),
      });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        notify('error', String(data.error || 'AI недоступен.'));
        return;
      }
      setSteps((prev) =>
        prev.map((s, idx) =>
          idx === activeStepIdx
            ? {
                ...s,
                subjectTemplate: typeof data.subject === 'string' ? data.subject : s.subjectTemplate,
                bodyTemplate: typeof data.bodyText === 'string' ? data.bodyText : s.bodyTemplate,
              }
            : s,
        ),
      );
      notify('success', `Черновик улучшен через AI (${String(data.provider || 'AI')}).`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Ошибка сети при обращении к AI.');
    } finally {
      setBusy(null);
    }
  };

  const handleCreateAndStartCampaign = async (startNow: boolean) => {
    setBusy(startNow ? 'start-camp' : 'create-camp');
    try {
      const createRes = await fetch('/api/outreach/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: campName,
          filters: campFilters,
          steps,
          ...campSchedule,
        }),
      });
      const createData = await readJsonSafe(createRes);
      if (!createRes.ok) {
        notify('error', String(createData.error || 'Не удалось создать кампанию.'));
        return;
      }
      const createdCampaign = createData.campaign as { id?: number } | undefined;
      if (startNow) {
        if (!createdCampaign?.id) {
          notify('error', 'Сервер не вернул ID созданной кампании.');
          return;
        }
        const startRes = await fetch(`/api/outreach/campaigns/${createdCampaign.id}/start`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ checkMx: true }),
        });
        const startData = await readJsonSafe(startRes);
        if (!startRes.ok) {
          notify('error', String(startData.error || 'Не удалось запустить кампанию.'));
          return;
        }
        notify(
          'success',
          `Кампания запущена: в очереди ${Number(startData.enrolled) || 0}, пропущено ${Number(startData.skipped) || 0}.`,
        );
      } else {
        notify('success', 'Черновик кампании сохранён.');
      }
      await Promise.all([loadCampaigns(), loadOverview()]);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Ошибка сети при работе с кампанией.');
    } finally {
      setBusy(null);
    }
  };

  const handleCampaignAction = async (id: number, action: 'start' | 'pause' | 'resume' | 'cancel') => {
    setBusy(`camp-${id}-${action}`);
    try {
      const res = await fetch(`/api/outreach/campaigns/${id}/${action}`, { method: 'POST' });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        notify('error', String(data.error || `Не удалось выполнить действие (${action}).`));
        return;
      }
      await Promise.all([loadCampaigns(), loadOverview()]);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Ошибка сети при управлении кампанией.');
    } finally {
      setBusy(null);
    }
  };

  const selectedReply = replies.find((r) => r.id === selectedReplyId) ?? replies[0] ?? null;

  const handleSendReply = async () => {
    if (!selectedReply || !replyBodyText.trim()) return;
    setBusy('send-reply');
    try {
      const res = await fetch(`/api/outreach/replies/${selectedReply.id}/send-reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bodyText: replyBodyText }),
      });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        notify('error', String(data.error || 'Ошибка отправки ответа.'));
        return;
      }
      notify('success', `Ответ отправлен с ${String(data.fromEmail || '')} → ${String(data.toEmail || '')}.`);
      setReplyBodyText('');
      await refreshAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Ошибка сети при отправке ответа.');
    } finally {
      setBusy(null);
    }
  };

  const handleDraftReplyAi = async () => {
    if (!selectedReply) return;
    setBusy('draft-reply');
    try {
      const res = await fetch(`/api/outreach/replies/${selectedReply.id}/draft-ai`, { method: 'POST' });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        notify('error', String(data.error || 'Не удалось сгенерировать черновик ответа.'));
        return;
      }
      if (typeof data.draft === 'string' && data.draft) {
        setReplyBodyText(data.draft);
        notify('success', `Черновик сформирован (${data.source === 'ai' ? 'AI' : 'шаблон'}).`);
      } else {
        notify('error', 'Сервер вернул пустой черновик.');
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Ошибка сети при генерации черновика.');
    } finally {
      setBusy(null);
    }
  };

  const handleReplyAction = async (replyId: number, payload: Record<string, unknown>, label: string) => {
    try {
      const res = await fetch(`/api/outreach/replies/${replyId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        notify('error', String(data.error || 'Не удалось обновить статус ответа.'));
        return;
      }
      notify('success', label);
      await refreshAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Ошибка сети при обновлении ответа.');
    }
  };

  const handleAddStopList = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stopEmailInput.trim()) return;
    try {
      const res = await fetch('/api/outreach/stoplist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: stopEmailInput, reason: 'manual', blockDomain: stopBlockDomain }),
      });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        notify('error', String(data.error || 'Не удалось добавить адрес в стоп-лист.'));
        return;
      }
      setStopEmailInput('');
      setStopBlockDomain(false);
      notify('success', 'Адрес добавлен в стоп-лист.');
      await Promise.all([loadMessagesAndStopList(), loadOverview()]);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Ошибка сети при добавлении в стоп-лист.');
    }
  };

  const handleDeleteStopList = async (email: string) => {
    try {
      const res = await fetch(`/api/outreach/stoplist/${encodeURIComponent(email)}`, { method: 'DELETE' });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        notify('error', String(data.error || 'Не удалось удалить адрес из стоп-листа.'));
        return;
      }
      await Promise.all([loadMessagesAndStopList(), loadOverview()]);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Ошибка сети при удалении из стоп-листа.');
    }
  };

  const handleSaveSettings = async () => {
    if (!settingsDraft) return;
    setBusy('save-settings');
    try {
      const res = await fetch('/api/outreach/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settingsDraft),
      });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        notify('error', String(data.error || 'Не удалось сохранить настройки.'));
        return;
      }
      setSettingsDraft(data as unknown as OutreachSettingsDto);
      notify('success', 'Настройки рассылки и трекинга сохранены.');
      await loadOverview();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Ошибка сети при сохранении настроек.');
    } finally {
      setBusy(null);
    }
  };

  const kpis = overview?.kpis;
  const maxChartVal = Math.max(
    1,
    ...(overview?.dailySeries ?? []).map((d) => Math.max(d.sent, d.opened, d.replied, d.bounced)),
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-[22px] sm:text-2xl font-semibold tracking-tight text-[#F4F4F5] flex items-center gap-2.5">
            <Mail className="w-5 h-5 text-[#FF7A45]" />
            <span>Outreach Engine &amp; Unified Inbox</span>
          </h1>
          <p className="text-xs text-[#8E929B] mt-0.5">
            Multi-Mailbox рассылка (до 20+ ящиков), чтение ответов по IMAP, опциональный трекинг и Telegram-команды
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy === 'global-pause' || !overview}
            onClick={handleGlobalPause}
            className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-xs font-medium border transition-colors ${
              overview?.settings.globalPaused
                ? 'bg-[#22C55E]/15 border-[#22C55E]/40 text-[#22C55E] hover:bg-[#22C55E]/25'
                : 'bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#F59E0B] hover:bg-[#F59E0B]/25'
            }`}
          >
            {overview?.settings.globalPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            <span>{overview?.settings.globalPaused ? 'Возобновить всё' : 'Пауза всех рассылок'}</span>
          </button>

          <button
            type="button"
            disabled={busy === 'imap-poll'}
            onClick={handlePollImapNow}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#1A1B1F] border border-[#272930] hover:border-[#3A3D45] text-xs font-medium text-[#E4E4E7] disabled:opacity-50"
          >
            <Inbox className={`w-3.5 h-3.5 text-[#FF7A45] ${busy === 'imap-poll' ? 'animate-pulse' : ''}`} />
            <span>{busy === 'imap-poll' ? 'Проверка...' : 'Проверить входящие сейчас'}</span>
          </button>

          <button
            type="button"
            onClick={() => void refreshAll()}
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-[#1A1B1F] border border-[#272930] hover:border-[#3A3D45] text-xs text-[#A1A5B0] hover:text-white"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Обновить</span>
          </button>
        </div>
      </div>

      {localMsg && (
        <div
          className={`rounded-xl px-4 py-2.5 text-xs flex items-center justify-between gap-2 border ${
            localMsg.type === 'error'
              ? 'bg-[#EF4444]/10 border-[#EF4444]/30 text-[#EF4444]'
              : 'bg-[#22C55E]/10 border-[#22C55E]/30 text-[#22C55E]'
          }`}
        >
          <span className="flex items-center gap-2">
            {localMsg.type === 'error' ? <AlertTriangle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
            {localMsg.text}
          </span>
          <button type="button" onClick={() => setLocalMsg(null)} className="text-[11px] underline">
            Скрыть
          </button>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-[#25272D] pb-2">
        {(
          [
            { id: 'overview', label: 'Overview', icon: Mail },
            { id: 'mailboxes', label: `Mailboxes (${kpis?.totalAccounts ?? 0})`, icon: Plus },
            { id: 'campaigns', label: `Campaigns (${campaigns.length})`, icon: Send },
            {
              id: 'inbox',
              label: `Inbox${kpis?.unhandledReplies ? ` (${kpis.unhandledReplies})` : ''}`,
              icon: Inbox,
            },
            { id: 'log', label: 'Log & Settings', icon: Settings2 },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors ${
                active ? 'bg-[#26282E] text-white border border-[#353842]' : 'text-[#8E929B] hover:text-white hover:bg-[#1A1B1F]'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${active ? 'text-[#FF7A45]' : 'text-[#737782]'}`} />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: OVERVIEW */}
      {tab === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3.5">
            {[
              {
                label: 'Сегодня / Ёмкость',
                val: `${kpis?.sentToday ?? 0} / ${kpis?.effectiveDailyCapacity ?? 0}`,
                sub: overview?.settings.globalPaused ? 'Пауза включена' : 'Доступный лимит на сегодня',
              },
              {
                label: 'Всего отправлено',
                val: String(kpis?.sentTotal ?? 0),
                sub: `Стоп-лист: ${kpis?.stopListCount ?? 0}`,
              },
              {
                label: 'Открытия *',
                val: `${kpis?.openedTotal ?? 0} (${kpis?.openRate ?? 0}%)`,
                sub: kpis?.trackingActive ? 'Трекинг активен' : 'Трекинг выключен',
              },
              {
                label: 'Ответы',
                val: `${kpis?.repliedTotal ?? 0} (${kpis?.replyRate ?? 0}%)`,
                sub: `Необработано: ${kpis?.unhandledReplies ?? 0}`,
              },
              {
                label: 'Bounces',
                val: `${kpis?.bouncedTotal ?? 0} (${kpis?.bounceRate ?? 0}%)`,
                sub: `Отписки: ${kpis?.optOutTotal ?? 0}`,
              },
              {
                label: 'Ящики / Проблемы',
                val: `${kpis?.activeAccounts ?? 0} / ${kpis?.pausedOrErrorAccounts ?? 0}`,
                sub: `Всего ящиков: ${kpis?.totalAccounts ?? 0}`,
              },
            ].map((card) => (
              <div key={card.label} className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-4">
                <div className="text-[11px] text-[#8E929B]">{card.label}</div>
                <div className="font-display text-xl font-semibold text-[#F4F4F5] mt-1 tabular-nums">{card.val}</div>
                <div className="text-[10px] text-[#737782] mt-1">{card.sub}</div>
              </div>
            ))}
          </div>

          <p className="text-[11px] text-[#737782]">
            * Приблизительная метрика: работает только при заданном публичном HTTPS Tracking URL; прокси Gmail / Apple Mail могут давать ложные срабатывания.
          </p>

          {/* Daily SVG Bar Chart */}
          <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5">
            <div className="flex items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-sm font-semibold text-[#F4F4F5]">Динамика отправок и ответов</h2>
                <p className="text-[11px] text-[#8E929B]">Реальные данные из SQLite (отправлено · открытия · ответы · bounces)</p>
              </div>
              <div className="flex gap-1">
                {([7, 14, 30] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDays(d)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                      days === d ? 'bg-[#FF7A45] text-[#111214]' : 'bg-[#141518] text-[#8E929B] hover:text-white'
                    }`}
                  >
                    {d}д
                  </button>
                ))}
              </div>
            </div>

            <div className="h-44 flex items-end gap-1.5 overflow-x-auto pb-1">
              {(overview?.dailySeries ?? []).map((pt) => {
                const sentH = Math.round((pt.sent / maxChartVal) * 100);
                const openH = Math.round((pt.opened / maxChartVal) * 100);
                const replyH = Math.round((pt.replied / maxChartVal) * 100);
                return (
                  <div
                    key={pt.date}
                    title={`${pt.date}: отправлено ${pt.sent}, открыто ${pt.opened}, ответов ${pt.replied}, bounce ${pt.bounced}`}
                    className="flex-1 min-w-[20px] flex flex-col items-center gap-1 h-full justify-end"
                  >
                    <div className="w-full flex items-end justify-center gap-0.5 h-[135px]">
                      <div className="w-2 bg-[#3A3D45] rounded-t" style={{ height: `${Math.max(pt.sent > 0 ? 6 : 0, sentH)}%` }} />
                      <div className="w-2 bg-[#60A5FA] rounded-t" style={{ height: `${Math.max(pt.opened > 0 ? 6 : 0, openH)}%` }} />
                      <div className="w-2 bg-[#FF7A45] rounded-t" style={{ height: `${Math.max(pt.replied > 0 ? 6 : 0, replyH)}%` }} />
                    </div>
                    <span className="text-[9px] text-[#737782] tabular-nums">{pt.date.slice(5)}</span>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Mailbox Health Table */}
          <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#25272D] flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#F4F4F5]">Здоровье пула почтовых ящиков</h2>
              <span className="text-[11px] text-[#737782]">
                IMAP последняя проверка: {fmtTime(overview?.runtime.lastImapPollAt)}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#141518] text-[#8E929B] text-left">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Email</th>
                    <th className="py-2.5 px-3 font-medium">Провайдер</th>
                    <th className="py-2.5 px-3 font-medium">Статус</th>
                    <th className="py-2.5 px-3 font-medium">Warmup / Лимит</th>
                    <th className="py-2.5 px-3 font-medium min-w-[140px]">Сегодня</th>
                    <th className="py-2.5 px-3 font-medium">Всего</th>
                    <th className="py-2.5 px-3 font-medium">Opens</th>
                    <th className="py-2.5 px-3 font-medium">Replies</th>
                    <th className="py-2.5 px-3 font-medium">Bounces</th>
                    <th className="py-2.5 px-3 font-medium">IMAP</th>
                    <th className="py-2.5 px-4 font-medium">Ошибка</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#25272D]">
                  {(overview?.accounts ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-8 text-center text-[#737782]">
                        Ящики ещё не добавлены. Откройте вкладку Mailboxes для одиночного или массового импорта.
                      </td>
                    </tr>
                  ) : (
                    (overview?.accounts ?? []).map((acc) => {
                      const pct = acc.effectiveDailyLimit > 0 ? Math.min(100, Math.round((acc.sentToday / acc.effectiveDailyLimit) * 100)) : 0;
                      return (
                        <tr key={acc.id} className="hover:bg-[#1E2025]">
                          <td className="py-2.5 px-4 text-[#F4F4F5] font-medium">{acc.email}</td>
                          <td className="py-2.5 px-3 text-[#A1A5B0] uppercase text-[10px]">{acc.provider}</td>
                          <td className="py-2.5 px-3">
                            <span className={`inline-flex px-2 py-0.5 rounded border text-[10px] font-medium ${STATUS_BADGE[acc.status] || STATUS_BADGE.draft}`}>
                              {acc.status}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-[#A1A5B0] tabular-nums">
                            {acc.warmupEnabled ? `День ${acc.warmupDay} · ` : 'Off · '}
                            {acc.effectiveDailyLimit}/д
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-2">
                              <div className="flex-1 h-1.5 rounded-full bg-[#272930] overflow-hidden">
                                <div className="h-full bg-[#FF7A45]" style={{ width: `${pct}%` }} />
                              </div>
                              <span className="tabular-nums text-[#E4E4E7] text-[11px]">
                                {acc.sentToday}/{acc.effectiveDailyLimit}
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 tabular-nums text-[#E4E4E7]">{acc.sentTotal}</td>
                          <td className="py-2.5 px-3 tabular-nums text-[#60A5FA]">{acc.opensTotal}</td>
                          <td className="py-2.5 px-3 tabular-nums text-[#22C55E]">
                            {acc.repliesTotal} ({acc.replyRate}%)
                          </td>
                          <td className="py-2.5 px-3 tabular-nums text-[#EF4444]">
                            {acc.bouncesTotal} ({acc.bounceRate}%)
                          </td>
                          <td className="py-2.5 px-3 text-[#737782] tabular-nums">{fmtTime(acc.lastImapCheckAt)}</td>
                          <td className="py-2.5 px-4 text-[#EF4444] max-w-[200px] truncate" title={acc.lastError || ''}>
                            {acc.lastError || '—'}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: MAILBOXES */}
      {tab === 'mailboxes' && (
        <div className="space-y-5">
          <div className="rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/30 p-4 text-xs text-[#FCD34D] flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Важно о доставляемости и правилах почтовых провайдеров</p>
              <p className="text-[#FDE68A]/90 mt-1">
                Личные бесплатные ящики <strong>@gmail.com</strong> чувствительны к массовым холодным рассылкам. Для стабильной работы используйте авторизованные домены / Google Workspace с настроенными записями <strong>SPF, DKIM, DMARC</strong>, плавный warmup (5→10→15→20 писем/день) и понятную строку отписки.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Bulk Import */}
            <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-3">
              <h2 className="text-sm font-semibold text-[#F4F4F5] flex items-center gap-2">
                <Upload className="w-4 h-4 text-[#FF7A45]" /> Массовый импорт (до 50 ящиков)
              </h2>
              <p className="text-[11px] text-[#8E929B]">
                Одна строка = один ящик: <code>email:app_password</code> или <code>email:app_password:Имя</code> или <code>email;app_password;Имя;лимит</code>. Пробелы из 16-символьных паролей приложений Gmail удаляются автоматически.
              </p>
              <textarea
                rows={6}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                placeholder={'sender1@gmail.com:abcd efgh ijkl mnop:Иван Петров\nsender2@yandex.ru:secretpass:Отдел продаж'}
                className="w-full rounded-lg bg-[#111214] border border-[#272930] px-3 py-2 text-xs text-[#F4F4F5] font-mono focus:outline-none focus:border-[#FF7A45]"
              />
              <button
                type="button"
                disabled={busy === 'bulk-import' || !bulkText.trim()}
                onClick={handleBulkImport}
                className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-[#FF7A45] hover:bg-[#FF8C5D] text-[#111214] text-xs font-semibold disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                {busy === 'bulk-import' ? 'Импорт...' : 'Импортировать ящики'}
              </button>

              {bulkReport && (
                <div className="rounded-lg bg-[#141518] border border-[#25272D] p-3 text-xs space-y-1">
                  <div className="text-[#E4E4E7]">
                    Найдено: {bulkReport.detected} · Добавлено: <span className="text-[#22C55E]">{bulkReport.added}</span> · Дубли: {bulkReport.skippedDuplicates} · Ошибки: <span className="text-[#EF4444]">{bulkReport.errors.length}</span>
                  </div>
                  {bulkReport.errors.map((er, idx) => (
                    <div key={idx} className="text-[11px] text-[#EF4444]">
                      Строка {er.line}: {er.reason}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Single Mailbox Form */}
            <form onSubmit={handleAddSingleAccount} className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-3">
              <h2 className="text-sm font-semibold text-[#F4F4F5] flex items-center gap-2">
                <Plus className="w-4 h-4 text-[#FF7A45]" /> Добавить один ящик
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-[11px] text-[#8E929B] space-y-1">
                  <span>Провайдер</span>
                  <select
                    value={singleForm.provider}
                    onChange={(e) =>
                      setSingleForm((p) => ({ ...p, provider: e.target.value as typeof p.provider }))
                    }
                    className="w-full h-9 rounded-lg bg-[#111214] border border-[#272930] px-2.5 text-xs text-[#F4F4F5]"
                  >
                    <option value="gmail">Gmail / Google Workspace</option>
                    <option value="yandex">Yandex Mail</option>
                    <option value="mailru">Mail.ru</option>
                    <option value="custom">Custom SMTP / IMAP</option>
                  </select>
                </label>
                <label className="text-[11px] text-[#8E929B] space-y-1">
                  <span>Имя отправителя</span>
                  <input
                    type="text"
                    value={singleForm.displayName}
                    onChange={(e) => setSingleForm((p) => ({ ...p, displayName: e.target.value }))}
                    placeholder="Александр, LeadHunter"
                    className="w-full h-9 rounded-lg bg-[#111214] border border-[#272930] px-2.5 text-xs text-[#F4F4F5]"
                  />
                </label>
                <label className="text-[11px] text-[#8E929B] space-y-1">
                  <span>Email</span>
                  <input
                    required
                    type="email"
                    value={singleForm.email}
                    onChange={(e) => setSingleForm((p) => ({ ...p, email: e.target.value }))}
                    placeholder="sender@gmail.com"
                    className="w-full h-9 rounded-lg bg-[#111214] border border-[#272930] px-2.5 text-xs text-[#F4F4F5]"
                  />
                </label>
                <label className="text-[11px] text-[#8E929B] space-y-1">
                  <span>Пароль приложения (App Password)</span>
                  <input
                    required
                    type="password"
                    value={singleForm.password}
                    onChange={(e) => setSingleForm((p) => ({ ...p, password: e.target.value }))}
                    placeholder="abcd efgh ijkl mnop"
                    className="w-full h-9 rounded-lg bg-[#111214] border border-[#272930] px-2.5 text-xs text-[#F4F4F5]"
                  />
                </label>
              </div>

              {singleForm.provider === 'custom' && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <input
                    placeholder="SMTP host"
                    value={singleForm.smtpHost}
                    onChange={(e) => setSingleForm((p) => ({ ...p, smtpHost: e.target.value }))}
                    className="h-9 rounded-lg bg-[#111214] border border-[#272930] px-2 text-xs text-[#F4F4F5]"
                  />
                  <input
                    type="number"
                    placeholder="SMTP port"
                    value={singleForm.smtpPort}
                    onChange={(e) => setSingleForm((p) => ({ ...p, smtpPort: Number(e.target.value) }))}
                    className="h-9 rounded-lg bg-[#111214] border border-[#272930] px-2 text-xs text-[#F4F4F5]"
                  />
                  <input
                    placeholder="IMAP host"
                    value={singleForm.imapHost}
                    onChange={(e) => setSingleForm((p) => ({ ...p, imapHost: e.target.value }))}
                    className="h-9 rounded-lg bg-[#111214] border border-[#272930] px-2 text-xs text-[#F4F4F5]"
                  />
                  <input
                    type="number"
                    placeholder="IMAP port"
                    value={singleForm.imapPort}
                    onChange={(e) => setSingleForm((p) => ({ ...p, imapPort: Number(e.target.value) }))}
                    className="h-9 rounded-lg bg-[#111214] border border-[#272930] px-2 text-xs text-[#F4F4F5]"
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center gap-4 text-xs text-[#A1A5B0]">
                <label className="flex items-center gap-2">
                  <span>Лимит/день:</span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={singleForm.dailyLimit}
                    onChange={(e) => setSingleForm((p) => ({ ...p, dailyLimit: Number(e.target.value) }))}
                    className="w-16 h-8 rounded bg-[#111214] border border-[#272930] px-2 text-xs text-[#F4F4F5] tabular-nums"
                  />
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={singleForm.warmupEnabled}
                    onChange={(e) => setSingleForm((p) => ({ ...p, warmupEnabled: e.target.checked }))}
                  />
                  <span>Warmup (5→10→15→лимит)</span>
                </label>
              </div>

              <button
                type="submit"
                disabled={busy === 'add-account'}
                className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-[#FF7A45] hover:bg-[#FF8C5D] text-[#111214] text-xs font-semibold disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" /> Сохранить ящик
              </button>
            </form>
          </div>

          {/* Account Controls List */}
          <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#25272D] flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#F4F4F5]">Подключённые ящики ({overview?.accounts.length ?? 0})</h2>
              <button
                type="button"
                disabled={busy === 'test-all' || (overview?.accounts.length ?? 0) === 0}
                onClick={handleTestAllAccounts}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#141518] border border-[#272930] hover:border-[#FF7A45] text-xs text-[#E4E4E7] disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-[#22C55E]" />
                {busy === 'test-all' ? 'Проверяю...' : 'Проверить все ящики'}
              </button>
            </div>
            <div className="divide-y divide-[#25272D]">
              {(overview?.accounts ?? []).map((acc) => (
                <div key={acc.id} className="p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-[#1E2025]">
                  <div className="min-w-[220px]">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-[#F4F4F5]">{acc.email}</span>
                      <span className={`px-2 py-0.5 rounded border text-[10px] ${STATUS_BADGE[acc.status] ?? 'bg-[#141518] text-[#A1A5B0] border-[#272930]'}`}>
                        {acc.status}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#737782] mt-0.5">
                      {acc.displayName || 'Без имени'} · {acc.provider.toUpperCase()} · Пароль: {acc.passwordHint} · Сегодня {acc.sentToday}/{acc.effectiveDailyLimit}
                    </div>
                    {acc.lastError && <div className="text-[11px] text-[#EF4444] mt-0.5">{acc.lastError}</div>}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <label className="flex items-center gap-1 text-[#8E929B]">
                      <span>Лимит</span>
                      <input
                        key={`${acc.id}-${acc.dailyLimit}`}
                        type="number"
                        min={1}
                        max={100}
                        defaultValue={acc.dailyLimit}
                        onBlur={(e) => {
                          const val = Number(e.target.value);
                          if (val >= 1 && val <= 100 && val !== acc.dailyLimit) {
                            void handlePatchAccount(acc.id, { dailyLimit: val });
                          }
                        }}
                        className="w-14 h-8 rounded bg-[#111214] border border-[#272930] px-1.5 text-center text-[#F4F4F5] tabular-nums"
                      />
                    </label>

                    <button
                      type="button"
                      onClick={() => void handlePatchAccount(acc.id, { warmupEnabled: !acc.warmupEnabled })}
                      className={`h-8 px-2.5 rounded border text-[11px] ${
                        acc.warmupEnabled
                          ? 'bg-[#22C55E]/10 border-[#22C55E]/30 text-[#22C55E]'
                          : 'bg-[#141518] border-[#272930] text-[#8E929B]'
                      }`}
                    >
                      Warmup {acc.warmupEnabled ? `Д${acc.warmupDay}` : 'Off'}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        void handlePatchAccount(acc.id, { status: acc.status === 'active' ? 'paused' : 'active' })
                      }
                      className="h-8 px-2.5 rounded bg-[#141518] border border-[#272930] text-[#E4E4E7] hover:border-[#3A3D45]"
                    >
                      {acc.status === 'active' ? 'Пауза' : 'Включить'}
                    </button>

                    <button
                      type="button"
                      disabled={busy === `test-${acc.id}-conn`}
                      onClick={() => void handleTestAccount(acc.id, false)}
                      className="h-8 px-2.5 rounded bg-[#141518] border border-[#272930] text-[#E4E4E7] hover:border-[#FF7A45]"
                    >
                      {busy === `test-${acc.id}-conn` ? '...' : 'Тест SMTP+IMAP'}
                    </button>

                    <button
                      type="button"
                      disabled={busy === `test-${acc.id}-self`}
                      onClick={() => void handleTestAccount(acc.id, true)}
                      className="h-8 px-2.5 rounded bg-[#141518] border border-[#272930] text-[#A1A5B0] hover:text-white"
                    >
                      {busy === `test-${acc.id}-self` ? '...' : 'Тест себе'}
                    </button>

                    {confirmDeleteAccId === acc.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleDeleteAccount(acc.id)}
                          className="h-8 px-2 rounded bg-[#EF4444] text-white text-[11px] font-medium"
                        >
                          Да
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteAccId(null)}
                          className="h-8 px-2 rounded bg-[#272930] text-[#E4E4E7] text-[11px]"
                        >
                          Нет
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteAccId(acc.id)}
                        className="h-8 w-8 inline-flex items-center justify-center rounded bg-[#141518] border border-[#272930] text-[#737782] hover:text-[#EF4444]"
                        aria-label="Удалить ящик"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: CAMPAIGNS */}
      {tab === 'campaigns' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <section className="xl:col-span-7 rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-4">
              <h2 className="text-sm font-semibold text-[#F4F4F5]">Новая кампания (3-шаговая цепочка)</h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-[11px] text-[#8E929B] space-y-1 sm:col-span-2">
                  <span>Название кампании</span>
                  <input
                    value={campName}
                    onChange={(e) => setCampName(e.target.value)}
                    className="w-full h-9 rounded-lg bg-[#111214] border border-[#272930] px-3 text-xs text-[#F4F4F5]"
                  />
                </label>
                <label className="text-[11px] text-[#8E929B] space-y-1">
                  <span>Город</span>
                  <input
                    value={campFilters.city}
                    onChange={(e) => setCampFilters((p) => ({ ...p, city: e.target.value }))}
                    placeholder="Все города"
                    className="w-full h-9 rounded-lg bg-[#111214] border border-[#272930] px-3 text-xs text-[#F4F4F5]"
                  />
                </label>
                <label className="text-[11px] text-[#8E929B] space-y-1">
                  <span>Категория</span>
                  <select
                    value={campFilters.category}
                    onChange={(e) => setCampFilters((p) => ({ ...p, category: e.target.value }))}
                    className="w-full h-9 rounded-lg bg-[#111214] border border-[#272930] px-2.5 text-xs text-[#F4F4F5]"
                  >
                    <option value="All">Все категории</option>
                    {categories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-[11px] text-[#8E929B] space-y-1">
                  <span>Priority Tier</span>
                  <select
                    value={campFilters.priorityTier}
                    onChange={(e) => setCampFilters((p) => ({ ...p, priorityTier: e.target.value }))}
                    className="w-full h-9 rounded-lg bg-[#111214] border border-[#272930] px-2.5 text-xs text-[#F4F4F5]"
                  >
                    <option value="All">Все (A/B/C)</option>
                    <option value="A">Tier A</option>
                    <option value="B">Tier B</option>
                    <option value="C">Tier C</option>
                  </select>
                </label>
                <label className="text-[11px] text-[#8E929B] space-y-1">
                  <span>Статус сайта</span>
                  <select
                    value={campFilters.websiteStatus}
                    onChange={(e) => setCampFilters((p) => ({ ...p, websiteStatus: e.target.value }))}
                    className="w-full h-9 rounded-lg bg-[#111214] border border-[#272930] px-2.5 text-xs text-[#F4F4F5]"
                  >
                    <option value="All">Любой</option>
                    <option value="confirmed_absent">Без сайта</option>
                    <option value="weak">Слабый сайт</option>
                    <option value="unreachable">Не открывается</option>
                    <option value="verified_ok">Рабочий сайт</option>
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={busy === 'preview-mx'}
                  onClick={() => void handlePreviewRecipients(true)}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#141518] border border-[#272930] hover:border-[#FF7A45] text-xs text-[#E4E4E7]"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#22C55E]" />
                  {busy === 'preview-mx' ? 'Проверяю MX...' : 'Проверить MX и посчитать получателей'}
                </button>
                {recipientPreview && (
                  <span className="text-xs text-[#A1A5B0] tabular-nums">
                    Подходят: <strong className="text-[#22C55E]">{recipientPreview.eligibleCount}</strong> / {recipientPreview.totalCandidates} · Пропущено: {recipientPreview.skippedCount}
                  </span>
                )}
              </div>

              {/* Step editor */}
              <div className="space-y-3 pt-2 border-t border-[#25272D]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex gap-1.5">
                    {steps.map((s, idx) => (
                      <button
                        key={s.stepNumber}
                        type="button"
                        onClick={() => setActiveStepIdx(idx)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                          activeStepIdx === idx ? 'bg-[#FF7A45] text-[#111214]' : 'bg-[#141518] text-[#8E929B] hover:text-white'
                        }`}
                      >
                        Шаг {s.stepNumber} (Д+{s.delayDays})
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={busy === 'polish-ai'}
                    onClick={() => void handlePolishWithAi()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#141518] border border-[#272930] text-[11px] text-[#E4E4E7] hover:border-[#FF7A45]"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#FF7A45]" />
                    {busy === 'polish-ai' ? 'AI...' : 'Улучшить черновик через AI'}
                  </button>
                </div>

                {steps[activeStepIdx] && (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap gap-1.5">
                      {TEMPLATE_VARS.map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() =>
                            setSteps((prev) =>
                              prev.map((s, idx) =>
                                idx === activeStepIdx ? { ...s, bodyTemplate: `${s.bodyTemplate} ${v}` } : s,
                              ),
                            )
                          }
                          className="px-2 py-0.5 rounded bg-[#141518] border border-[#272930] text-[10px] text-[#A1A5B0] hover:text-white font-mono"
                        >
                          {v}
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                      <input
                        value={steps[activeStepIdx].subjectTemplate}
                        onChange={(e) =>
                          setSteps((prev) =>
                            prev.map((s, idx) => (idx === activeStepIdx ? { ...s, subjectTemplate: e.target.value } : s)),
                          )
                        }
                        placeholder="Тема письма"
                        className="sm:col-span-3 h-9 rounded-lg bg-[#111214] border border-[#272930] px-3 text-xs text-[#F4F4F5]"
                      />
                      <label className="flex items-center gap-1.5 text-[11px] text-[#8E929B]">
                        <span>Дней:</span>
                        <input
                          type="number"
                          min={0}
                          max={60}
                          disabled={activeStepIdx === 0}
                          value={steps[activeStepIdx].delayDays}
                          onChange={(e) =>
                            setSteps((prev) =>
                              prev.map((s, idx) =>
                                idx === activeStepIdx ? { ...s, delayDays: Number(e.target.value) } : s,
                              ),
                            )
                          }
                          className="w-16 h-9 rounded-lg bg-[#111214] border border-[#272930] px-2 text-xs text-[#F4F4F5] tabular-nums disabled:opacity-40"
                        />
                      </label>
                    </div>

                    <textarea
                      rows={8}
                      value={steps[activeStepIdx].bodyTemplate}
                      onChange={(e) =>
                        setSteps((prev) =>
                          prev.map((s, idx) => (idx === activeStepIdx ? { ...s, bodyTemplate: e.target.value } : s)),
                        )
                      }
                      className="w-full rounded-lg bg-[#111214] border border-[#272930] p-3 text-xs text-[#F4F4F5] font-mono"
                    />
                  </div>
                )}
              </div>

              {/* Schedule options */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-[#25272D] text-[11px] text-[#8E929B]">
                <label className="space-y-1">
                  <span>Окно с</span>
                  <input
                    type="time"
                    value={campSchedule.sendWindowStart}
                    onChange={(e) => setCampSchedule((p) => ({ ...p, sendWindowStart: e.target.value }))}
                    className="w-full h-8 rounded bg-[#111214] border border-[#272930] px-2 text-xs text-[#F4F4F5]"
                  />
                </label>
                <label className="space-y-1">
                  <span>Окно до</span>
                  <input
                    type="time"
                    value={campSchedule.sendWindowEnd}
                    onChange={(e) => setCampSchedule((p) => ({ ...p, sendWindowEnd: e.target.value }))}
                    className="w-full h-8 rounded bg-[#111214] border border-[#272930] px-2 text-xs text-[#F4F4F5]"
                  />
                </label>
                <label className="space-y-1">
                  <span>Часовой пояс</span>
                  <input
                    value={campSchedule.scheduleTimezone}
                    onChange={(e) => setCampSchedule((p) => ({ ...p, scheduleTimezone: e.target.value }))}
                    className="w-full h-8 rounded bg-[#111214] border border-[#272930] px-2 text-xs text-[#F4F4F5]"
                  />
                </label>
                <label className="space-y-1">
                  <span>Telegram уведомления</span>
                  <select
                    value={campSchedule.notifyTgMode}
                    onChange={(e) =>
                      setCampSchedule((p) => ({ ...p, notifyTgMode: e.target.value as typeof p.notifyTgMode }))
                    }
                    className="w-full h-8 rounded bg-[#111214] border border-[#272930] px-2 text-xs text-[#F4F4F5]"
                  >
                    <option value="digest">Сводка 15 мин</option>
                    <option value="each">Каждое письмо</option>
                    <option value="replies_only">Только ответы</option>
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  disabled={busy === 'start-camp'}
                  onClick={() => void handleCreateAndStartCampaign(true)}
                  className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-[#FF7A45] hover:bg-[#FF8C5D] text-[#111214] text-xs font-semibold disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  {busy === 'start-camp' ? 'Запуск...' : 'Запустить кампанию'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleCreateAndStartCampaign(false)}
                  className="inline-flex items-center gap-2 h-9 px-3.5 rounded-lg bg-[#141518] border border-[#272930] text-xs text-[#E4E4E7]"
                >
                  Сохранить черновик
                </button>
                <label className="flex items-center gap-1.5 text-xs text-[#8E929B]">
                  <input
                    type="checkbox"
                    checked={campSchedule.skipWeekends}
                    onChange={(e) => setCampSchedule((p) => ({ ...p, skipWeekends: e.target.checked }))}
                  />
                  Пропуск выходных
                </label>
              </div>
            </section>

            {/* Live Preview */}
            <section className="xl:col-span-5 rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#F4F4F5]">Живой предпросмотр письма</h2>
                <button
                  type="button"
                  onClick={() => void handlePreviewTemplate()}
                  className="h-8 px-3 rounded-lg bg-[#141518] border border-[#272930] text-xs text-[#E4E4E7] hover:border-[#FF7A45]"
                >
                  Обновить превью
                </button>
              </div>
              {templatePreview ? (
                <div className="rounded-lg bg-[#111214] border border-[#25272D] p-4 space-y-3 text-xs">
                  <div className="text-[11px] text-[#737782]">
                    Пример лида: <span className="text-[#E4E4E7]">{templatePreview.business.name}</span> ({templatePreview.business.city} · {templatePreview.business.category})
                  </div>
                  <div className="font-semibold text-[#F4F4F5] border-b border-[#25272D] pb-2">
                    Тема: {templatePreview.subject}
                  </div>
                  <pre className="whitespace-pre-wrap font-sans text-[#D4D4D8] leading-relaxed">
                    {templatePreview.bodyText}
                  </pre>
                </div>
              ) : (
                <div className="rounded-lg bg-[#111214] border border-dashed border-[#272930] p-6 text-center text-xs text-[#737782]">
                  Нажмите «Обновить превью», чтобы увидеть рендер переменных и spintax на реальной компании из базы.
                </div>
              )}
            </section>
          </div>

          {/* Campaigns List */}
          <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#25272D]">
              <h2 className="text-sm font-semibold text-[#F4F4F5]">Кампании</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#141518] text-[#8E929B] text-left">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Название</th>
                    <th className="py-2.5 px-3 font-medium">Статус</th>
                    <th className="py-2.5 px-3 font-medium">Enrolled</th>
                    <th className="py-2.5 px-3 font-medium">Sent</th>
                    <th className="py-2.5 px-3 font-medium">Opened</th>
                    <th className="py-2.5 px-3 font-medium">Replied</th>
                    <th className="py-2.5 px-3 font-medium">Bounced</th>
                    <th className="py-2.5 px-4 font-medium text-right">Действия</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#25272D]">
                  {campaigns.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-[#737782]">
                        Кампаний пока нет.
                      </td>
                    </tr>
                  ) : (
                    campaigns.map((c) => (
                      <tr key={c.id} className="hover:bg-[#1E2025]">
                        <td className="py-2.5 px-4 text-[#F4F4F5] font-medium">{c.name}</td>
                        <td className="py-2.5 px-3">
                          <span className={`inline-flex px-2 py-0.5 rounded border text-[10px] ${STATUS_BADGE[c.status] || STATUS_BADGE.draft}`}>
                            {c.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 tabular-nums">{c.total_enrolled}</td>
                        <td className="py-2.5 px-3 tabular-nums">{c.sent_count}</td>
                        <td className="py-2.5 px-3 tabular-nums text-[#60A5FA]">{c.opened_count}</td>
                        <td className="py-2.5 px-3 tabular-nums text-[#22C55E]">{c.replied_count}</td>
                        <td className="py-2.5 px-3 tabular-nums text-[#EF4444]">{c.bounced_count}</td>
                        <td className="py-2.5 px-4 text-right space-x-1.5">
                          {c.status === 'draft' && (
                            <button
                              type="button"
                              onClick={() => void handleCampaignAction(c.id, 'start')}
                              className="px-2.5 py-1 rounded bg-[#FF7A45] text-[#111214] text-[11px] font-medium"
                            >
                              Старт
                            </button>
                          )}
                          {c.status === 'running' && (
                            <button
                              type="button"
                              onClick={() => void handleCampaignAction(c.id, 'pause')}
                              className="px-2.5 py-1 rounded bg-[#141518] border border-[#272930] text-[#F59E0B] text-[11px]"
                            >
                              Пауза
                            </button>
                          )}
                          {c.status === 'paused' && (
                            <button
                              type="button"
                              onClick={() => void handleCampaignAction(c.id, 'resume')}
                              className="px-2.5 py-1 rounded bg-[#141518] border border-[#272930] text-[#22C55E] text-[11px]"
                            >
                              Продолжить
                            </button>
                          )}
                          {(c.status === 'running' || c.status === 'paused' || c.status === 'draft') && (
                            <button
                              type="button"
                              onClick={() => void handleCampaignAction(c.id, 'cancel')}
                              className="px-2.5 py-1 rounded bg-[#141518] border border-[#272930] text-[#EF4444] text-[11px] inline-flex items-center gap-1"
                            >
                              <Square className="w-2.5 h-2.5" /> Стоп
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB 4: UNIFIED INBOX */}
      {tab === 'inbox' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={replyClassFilter}
              onChange={(e) => setReplyClassFilter(e.target.value)}
              className="h-9 rounded-lg bg-[#1A1B1F] border border-[#272930] px-3 text-xs text-[#F4F4F5]"
            >
              <option value="human_reply">Ответы людей</option>
              <option value="opt_out">Отписки</option>
              <option value="auto_reply">Автоответы (OOO)</option>
              <option value="bounce">Bounces</option>
              <option value="unmatched">Не сопоставленные</option>
              <option value="all">Все входящие</option>
            </select>
            <select
              value={replyIntentFilter}
              onChange={(e) => setReplyIntentFilter(e.target.value)}
              className="h-9 rounded-lg bg-[#1A1B1F] border border-[#272930] px-3 text-xs text-[#F4F4F5]"
            >
              <option value="all">Любой intent</option>
              <option value="interested">Интерес</option>
              <option value="question">Вопросы</option>
              <option value="referral">Перенаправления</option>
              <option value="not_interested">Отказы</option>
            </select>
            <label className="inline-flex items-center gap-1.5 text-xs text-[#A1A5B0] px-2">
              <input
                type="checkbox"
                checked={replyUnhandledOnly}
                onChange={(e) => setReplyUnhandledOnly(e.target.checked)}
              />
              Только необработанные
            </label>
            <input
              value={replySearch}
              onChange={(e) => setReplySearch(e.target.value)}
              placeholder="Поиск по email, теме, компании..."
              className="h-9 rounded-lg bg-[#1A1B1F] border border-[#272930] px-3 text-xs text-[#F4F4F5] min-w-[220px]"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-5 rounded-xl bg-[#1A1B1F] border border-[#25272D] divide-y divide-[#25272D] max-h-[600px] overflow-y-auto">
              {replies.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#737782]">
                  Ответов по выбранным фильтрам пока нет. Нажмите «Проверить входящие сейчас».
                </div>
              ) : (
                replies.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedReplyId(r.id)}
                    className={`w-full text-left p-4 transition-colors ${
                      selectedReply?.id === r.id ? 'bg-[#26282E]' : 'hover:bg-[#1E2025]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#F4F4F5] truncate">
                        {r.business_name || r.from_name || r.from_email}
                      </span>
                      <span className="text-[10px] text-[#737782] shrink-0">{fmtTime(r.received_at)}</span>
                    </div>
                    <div className="text-[11px] text-[#FF7A45] truncate mt-0.5">{r.subject}</div>
                    <div className="text-[11px] text-[#8E929B] line-clamp-2 mt-1">{r.snippet}</div>
                    <div className="flex items-center gap-1.5 mt-2">
                      <span className="px-1.5 py-0.5 rounded bg-[#141518] border border-[#272930] text-[10px] text-[#A1A5B0]">
                        {r.intent}
                      </span>
                      <span className="text-[10px] text-[#737782] truncate">на {r.account_email}</span>
                      {r.is_handled === 0 && (
                        <span className="ml-auto w-2 h-2 rounded-full bg-[#FF7A45]" title="Необработано" />
                      )}
                    </div>
                  </button>
                ))
              )}
            </div>

            <div className="lg:col-span-7 rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-4">
              {selectedReply ? (
                <>
                  <div className="border-b border-[#25272D] pb-3 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[#F4F4F5]">{selectedReply.subject}</h3>
                      <span className={`px-2 py-0.5 rounded border text-[10px] ${STATUS_BADGE[selectedReply.classification === 'human_reply' ? 'replied' : 'draft']}`}>
                        {selectedReply.classification} · {selectedReply.intent}
                      </span>
                    </div>
                    <div className="text-xs text-[#8E929B]">
                      От: <span className="text-[#E4E4E7]">{selectedReply.from_name} &lt;{selectedReply.from_email}&gt;</span> · На ящик: <span className="text-[#E4E4E7]">{selectedReply.account_email}</span>
                    </div>
                    {selectedReply.business_name && (
                      <div className="text-[11px] text-[#A1A5B0]">
                        Компания: {selectedReply.business_name} ({selectedReply.business_city || '—'}) · Score {selectedReply.business_lead_score ?? '—'} · CRM: {selectedReply.crm_stage || '—'}
                      </div>
                    )}
                  </div>

                  {selectedReply.ai_summary && (
                    <div className="rounded-lg bg-[#141518] border border-[#272930] p-3 text-xs text-[#D4D4D8]">
                      <span className="text-[#FF7A45] font-medium">AI-резюме:</span> {selectedReply.ai_summary}
                    </div>
                  )}

                  <pre className="rounded-lg bg-[#111214] border border-[#25272D] p-4 text-xs text-[#E4E4E7] whitespace-pre-wrap font-sans max-h-60 overflow-y-auto">
                    {selectedReply.full_text || selectedReply.snippet}
                  </pre>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void handleReplyAction(selectedReply.id, { crm_stage: 'Negotiation', is_handled: true }, 'Переведено в переговоры')
                      }
                      className="h-8 px-3 rounded-lg bg-[#FF7A45]/15 border border-[#FF7A45]/30 text-[#FF7A45] text-xs font-medium"
                    >
                      В переговоры
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleReplyAction(selectedReply.id, { crm_stage: 'Won', is_handled: true }, 'Отмечено как сделка (Won)')
                      }
                      className="h-8 px-3 rounded-lg bg-[#22C55E]/15 border border-[#22C55E]/30 text-[#22C55E] text-xs font-medium"
                    >
                      Сделка (Won)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleReplyAction(selectedReply.id, { crm_stage: 'Lost', is_handled: true }, 'Отмечено как отказ (Lost)')
                      }
                      className="h-8 px-3 rounded-lg bg-[#272930] text-[#E4E4E7] text-xs"
                    >
                      Отказ (Lost)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleReplyAction(selectedReply.id, { add_to_stop_list: true, crm_stage: 'Archived' }, 'Добавлено в стоп-лист')
                      }
                      className="h-8 px-3 rounded-lg bg-[#EF4444]/15 border border-[#EF4444]/30 text-[#EF4444] text-xs"
                    >
                      Стоп-лист
                    </button>
                  </div>

                  <div className="pt-2 border-t border-[#25272D] space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-[#E4E4E7]">Ответить в ту же ветку с {selectedReply.account_email}</span>
                      <button
                        type="button"
                        disabled={busy === 'draft-reply'}
                        onClick={() => void handleDraftReplyAi()}
                        className="inline-flex items-center gap-1.5 text-[11px] text-[#FF7A45] hover:underline"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        {busy === 'draft-reply' ? 'Генерация...' : 'Сгенерировать черновик AI'}
                      </button>
                    </div>
                    <textarea
                      rows={4}
                      value={replyBodyText}
                      onChange={(e) => setReplyBodyText(e.target.value)}
                      placeholder="Введите ваш ответ..."
                      className="w-full rounded-lg bg-[#111214] border border-[#272930] p-3 text-xs text-[#F4F4F5]"
                    />
                    <button
                      type="button"
                      disabled={busy === 'send-reply' || !replyBodyText.trim()}
                      onClick={() => void handleSendReply()}
                      className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-[#FF7A45] hover:bg-[#FF8C5D] text-[#111214] text-xs font-semibold disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {busy === 'send-reply' ? 'Отправка...' : 'Отправить ответ'}
                    </button>
                  </div>
                </>
              ) : (
                <div className="p-10 text-center text-xs text-[#737782]">Выберите сообщение слева, чтобы прочитать и ответить.</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: LOG & SETTINGS */}
      {tab === 'log' && (
        <div className="space-y-5">
          {/* Messages Log */}
          <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#25272D] flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-[#F4F4F5]">Журнал отправок ({messagesTotal})</h2>
                <select
                  value={msgStatusFilter}
                  onChange={(e) => setMsgStatusFilter(e.target.value)}
                  className="h-8 rounded bg-[#141518] border border-[#272930] px-2 text-xs text-[#F4F4F5]"
                >
                  <option value="all">Все статусы</option>
                  <option value="sent">sent</option>
                  <option value="opened">opened</option>
                  <option value="replied">replied</option>
                  <option value="bounced">bounced</option>
                  <option value="failed">failed</option>
                  <option value="cancelled">cancelled</option>
                </select>
                <input
                  value={msgSearch}
                  onChange={(e) => setMsgSearch(e.target.value)}
                  placeholder="Поиск..."
                  className="h-8 rounded bg-[#141518] border border-[#272930] px-2.5 text-xs text-[#F4F4F5]"
                />
              </div>
              <a
                href={`/api/outreach/messages/export.csv?status=${encodeURIComponent(msgStatusFilter)}`}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#141518] border border-[#272930] text-xs text-[#E4E4E7] hover:border-[#FF7A45]"
              >
                <Download className="w-3.5 h-3.5" /> Скачать CSV
              </a>
            </div>
            <div className="overflow-x-auto max-h-80">
              <table className="w-full text-xs">
                <thead className="bg-[#141518] text-[#8E929B] text-left">
                  <tr>
                    <th className="py-2 px-4">Кому</th>
                    <th className="py-2 px-3">Компания</th>
                    <th className="py-2 px-3">С ящика</th>
                    <th className="py-2 px-3">Шаг</th>
                    <th className="py-2 px-3">Тема</th>
                    <th className="py-2 px-3">Статус</th>
                    <th className="py-2 px-3">Время</th>
                    <th className="py-2 px-4">Ошибка</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#25272D]">
                  {messages.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-6 text-center text-[#737782]">
                        Писем пока нет.
                      </td>
                    </tr>
                  ) : (
                    messages.map((m) => (
                      <tr key={m.id} className="hover:bg-[#1E2025]">
                        <td className="py-2 px-4 text-[#F4F4F5]">{m.to_email}</td>
                        <td className="py-2 px-3 text-[#A1A5B0]">{m.business_name || '—'}</td>
                        <td className="py-2 px-3 text-[#A1A5B0]">{m.from_email}</td>
                        <td className="py-2 px-3 tabular-nums">{m.step_number}</td>
                        <td className="py-2 px-3 max-w-[200px] truncate">{m.subject}</td>
                        <td className="py-2 px-3">
                          <span className={`px-2 py-0.5 rounded border text-[10px] ${STATUS_BADGE[m.status] || STATUS_BADGE.draft}`}>
                            {m.status}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-[#737782] tabular-nums">{fmtTime(m.sent_at || m.created_at)}</td>
                        <td className="py-2 px-4 text-[#EF4444] max-w-[180px] truncate">{m.error_message || '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Stop List */}
            <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-3">
              <h2 className="text-sm font-semibold text-[#F4F4F5]">Стоп-лист ({stopList.length})</h2>
              <form onSubmit={handleAddStopList} className="flex flex-wrap items-center gap-2">
                <input
                  type="email"
                  value={stopEmailInput}
                  onChange={(e) => setStopEmailInput(e.target.value)}
                  placeholder="client@company.by"
                  className="flex-1 min-w-[180px] h-9 rounded-lg bg-[#111214] border border-[#272930] px-3 text-xs text-[#F4F4F5]"
                />
                <label className="flex items-center gap-1.5 text-[11px] text-[#8E929B]">
                  <input
                    type="checkbox"
                    checked={stopBlockDomain}
                    onChange={(e) => setStopBlockDomain(e.target.checked)}
                  />
                  весь домен
                </label>
                <button type="submit" className="h-9 px-3 rounded-lg bg-[#FF7A45] text-[#111214] text-xs font-semibold">
                  Добавить
                </button>
              </form>
              <div className="max-h-56 overflow-y-auto divide-y divide-[#25272D]">
                {stopList.map((item) => (
                  <div key={item.email} className="py-2 flex items-center justify-between text-xs gap-2">
                    <div>
                      <span className="text-[#F4F4F5]">{item.email}</span>
                      {item.domain && <span className="text-[#737782] ml-2">(домен: {item.domain})</span>}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-[#141518] border border-[#272930] text-[10px] text-[#A1A5B0]">
                        {item.reason}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleDeleteStopList(item.email)}
                        className="text-[#737782] hover:text-[#EF4444]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* IMAP / Tracking / Telegram Settings */}
            <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#F4F4F5]">IMAP, Tracking и Telegram</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('settings')}
                  className="text-[11px] text-[#FF7A45] hover:underline"
                >
                  Настроить Telegram Token →
                </button>
              </div>
              {settingsDraft && (
                <div className="space-y-3 text-xs">
                  <div className="grid grid-cols-2 gap-3">
                    <label className="text-[11px] text-[#8E929B] space-y-1">
                      <span>Интервал опроса IMAP (мин)</span>
                      <input
                        type="number"
                        min={2}
                        max={30}
                        value={settingsDraft.imapPollMinutes}
                        onChange={(e) =>
                          setSettingsDraft((p) => (p ? { ...p, imapPollMinutes: Number(e.target.value) } : p))
                        }
                        className="w-full h-9 rounded-lg bg-[#111214] border border-[#272930] px-2.5 text-xs text-[#F4F4F5]"
                      />
                    </label>
                    <label className="text-[11px] text-[#8E929B] space-y-1">
                      <span>Ежедневная сводка TG (HH:MM)</span>
                      <input
                        type="time"
                        value={settingsDraft.dailySummaryTime}
                        onChange={(e) =>
                          setSettingsDraft((p) => (p ? { ...p, dailySummaryTime: e.target.value } : p))
                        }
                        className="w-full h-9 rounded-lg bg-[#111214] border border-[#272930] px-2.5 text-xs text-[#F4F4F5]"
                      />
                    </label>
                  </div>

                  <label className="block text-[11px] text-[#8E929B] space-y-1">
                    <span>Tracking Base URL (публичный HTTPS для Open Tracking)</span>
                    <input
                      value={settingsDraft.trackingBaseUrl}
                      onChange={(e) =>
                        setSettingsDraft((p) => (p ? { ...p, trackingBaseUrl: e.target.value } : p))
                      }
                      placeholder="https://track.mydomain.com"
                      className="w-full h-9 rounded-lg bg-[#111214] border border-[#272930] px-2.5 text-xs text-[#F4F4F5]"
                    />
                  </label>
                  {settingsDraft.trackingWarning && (
                    <div className="text-[11px] text-[#F59E0B]">{settingsDraft.trackingWarning}</div>
                  )}

                  <div className="grid grid-cols-2 gap-3">
                    <label className="text-[11px] text-[#8E929B] space-y-1">
                      <span>Имя отправителя по умолчанию</span>
                      <input
                        value={settingsDraft.defaultSenderName}
                        onChange={(e) =>
                          setSettingsDraft((p) => (p ? { ...p, defaultSenderName: e.target.value } : p))
                        }
                        className="w-full h-9 rounded-lg bg-[#111214] border border-[#272930] px-2.5 text-xs text-[#F4F4F5]"
                      />
                    </label>
                    <label className="text-[11px] text-[#8E929B] space-y-1">
                      <span>Контакт / подпись</span>
                      <input
                        value={settingsDraft.defaultSenderContact}
                        onChange={(e) =>
                          setSettingsDraft((p) => (p ? { ...p, defaultSenderContact: e.target.value } : p))
                        }
                        placeholder="@telegram / +375..."
                        className="w-full h-9 rounded-lg bg-[#111214] border border-[#272930] px-2.5 text-xs text-[#F4F4F5]"
                      />
                    </label>
                  </div>

                  <label className="flex items-center gap-2 text-[#A1A5B0]">
                    <input
                      type="checkbox"
                      checked={settingsDraft.notifyOnOpen}
                      onChange={(e) =>
                        setSettingsDraft((p) => (p ? { ...p, notifyOnOpen: e.target.checked } : p))
                      }
                    />
                    Уведомлять в Telegram при первом открытии письма
                  </label>

                  <div className="text-[11px] text-[#737782]">
                    Telegram Command Center: {settingsDraft.telegramConfigured ? 'настроен (команды /status, /pause, /resume и кнопки)' : 'не настроен (добавьте TELEGRAM_BOT_TOKEN и TELEGRAM_CHAT_ID в Settings)'}
                  </div>

                  <button
                    type="button"
                    disabled={busy === 'save-settings'}
                    onClick={() => void handleSaveSettings()}
                    className="h-9 px-4 rounded-lg bg-[#FF7A45] hover:bg-[#FF8C5D] text-[#111214] text-xs font-semibold"
                  >
                    {busy === 'save-settings' ? 'Сохранение...' : 'Сохранить настройки'}
                  </button>
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
};
