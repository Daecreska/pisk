import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Database,
  FileText,
  Globe,
  History,
  Layers,
  Loader2,
  MapPin,
  MessageSquare,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Square,
  Terminal,
  Upload,
  X,
} from 'lucide-react';
import type {
  ChatArchivePreviewPayload,
  EngineRuntimeDiagnostics,
  EngineSourceAvailability,
  EngineSourceJobRecord,
  GeoPlatform,
  SavedPreset,
  SearchBatchRecord,
  SearchJobStatus,
  SourceId,
} from '../types/dashboard';

export const DEFAULT_BUSINESS_CATEGORIES = [
  'Барбершопы',
  'Салоны красоты',
  'Стоматологии',
  'Автосервисы',
  'Автомойки',
  'Химчистки',
  'Рестораны',
  'Кафе',
  'Фитнес-клубы',
  'Строительные компании',
  'Мебельные мастерские',
  'Гостиницы',
  'Магазины',
  'Юридические компании',
  'Недвижимость',
  'Частные медицинские центры',
  'Ветеринарные клиники',
  'Образовательные центры',
  'Другие категории',
] as const;

export const ACTIVE_SEARCH_SOURCES: Array<{ id: Exclude<SourceId, 'chat_import'>; label: string; short: string }> = [
  { id: 'openstreetmap', label: 'OpenStreetMap', short: 'Zero-Config (без ключей)' },
  { id: 'google_maps', label: 'Google Maps', short: 'Places / Maps' },
  { id: '2gis', label: '2GIS', short: 'Catalog / Geo' },
  { id: 'yandex_maps', label: 'Yandex Maps', short: 'Geosearch' },
  { id: 'avito', label: 'Avito', short: 'B2B / Services' },
  { id: 'vk', label: 'VK Communities', short: 'VK API Groups' },
];

export const QUICK_CITIES_PRESETS = ['Гомель', 'Минск', 'Брест', 'Могилёв', 'Витебск', 'Москва', 'Санкт-Петербург'];
export const QUICK_COUNTRY_PRESETS = ['Belarus', 'Russia', 'Kazakhstan', 'Poland', 'Germany'];

export const JOB_STATUS_LABELS: Record<SearchJobStatus, string> = {
  initializing: 'Initializing',
  connecting: 'Connecting',
  waiting_extension: 'Waiting for Extension',
  collecting: 'Collecting Leads',
  enriching: 'Enriching Contacts',
  importing: 'Importing to SQLite',
  post_processing: 'Audit / AI Analysis',
  completed: 'Completed',
  partially_completed: 'Partially Completed',
  failed: 'Failed',
  cancelled_waiting: 'Stopped Waiting',
};

export interface SearchPrefill {
  city: string;
  categories: string[];
  platform: GeoPlatform;
  limit: number;
}

export interface BatchCreateInput {
  countries: string[];
  cities: string[];
  categories: string[];
  sources: SourceId[];
  perSourceLimit: number;
  totalLimit: number | null;
  maxConcurrency: number;
  options: {
    enrichMissingContacts: boolean;
    runWebsiteAudit: boolean;
    runAiAnalysis: boolean;
    updateLeadScores: boolean;
  };
}

interface SearchCompaniesViewProps {
  presets: { regions: SavedPreset[]; categories: SavedPreset[] };
  engineSources: EngineSourceAvailability[];
  engineDiagnostics: EngineRuntimeDiagnostics | null;
  batches: SearchBatchRecord[];
  engineJobs: EngineSourceJobRecord[];
  prefill: SearchPrefill | null;
  onClearPrefill: () => void;
  onCreateBatch: (payload: BatchCreateInput) => Promise<{ batchId: string; totalJobs: number }>;
  onPauseBatch: (batchId: string) => Promise<void>;
  onResumeBatch: (batchId: string) => Promise<void>;
  onCancelBatch: (batchId: string) => Promise<void>;
  onRetryBatch: (batchId: string) => Promise<void>;
  onRefreshSources: (forceRefresh?: boolean) => Promise<void>;
  onSavePreset: (kind: 'region' | 'category', label: string) => Promise<void>;
  onDeletePreset: (id: number) => Promise<void>;
  onChatArchiveImported: () => Promise<void>;
  onOpenLeads: () => void;
}

type SearchTab = 'quick' | 'batch' | 'sources' | 'running' | 'history';

const ACTIVE_ENGINE_JOB_STATUSES = new Set([
  'queued',
  'initializing',
  'connecting',
  'collecting',
  'importing',
  'post_processing',
]);

function safeParseJsonArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function statusBadgeStyle(status: string): string {
  switch (status) {
    case 'connected':
    case 'completed':
      return 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/30';
    case 'partially_completed':
    case 'not_verified':
    case 'paused':
    case 'interrupted':
      return 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/30';
    case 'failed':
    case 'disconnected':
    case 'cancelled':
      return 'bg-[#EF4444]/15 text-[#EF4444] border-[#EF4444]/30';
    default:
      return 'bg-[#FF7A45]/15 text-[#FF7A45] border-[#FF7A45]/30';
  }
}

function formatDuration(ms: number | null): string {
  if (!ms || ms < 0) return '—';
  if (ms < 1000) return `${ms}ms`;
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${min}m ${rem}s`;
}

export const SearchCompaniesView: React.FC<SearchCompaniesViewProps> = ({
  presets,
  engineSources,
  engineDiagnostics,
  batches,
  engineJobs,
  prefill,
  onClearPrefill,
  onCreateBatch,
  onPauseBatch,
  onResumeBatch,
  onCancelBatch,
  onRetryBatch,
  onRefreshSources,
  onSavePreset,
  onDeletePreset,
  onChatArchiveImported,
  onOpenLeads,
}) => {
  const [activeTab, setActiveTab] = useState<SearchTab>('quick');

  // Quick search state
  const [quickCity, setQuickCity] = useState(prefill?.city ?? '');
  const [quickCountry, setQuickCountry] = useState('');
  const [quickCategories, setQuickCategories] = useState<string[]>(prefill?.categories ?? []);
  const [quickSources, setQuickSources] = useState<SourceId[]>(['openstreetmap']);
  const [quickLimit, setQuickLimit] = useState<number>(prefill?.limit ?? 30);

  // Batch search state
  const [batchCountries, setBatchCountries] = useState<string[]>([]);
  const [batchCountryInput, setBatchCountryInput] = useState('');
  const [batchCities, setBatchCities] = useState<string[]>(['Гомель', 'Минск']);
  const [batchCityInput, setBatchCityInput] = useState('');
  const [batchCategories, setBatchCategories] = useState<string[]>(['Барбершопы']);
  const [batchSources, setBatchSources] = useState<SourceId[]>(['openstreetmap']);
  const [batchPerSourceLimit, setBatchPerSourceLimit] = useState<number>(30);
  const [batchTotalLimit, setBatchTotalLimit] = useState<string>('');
  const [batchConcurrency, setBatchConcurrency] = useState<number>(2);

  // Shared category filter / custom category input
  const [categorySearch, setCategorySearch] = useState('');
  const [customCategoryInput, setCustomCategoryInput] = useState('');

  // Post-processing options
  const [enrichMissingContacts, setEnrichMissingContacts] = useState(true);
  const [runWebsiteAudit, setRunWebsiteAudit] = useState(true);
  const [runAiAnalysis, setRunAiAnalysis] = useState(false);
  const [updateLeadScores, setUpdateLeadScores] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [refreshingSources, setRefreshingSources] = useState(false);

  // Running / History inspection
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [expandedJobId, setExpandedJobId] = useState<number | null>(null);
  const [jobLogsCache, setJobLogsCache] = useState<
    Record<number, { logs: string[]; errors: Array<{ error_code: string; message: string; occurred_at: string }> }>
  >({});

  // Chat Miner Archive import state
  const [chatFilename, setChatFilename] = useState('');
  const [chatContent, setChatContent] = useState('');
  const [chatPlatform, setChatPlatform] = useState<'auto' | 'whatsapp' | 'telegram' | 'signal' | 'facebook' | 'instagram'>('auto');
  const [chatDefaultCity, setChatDefaultCity] = useState('');
  const [chatDefaultCategory, setChatDefaultCategory] = useState('');
  const [chatPreview, setChatPreview] = useState<ChatArchivePreviewPayload | null>(null);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatMessage, setChatMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  useEffect(() => {
    if (prefill) {
      setQuickCity(prefill.city);
      setQuickCategories(prefill.categories);
      const mappedSource: SourceId = prefill.platform === 'gis' ? '2gis' : prefill.platform;
      setQuickSources([mappedSource]);
      setQuickLimit(prefill.limit || 30);
      setActiveTab('quick');
      onClearPrefill();
    }
  }, [prefill, onClearPrefill]);

  const sourceMap = useMemo(() => {
    const map = new Map<SourceId, EngineSourceAvailability>();
    for (const s of engineSources) map.set(s.source, s);
    return map;
  }, [engineSources]);

  const allCategories = useMemo(() => {
    const merged = [...DEFAULT_BUSINESS_CATEGORIES, ...presets.categories.map((c) => c.label)];
    const unique = Array.from(new Set(merged));
    const q = categorySearch.trim().toLowerCase();
    if (!q) return unique;
    return unique.filter((cat) => cat.toLowerCase().includes(q));
  }, [presets.categories, categorySearch]);

  const activeJobsCount = useMemo(
    () => engineJobs.filter((j) => ACTIVE_ENGINE_JOB_STATUSES.has(j.status)).length,
    [engineJobs],
  );

  const effectiveBatchId = selectedBatchId ?? batches[0]?.batch_id ?? null;

  const visibleRunningJobs = useMemo(() => {
    if (!effectiveBatchId) return engineJobs.slice(0, 40);
    return engineJobs.filter((j) => j.batch_id === effectiveBatchId);
  }, [engineJobs, effectiveBatchId]);

  const toggleItem = <T extends string>(list: T[], val: T, setter: React.Dispatch<React.SetStateAction<T[]>>) => {
    setter(list.includes(val) ? list.filter((item) => item !== val) : [...list, val]);
  };

  const handleAddCustomCategory = async (saveToSqlite: boolean, target: 'quick' | 'batch') => {
    const trimmed = customCategoryInput.trim();
    if (!trimmed) return;
    if (target === 'quick') {
      if (!quickCategories.includes(trimmed)) setQuickCategories((p) => [...p, trimmed]);
    } else {
      if (!batchCategories.includes(trimmed)) setBatchCategories((p) => [...p, trimmed]);
    }
    if (saveToSqlite) {
      await onSavePreset('category', trimmed);
    }
    setCustomCategoryInput('');
  };

  const handleQuickSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!quickCity.trim()) {
      setFormError('Укажите город или регион.');
      return;
    }
    if (quickCategories.length === 0) {
      setFormError('Выберите хотя бы одну категорию бизнеса.');
      return;
    }
    if (quickSources.length === 0) {
      setFormError('Выберите хотя бы один источник данных.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await onCreateBatch({
        countries: quickCountry.trim() ? [quickCountry.trim()] : [],
        cities: [quickCity.trim()],
        categories: quickCategories,
        sources: quickSources,
        perSourceLimit: quickLimit,
        totalLimit: null,
        maxConcurrency: Math.min(quickSources.length, 3),
        options: {
          enrichMissingContacts,
          runWebsiteAudit,
          runAiAnalysis,
          updateLeadScores,
        },
      });
      setSelectedBatchId(res.batchId);
      setActiveTab('running');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Не удалось запустить сбор.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (batchCities.length === 0) {
      setFormError('Добавьте хотя бы один город для пакетного поиска.');
      return;
    }
    if (batchCategories.length === 0) {
      setFormError('Выберите хотя бы одну категорию.');
      return;
    }
    if (batchSources.length === 0) {
      setFormError('Выберите хотя бы один источник.');
      return;
    }
    const parsedTotal = batchTotalLimit.trim() ? Number(batchTotalLimit) : null;
    if (parsedTotal !== null && (!Number.isFinite(parsedTotal) || parsedTotal <= 0)) {
      setFormError('Общий лимит должен быть положительным числом.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await onCreateBatch({
        countries: batchCountries,
        cities: batchCities,
        categories: batchCategories,
        sources: batchSources,
        perSourceLimit: batchPerSourceLimit,
        totalLimit: parsedTotal,
        maxConcurrency: batchConcurrency,
        options: {
          enrichMissingContacts,
          runWebsiteAudit,
          runAiAnalysis,
          updateLeadScores,
        },
      });
      setSelectedBatchId(res.batchId);
      setActiveTab('running');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Ошибка запуска батча.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleInspectJobLogs = async (jobId: number) => {
    if (expandedJobId === jobId) {
      setExpandedJobId(null);
      return;
    }
    setExpandedJobId(jobId);
    try {
      const res = await fetch(`/api/engine/jobs/${jobId}`);
      if (!res.ok) return;
      const data = (await res.json()) as {
        runs?: Array<{ logs_json?: string }>;
        errors?: Array<{ error_code: string; message: string; occurred_at: string }>;
      };
      const logs = data.runs?.[0]?.logs_json ? safeParseJsonArray(data.runs[0].logs_json) : [];
      setJobLogsCache((prev) => ({
        ...prev,
        [jobId]: { logs, errors: data.errors ?? [] },
      }));
    } catch {
      // ignore transient log fetch error
    }
  };

  const handleChatFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setChatFilename(file.name);
    const text = await file.text();
    setChatContent(text);
    setChatPreview(null);
    setChatMessage(null);
  };

  const handlePreviewChatArchive = async () => {
    if (!chatFilename || !chatContent) {
      setChatMessage({ type: 'error', text: 'Выберите экспортированный файл чата (.txt или .json).' });
      return;
    }
    setChatBusy(true);
    setChatMessage(null);
    try {
      const res = await fetch('/api/chat-import/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: chatFilename,
          content: chatContent,
          platform: chatPlatform,
          defaultCity: chatDefaultCity.trim() || undefined,
          defaultCategory: chatDefaultCategory.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Не удалось разобрать архив чата.');
      setChatPreview(data);
    } catch (err) {
      setChatMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Ошибка разбора файла.',
      });
    } finally {
      setChatBusy(false);
    }
  };

  const handleCommitChatArchive = async () => {
    if (!chatFilename || !chatContent) return;
    setChatBusy(true);
    setChatMessage(null);
    try {
      const res = await fetch('/api/chat-import/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: chatFilename,
          content: chatContent,
          platform: chatPlatform,
          defaultCity: chatDefaultCity.trim() || undefined,
          defaultCategory: chatDefaultCategory.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Ошибка импорта архива чата.');
      setChatMessage({
        type: 'success',
        text: `Импортировано новых лидов: ${data.imported}, объединено дубликатов: ${data.duplicates} (${data.platform}).`,
      });
      await onChatArchiveImported();
    } catch (err) {
      setChatMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Ошибка импорта.',
      });
    } finally {
      setChatBusy(false);
    }
  };

  const renderCategorySelector = (selected: string[], setter: React.Dispatch<React.SetStateAction<string[]>>, target: 'quick' | 'batch') => (
    <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-[#F4F4F5]">
            Категории бизнеса ({selected.length} выбрано)
          </h2>
          <p className="text-[11px] text-[#8E929B]">
            Выберите ниши или добавьте собственный поисковый запрос.
          </p>
        </div>
        {selected.length > 0 && (
          <button
            type="button"
            onClick={() => setter([])}
            className="text-[11px] text-[#8E929B] hover:text-white"
          >
            Очистить выбор
          </button>
        )}
      </div>

      <div className="relative">
        <Search className="w-3.5 h-3.5 text-[#737782] absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="search"
          aria-label="Поиск по каталогу категорий"
          value={categorySearch}
          onChange={(e) => setCategorySearch(e.target.value)}
          placeholder="Поиск по каталогу категорий..."
          className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] pl-8 pr-3 text-xs text-[#F4F4F5] placeholder:text-[#6B6F79] focus:outline-none focus:border-[#FF7A45]"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 max-h-[240px] overflow-y-auto pr-1">
        {allCategories.map((cat) => {
          const isChecked = selected.includes(cat);
          const savedPreset = presets.categories.find((p) => p.label === cat);
          return (
            <div
              key={cat}
              className={`flex items-center justify-between gap-1.5 rounded-lg border px-2.5 py-2 text-xs transition-colors ${
                isChecked
                  ? 'bg-[#FF7A45]/15 border-[#FF7A45] text-[#F4F4F5]'
                  : 'bg-[#141518] border-[#262830] text-[#A1A5B0] hover:border-[#373A45] hover:text-[#E4E4E7]'
              }`}
            >
              <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isChecked}
                  onChange={() => toggleItem(selected, cat, setter)}
                  className="rounded border-[#383B45] bg-[#141518] accent-[#FF7A45]"
                />
                <span className="truncate">{cat}</span>
              </label>
              {savedPreset && (
                <button
                  type="button"
                  onClick={() => onDeletePreset(savedPreset.id)}
                  aria-label={`Remove saved category ${cat}`}
                  className="text-[#737782] hover:text-[#EF4444] shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className="pt-2 border-t border-[#25272D] flex flex-wrap items-center gap-2">
        <input
          type="text"
          aria-label="Собственная ниша"
          value={customCategoryInput}
          onChange={(e) => setCustomCategoryInput(e.target.value)}
          placeholder="Ввести собственную нишу (например: Детейлинг)..."
          className="flex-1 min-w-[180px] h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5]"
        />
        <button
          type="button"
          disabled={!customCategoryInput.trim()}
          onClick={() => void handleAddCustomCategory(false, target)}
          className="inline-flex items-center gap-1 h-9 px-3 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#E4E4E7] disabled:opacity-40"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Добавить</span>
        </button>
        <button
          type="button"
          disabled={!customCategoryInput.trim()}
          onClick={() => void handleAddCustomCategory(true, target)}
          className="inline-flex items-center gap-1 h-9 px-3 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#FF7A45] disabled:opacity-40"
        >
          <BookmarkPlus className="w-3.5 h-3.5" />
          <span>Сохранить</span>
        </button>
      </div>
    </section>
  );

  const renderSourceSelector = (selected: SourceId[], setter: React.Dispatch<React.SetStateAction<SourceId[]>>) => (
    <div>
      <div className="flex items-center justify-between mb-2">
        <div className="text-sm font-semibold text-[#F4F4F5]">Источники данных ({selected.length})</div>
        <button
          type="button"
          onClick={() => setActiveTab('sources')}
          className="text-[11px] text-[#FF7A45] hover:underline"
        >
          Настройка и статусы →
        </button>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {ACTIVE_SEARCH_SOURCES.map((src) => {
          const checked = selected.includes(src.id);
          const avail = sourceMap.get(src.id);
          const statusLabel =
            avail?.status === 'connected'
              ? 'Connected'
              : avail?.status === 'disconnected'
                ? 'Disconnected'
                : 'Not Verified';
          return (
            <label
              key={src.id}
              className={`flex items-start justify-between gap-2 rounded-lg border px-3 py-2.5 cursor-pointer transition-colors ${
                checked
                  ? 'bg-[#FF7A45]/12 border-[#FF7A45] text-[#F4F4F5]'
                  : 'bg-[#141518] border-[#262830] text-[#A1A5B0] hover:border-[#373A45]'
              }`}
            >
              <div className="flex items-start gap-2 min-w-0">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleItem(selected, src.id, setter)}
                  className="mt-0.5 rounded accent-[#FF7A45]"
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">{src.label}</div>
                  <div className="text-[10px] text-[#737782] truncate">{avail?.mode ?? src.short}</div>
                </div>
              </div>
              <span
                className={`shrink-0 px-1.5 py-0.5 rounded border text-[10px] font-medium ${statusBadgeStyle(
                  avail?.status ?? 'not_verified',
                )}`}
              >
                {statusLabel}
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );

  const renderPostProcessingSwitches = () => (
    <div className="pt-2 border-t border-[#25272D] space-y-2">
      <div className="text-xs font-semibold text-[#E4E4E7]">Постобработка после сбора</div>
      {[
        {
          label: 'Enrich Missing Contacts',
          desc: 'Извлечение email и телефонов с публичных сайтов (SSRF-protected)',
          checked: enrichMissingContacts,
          onChange: setEnrichMissingContacts,
        },
        {
          label: 'Run Website Audit',
          desc: 'HTTP/HTML проверка новых сайтов и расчёт Weak Websites',
          checked: runWebsiteAudit,
          onChange: setRunWebsiteAudit,
        },
        {
          label: 'Run AI Analysis',
          desc: 'AI-анализ новых лидов через Gemini / Groq (до 10 на задание)',
          checked: runAiAnalysis,
          onChange: (val: boolean) => {
            setRunAiAnalysis(val);
            if (!val) setUpdateLeadScores(false);
          },
        },
        {
          label: 'Update Lead Scores',
          desc: 'Пересчёт Lead Score в SQLite на основе AI-анализа',
          checked: updateLeadScores,
          onChange: (val: boolean) => {
            setUpdateLeadScores(val);
            if (val) setRunAiAnalysis(true);
          },
        },
      ].map((opt) => (
        <label
          key={opt.label}
          className="flex items-start gap-2.5 rounded-lg bg-[#141518] border border-[#24262E] p-2.5 cursor-pointer hover:border-[#343742]"
        >
          <input
            type="checkbox"
            checked={opt.checked}
            onChange={(e) => opt.onChange(e.target.checked)}
            className="mt-0.5 rounded accent-[#FF7A45]"
          />
          <span className="text-xs">
            <span className="font-medium text-[#E4E4E7] block">{opt.label}</span>
            <span className="text-[11px] text-[#737782]">{opt.desc}</span>
          </span>
        </label>
      ))}
    </div>
  );

  const totalMatrixJobs =
    Math.max(1, batchCountries.length) *
    batchCities.length *
    batchCategories.length *
    batchSources.length;

  return (
    <div className="space-y-5">
      {/* Header + Tabs */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#F4F4F5]">
            Multi-Source Search Engine
          </h1>
          <p className="text-xs text-[#8E929B] mt-1">
            Единый поиск компаний по Google Maps, 2GIS, Yandex Maps, Avito и VK с умной дедупликацией в SQLite.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenLeads}
            className="h-9 px-3.5 rounded-lg bg-[#1A1B1F] border border-[#272930] hover:border-[#363842] text-xs font-medium text-[#E4E4E7]"
          >
            Leads Database
          </button>
        </div>
      </div>

      {/* 5 Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-[#25272D] pb-3">
        {[
          { id: 'quick' as SearchTab, label: 'Quick Search', icon: Search },
          { id: 'batch' as SearchTab, label: 'Batch Search', icon: Layers },
          { id: 'sources' as SearchTab, label: 'Sources & Chat Import', icon: Server },
          {
            id: 'running' as SearchTab,
            label: activeJobsCount > 0 ? `Running Jobs (${activeJobsCount})` : 'Running Jobs',
            icon: Cpu,
          },
          { id: 'history' as SearchTab, label: `Search History (${batches.length})`, icon: History },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-xs font-medium transition-colors ${
                active
                  ? 'bg-[#FF7A45] text-[#141518] font-semibold'
                  : 'bg-[#1A1B1F] border border-[#25272D] text-[#A1A5B0] hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: QUICK SEARCH */}
      {activeTab === 'quick' && (
        <form onSubmit={handleQuickSubmit} className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          <div className="xl:col-span-7 space-y-5">
            <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="quick-city-input" className="text-sm font-semibold text-[#F4F4F5]">
                  Город или регион *
                </label>
                <button
                  type="button"
                  disabled={!quickCity.trim()}
                  onClick={() => quickCity.trim() && onSavePreset('region', quickCity.trim())}
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#FF7A45] hover:text-[#FF9266] disabled:opacity-40"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" />
                  <span>Сохранить регион</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="sm:col-span-2 relative">
                  <MapPin className="w-4 h-4 text-[#737782] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="quick-city-input"
                    type="text"
                    value={quickCity}
                    onChange={(e) => setQuickCity(e.target.value)}
                    placeholder="Например: Гомель или Gomel"
                    className="w-full h-10 rounded-lg bg-[#141518] border border-[#2B2D35] pl-9 pr-3 text-xs text-[#F4F4F5] placeholder:text-[#6B6F79] focus:outline-none focus:border-[#FF7A45]"
                  />
                </div>
                <input
                  type="text"
                  aria-label="Страна (необязательно)"
                  value={quickCountry}
                  onChange={(e) => setQuickCountry(e.target.value)}
                  placeholder="Страна (опц.)"
                  className="h-10 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5] placeholder:text-[#6B6F79] focus:outline-none focus:border-[#FF7A45]"
                />
              </div>

              <div className="flex flex-wrap gap-1.5 pt-1">
                {QUICK_CITIES_PRESETS.slice(0, 5).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setQuickCity(c)}
                    className="px-2.5 py-1 rounded-lg bg-[#141518] border border-[#272930] hover:border-[#FF7A45] text-[11px] text-[#A1A5B0] hover:text-[#F4F4F5]"
                  >
                    {c}
                  </button>
                ))}
                {presets.regions.map((reg) => (
                  <span
                    key={reg.id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#141518] border border-[#323540] text-[11px] text-[#E4E4E7]"
                  >
                    <button type="button" onClick={() => setQuickCity(reg.label)} className="hover:text-[#FF7A45]">
                      {reg.label}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeletePreset(reg.id)}
                      aria-label={`Delete saved region ${reg.label}`}
                      className="text-[#737782] hover:text-[#EF4444]"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            </section>

            {renderCategorySelector(quickCategories, setQuickCategories, 'quick')}
          </div>

          <div className="xl:col-span-5 space-y-5">
            <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-4">
              {renderSourceSelector(quickSources, setQuickSources)}

              <div>
                <label htmlFor="quick-limit-input" className="block text-sm font-semibold text-[#F4F4F5] mb-1.5">
                  Лимит на каждый источник
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {[20, 30, 50, 100].map((presetLimit) => (
                    <button
                      key={presetLimit}
                      type="button"
                      onClick={() => setQuickLimit(presetLimit)}
                      className={`h-8 px-3 rounded-lg text-xs font-medium tabular-nums border ${
                        quickLimit === presetLimit
                          ? 'bg-[#FF7A45] border-[#FF7A45] text-[#141518] font-semibold'
                          : 'bg-[#141518] border-[#2B2D35] text-[#A1A5B0] hover:text-white'
                      }`}
                    >
                      {presetLimit}
                    </button>
                  ))}
                  <input
                    id="quick-limit-input"
                    type="number"
                    min={1}
                    max={500}
                    value={quickLimit}
                    onChange={(e) => setQuickLimit(Math.max(1, Math.min(500, Number(e.target.value) || 30)))}
                    className="w-20 h-8 rounded-lg bg-[#141518] border border-[#2B2D35] px-2.5 text-xs text-[#F4F4F5] tabular-nums"
                  />
                </div>
              </div>

              {renderPostProcessingSwitches()}

              {quickCity.trim() && quickCategories.length > 0 && quickSources.length > 0 && (
                <div className="rounded-lg bg-[#141518] border border-[#24262E] p-3 text-xs text-[#A1A5B0]">
                  Будет создано заданий:{' '}
                  <span className="font-semibold text-[#F4F4F5]">
                    {quickCategories.length * quickSources.length}
                  </span>{' '}
                  ({quickCategories.length} кат. × {quickSources.length} ист.) с автоматической дедупликацией.
                </div>
              )}

              {formError && (
                <div className="rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/30 px-3 py-2 text-xs text-[#EF4444] flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 h-10 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold transition-colors disabled:opacity-50"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                <span>{submitting ? 'Запуск...' : 'Начать мультиканальный поиск'}</span>
              </button>
            </section>
          </div>
        </form>
      )}

      {/* TAB 2: BATCH SEARCH */}
      {activeTab === 'batch' && (
        <form onSubmit={handleBatchSubmit} className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          <div className="xl:col-span-7 space-y-5">
            {/* Multi-Country + Multi-City */}
            <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-[#F4F4F5]">Страны (опционально)</h2>
                <div className="flex flex-wrap gap-1.5 mt-2 mb-2">
                  {QUICK_COUNTRY_PRESETS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => toggleItem(batchCountries, c, setBatchCountries)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] border ${
                        batchCountries.includes(c)
                          ? 'bg-[#FF7A45]/15 border-[#FF7A45] text-[#F4F4F5]'
                          : 'bg-[#141518] border-[#272930] text-[#A1A5B0]'
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={batchCountryInput}
                    onChange={(e) => setBatchCountryInput(e.target.value)}
                    placeholder="Добавить страну..."
                    className="flex-1 h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const v = batchCountryInput.trim();
                      if (v && !batchCountries.includes(v)) setBatchCountries((p) => [...p, v]);
                      setBatchCountryInput('');
                    }}
                    className="h-9 px-3 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#E4E4E7]"
                  >
                    + Добавить
                  </button>
                </div>
              </div>

              <div className="pt-3 border-t border-[#25272D]">
                <h2 className="text-sm font-semibold text-[#F4F4F5]">Города * ({batchCities.length})</h2>
                <div className="flex flex-wrap gap-1.5 mt-2 mb-2">
                  {QUICK_CITIES_PRESETS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => toggleItem(batchCities, c, setBatchCities)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] border ${
                        batchCities.includes(c)
                          ? 'bg-[#FF7A45]/15 border-[#FF7A45] text-[#F4F4F5]'
                          : 'bg-[#141518] border-[#272930] text-[#A1A5B0]'
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={batchCityInput}
                    onChange={(e) => setBatchCityInput(e.target.value)}
                    placeholder="Добавить город (например: Гродно)..."
                    className="flex-1 h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const v = batchCityInput.trim();
                      if (v && !batchCities.includes(v)) setBatchCities((p) => [...p, v]);
                      setBatchCityInput('');
                    }}
                    className="h-9 px-3 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#E4E4E7]"
                  >
                    + Добавить
                  </button>
                </div>
                {batchCities.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-2.5">
                    {batchCities.map((c) => (
                      <span
                        key={c}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#141518] border border-[#323540] text-[11px] text-[#E4E4E7]"
                      >
                        <span>{c}</span>
                        <button
                          type="button"
                          onClick={() => setBatchCities((p) => p.filter((x) => x !== c))}
                          className="text-[#737782] hover:text-[#EF4444]"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {renderCategorySelector(batchCategories, setBatchCategories, 'batch')}
          </div>

          <div className="xl:col-span-5 space-y-5">
            <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-4">
              {renderSourceSelector(batchSources, setBatchSources)}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] text-[#A1A5B0] mb-1">Лимит / источник</label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={batchPerSourceLimit}
                    onChange={(e) => setBatchPerSourceLimit(Math.max(1, Math.min(500, Number(e.target.value) || 30)))}
                    className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-2.5 text-xs text-[#F4F4F5] tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#A1A5B0] mb-1">Общий лимит (опц.)</label>
                  <input
                    type="number"
                    min={1}
                    max={50000}
                    value={batchTotalLimit}
                    onChange={(e) => setBatchTotalLimit(e.target.value)}
                    placeholder="Без лимита"
                    className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-2.5 text-xs text-[#F4F4F5] tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#A1A5B0] mb-1">Параллельность (1–5)</label>
                  <select
                    value={batchConcurrency}
                    onChange={(e) => setBatchConcurrency(Number(e.target.value))}
                    className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-2.5 text-xs text-[#F4F4F5]"
                  >
                    {[1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        {n} поток(а)
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {renderPostProcessingSwitches()}

              <div className="rounded-lg bg-[#141518] border border-[#24262E] p-3 text-xs space-y-1">
                <div className="text-[#8E929B]">Матрица пакетного запуска:</div>
                <div className="text-[#F4F4F5] font-semibold tabular-nums">
                  {Math.max(1, batchCountries.length)} стран(ы) × {batchCities.length} город(а) ×{' '}
                  {batchCategories.length} кат. × {batchSources.length} ист. = {totalMatrixJobs} заданий
                </div>
              </div>

              {formError && (
                <div className="rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/30 px-3 py-2 text-xs text-[#EF4444] flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || totalMatrixJobs === 0}
                className="w-full inline-flex items-center justify-center gap-2 h-10 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold transition-colors disabled:opacity-50"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Layers className="w-4 h-4" />}
                <span>{submitting ? 'Создание очереди...' : `Запустить пакет (${totalMatrixJobs} заданий)`}</span>
              </button>
            </section>
          </div>
        </form>
      )}

      {/* TAB 3: SOURCES & CHAT MINER IMPORT */}
      {activeTab === 'sources' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-[#F4F4F5]">
                Адаптеры источников и диагностика среды
              </h2>
              <p className="text-xs text-[#8E929B]">
                Честный статус каждого адаптера на сервере. Без настроенного API-ключа или Chromium статус остаётся Not Verified.
              </p>
            </div>
            <button
              type="button"
              disabled={refreshingSources}
              onClick={async () => {
                setRefreshingSources(true);
                try {
                  await onRefreshSources(true);
                } finally {
                  setRefreshingSources(false);
                }
              }}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#E4E4E7]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshingSources ? 'animate-spin' : ''}`} />
              <span>Проверить источники</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {engineSources.map((src) => (
              <article
                key={src.source}
                className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-4 space-y-2.5 flex flex-col justify-between"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-display text-sm font-semibold text-[#F4F4F5]">{src.name}</h3>
                      <div className="text-[11px] font-mono text-[#737782]">
                        {src.source} · {src.license}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${statusBadgeStyle(
                        src.status,
                      )}`}
                    >
                      {src.status === 'connected'
                        ? 'Connected'
                        : src.status === 'disconnected'
                          ? 'Disconnected'
                          : 'Not Verified'}
                    </span>
                  </div>

                  <div className="text-xs text-[#D4D6DC]">{src.detail}</div>

                  <div className="flex flex-wrap gap-1.5 text-[10px] text-[#8E929B]">
                    <span className="px-2 py-0.5 rounded bg-[#141518] border border-[#262830]">
                      Mode: {src.mode}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#141518] border border-[#262830]">
                      Progress: {src.supportsProgress ? 'Numeric' : 'Indeterminate'}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#141518] border border-[#262830]">
                      Cancel: {src.supportsCancel ? 'Supported' : 'Wait-stop'}
                    </span>
                  </div>

                  {src.limitations.length > 0 && (
                    <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-[#8E929B]">
                      {src.limitations.map((lim, idx) => (
                        <li key={idx}>{lim}</li>
                      ))}
                    </ul>
                  )}
                </div>

                {src.instructions && (
                  <div className="rounded-lg bg-[#141518] border border-[#262830] p-2.5 text-[11px] text-[#E4E4E7] flex items-start gap-2">
                    <Terminal className="w-3.5 h-3.5 text-[#FF7A45] shrink-0 mt-0.5" />
                    <span>{src.instructions}</span>
                  </div>
                )}
              </article>
            ))}
          </div>

          {/* Runtime Diagnostics */}
          {engineDiagnostics && (
            <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-3 text-xs">
              <div className="flex items-center gap-2 font-display text-sm font-semibold text-[#F4F4F5]">
                <Database className="w-4 h-4 text-[#FF7A45]" />
                <span>Серверная диагностика Runtime &amp; Secrets</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="rounded-lg bg-[#141518] border border-[#262830] p-3 space-y-1.5">
                  <div className="font-semibold text-[#E4E4E7]">Node &amp; Python Worker Runtime</div>
                  <div className="text-[#8E929B]">Node: {engineDiagnostics.nodeVersion}</div>
                  <div className="text-[#8E929B]">
                    Python 3:{' '}
                    <span className={engineDiagnostics.python.available ? 'text-[#22C55E]' : 'text-[#F59E0B]'}>
                      {engineDiagnostics.python.available
                        ? engineDiagnostics.python.version || 'Installed'
                        : 'Not installed'}
                    </span>
                  </div>
                  <div className="text-[#8E929B]">
                    Chromium:{' '}
                    <span className={engineDiagnostics.chromium.available ? 'text-[#22C55E]' : 'text-[#F59E0B]'}>
                      {engineDiagnostics.chromium.available ? 'Available' : 'Not installed'}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#737782]">
                    {engineDiagnostics.chromium.estimatedFootprintNote}
                  </div>
                </div>

                <div className="rounded-lg bg-[#141518] border border-[#262830] p-3 space-y-1">
                  <div className="font-semibold text-[#E4E4E7] mb-1">API Keys (Settings &gt; Secrets)</div>
                  {[
                    ['GOOGLE_PLACES_API_KEY', engineDiagnostics.secretsStatus.googlePlacesConfigured],
                    ['TWOGIS_API_KEY', engineDiagnostics.secretsStatus.twoGisApiConfigured],
                    ['YANDEX_MAPS_API_KEY', engineDiagnostics.secretsStatus.yandexMapsApiConfigured],
                    ['AVITO_CLIENT_ID / SECRET', engineDiagnostics.secretsStatus.avitoApiConfigured],
                    ['VK_ACCESS_TOKEN', engineDiagnostics.secretsStatus.vkTokenConfigured],
                    ['GEMINI_API_KEY', engineDiagnostics.secretsStatus.geminiConfigured],
                    ['GROQ_API_KEY', engineDiagnostics.secretsStatus.groqConfigured],
                  ].map(([k, ok]) => (
                    <div key={String(k)} className="flex items-center justify-between text-[11px]">
                      <span className="font-mono text-[#8E929B]">{k}</span>
                      <span className={ok ? 'text-[#22C55E] font-medium' : 'text-[#737782]'}>
                        {ok ? 'Configured' : 'Not set'}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="rounded-lg bg-[#141518] border border-[#262830] p-3 space-y-1.5">
                  <div className="font-semibold text-[#E4E4E7]">Optional GeoLeadScraper &amp; Python Modules</div>
                  <div className="text-[11px] text-[#8E929B]">
                    GeoLeadScraper URL: <span className="font-mono text-[#E4E4E7]">{engineDiagnostics.geoleadscraper.backendUrl}</span>
                  </div>
                  <div className="text-[11px] text-[#8E929B]">
                    Backend reachable:{' '}
                    <span className={engineDiagnostics.geoleadscraper.backendReachable ? 'text-[#22C55E]' : 'text-[#737782]'}>
                      {engineDiagnostics.geoleadscraper.backendReachable ? 'Yes' : 'No (Autonomous APIs preferred)'}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#8E929B] pt-1">
                    Python packages: parser_2gis ({engineDiagnostics.python.modules.parser_2gis ? 'yes' : 'no'}),
                    avito_sdk ({engineDiagnostics.python.modules.avito_sdk ? 'yes' : 'no'}),
                    playwright ({engineDiagnostics.python.modules.playwright ? 'yes' : 'no'})
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Chat Miner Archive Import */}
          <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <MessageSquare className="w-5 h-5 text-[#FF7A45] shrink-0 mt-0.5" />
                <div>
                  <h2 className="font-display text-base font-semibold text-[#F4F4F5]">
                    Chat Miner — Импорт архивов чатов (WhatsApp / Telegram / Signal / Messenger / Instagram)
                  </h2>
                  <p className="text-xs text-[#8E929B] mt-0.5">
                    Работает полностью автономно по экспортированным пользователем архивам (.txt / .json). Лицензия MIT (joweich/chat-miner).
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block text-[11px] text-[#A1A5B0] mb-1">Файл экспорта (.txt / .json)</label>
                <label className="flex items-center gap-2 h-9 px-3 rounded-lg bg-[#141518] border border-[#2B2D35] hover:border-[#FF7A45] cursor-pointer text-[#E4E4E7] truncate">
                  <Upload className="w-3.5 h-3.5 text-[#FF7A45] shrink-0" />
                  <span className="truncate">{chatFilename || 'Выбрать файл...'}</span>
                  <input
                    type="file"
                    accept=".txt,.json"
                    onChange={handleChatFileSelect}
                    className="hidden"
                  />
                </label>
              </div>

              <div>
                <label className="block text-[11px] text-[#A1A5B0] mb-1">Платформа</label>
                <select
                  value={chatPlatform}
                  onChange={(e) => setChatPlatform(e.target.value as typeof chatPlatform)}
                  className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-2.5 text-xs text-[#F4F4F5]"
                >
                  <option value="auto">Автоопределение</option>
                  <option value="whatsapp">WhatsApp (.txt)</option>
                  <option value="telegram">Telegram (.json)</option>
                  <option value="signal">Signal (.txt)</option>
                  <option value="facebook">Facebook Messenger (.json)</option>
                  <option value="instagram">Instagram (.json)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-[#A1A5B0] mb-1">Город по умолчанию</label>
                <input
                  type="text"
                  value={chatDefaultCity}
                  onChange={(e) => setChatDefaultCity(e.target.value)}
                  placeholder="Например: Минск"
                  className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-2.5 text-xs text-[#F4F4F5]"
                />
              </div>

              <div>
                <label className="block text-[11px] text-[#A1A5B0] mb-1">Категория по умолчанию</label>
                <input
                  type="text"
                  value={chatDefaultCategory}
                  onChange={(e) => setChatDefaultCategory(e.target.value)}
                  placeholder="Chat Lead"
                  className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-2.5 text-xs text-[#F4F4F5]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={chatBusy || !chatContent}
                onClick={handlePreviewChatArchive}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#E4E4E7] disabled:opacity-40"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Предпросмотр архива</span>
              </button>

              <button
                type="button"
                disabled={chatBusy || !chatContent}
                onClick={handleCommitChatArchive}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold disabled:opacity-40"
              >
                <Globe className="w-3.5 h-3.5" />
                <span>Импортировать лидов в SQLite</span>
              </button>
            </div>

            {chatMessage && (
              <div
                className={`rounded-lg px-3 py-2 text-xs flex items-center gap-2 ${
                  chatMessage.type === 'error'
                    ? 'bg-[#EF4444]/10 border border-[#EF4444]/30 text-[#EF4444]'
                    : 'bg-[#22C55E]/10 border border-[#22C55E]/30 text-[#22C55E]'
                }`}
              >
                {chatMessage.type === 'error' ? (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                )}
                <span>{chatMessage.text}</span>
              </div>
            )}

            {chatPreview && (
              <div className="rounded-lg bg-[#141518] border border-[#262830] p-3 space-y-2 text-xs">
                <div className="text-[#E4E4E7] font-medium">
                  Определена платформа: <span className="text-[#FF7A45]">{chatPreview.platform}</span> · Сообщений:{' '}
                  {chatPreview.totalMessages} · Уникальных контактов: {chatPreview.uniqueSenders} · Извлечено лидов с контактами/доменами:{' '}
                  {chatPreview.leads.length}
                </div>
                {chatPreview.leads.length > 0 && (
                  <div className="max-h-48 overflow-y-auto divide-y divide-[#22242A]">
                    {chatPreview.leads.slice(0, 20).map((lead, idx) => (
                      <div key={idx} className="py-1.5 flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-[#E4E4E7]">{lead.name}</span>
                        <span className="text-[11px] text-[#8E929B]">
                          {[lead.phone, lead.email, lead.website].filter(Boolean).join(' · ') || 'Нет прямого контакта'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 4: RUNNING JOBS */}
      {activeTab === 'running' && (
        <div className="space-y-4">
          {batches.length === 0 ? (
            <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-8 text-center">
              <Cpu className="w-6 h-6 text-[#8E929B] mx-auto mb-3" />
              <p className="text-sm font-medium text-[#E4E4E7] mb-1">Нет активных или недавних батчей</p>
              <p className="text-xs text-[#8E929B] mb-4">
                Запустите поиск во вкладках Quick Search или Batch Search.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('quick')}
                className="px-4 py-2 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold"
              >
                Перейти к Quick Search
              </button>
            </div>
          ) : (
            <>
              {/* Batch Summary Strip */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {batches.slice(0, 4).map((b) => {
                  const isSelected = effectiveBatchId === b.batch_id;
                  const bCities = safeParseJsonArray(b.cities_json);
                  const bCategories = safeParseJsonArray(b.categories_json);
                  const bSources = safeParseJsonArray(b.sources_json);
                  return (
                    <article
                      key={b.batch_id}
                      onClick={() => setSelectedBatchId(b.batch_id)}
                      className={`rounded-xl bg-[#1A1B1F] border p-4 space-y-3 cursor-pointer transition-colors ${
                        isSelected ? 'border-[#FF7A45]' : 'border-[#25272D] hover:border-[#363842]'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-mono text-[#E4E4E7]">{b.batch_id}</span>
                            <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${statusBadgeStyle(b.status)}`}>
                              {b.status}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#8E929B] mt-1">
                            Города: {bCities.join(', ')} · Категории: {bCategories.join(', ')}
                          </div>
                          <div className="text-[11px] text-[#737782]">
                            Источники: {bSources.join(', ')} · Потоков: {b.max_concurrency}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                          {b.status === 'running' && (
                            <button
                              type="button"
                              onClick={() => onPauseBatch(b.batch_id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#26282E] hover:bg-[#31343C] text-[11px] text-[#F59E0B]"
                            >
                              <Pause className="w-3 h-3" />
                              <span>Pause</span>
                            </button>
                          )}
                          {(b.status === 'paused' || b.status === 'interrupted') && (
                            <button
                              type="button"
                              onClick={() => onResumeBatch(b.batch_id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#26282E] hover:bg-[#31343C] text-[11px] text-[#22C55E]"
                            >
                              <Play className="w-3 h-3" />
                              <span>Resume</span>
                            </button>
                          )}
                          {(b.status === 'running' || b.status === 'paused') && (
                            <button
                              type="button"
                              onClick={() => onCancelBatch(b.batch_id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#26282E] hover:bg-[#31343C] text-[11px] text-[#EF4444]"
                            >
                              <Square className="w-3 h-3" />
                              <span>Cancel</span>
                            </button>
                          )}
                          {b.failed_jobs > 0 && (
                            <button
                              type="button"
                              onClick={() => onRetryBatch(b.batch_id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#26282E] hover:bg-[#31343C] text-[11px] text-[#E4E4E7]"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Retry Failed</span>
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-5 gap-2 text-[11px] tabular-nums">
                        <div className="rounded bg-[#141518] p-2">
                          <div className="text-[#737782]">Jobs</div>
                          <div className="font-semibold text-[#F4F4F5]">
                            {b.completed_jobs}/{b.total_jobs}
                          </div>
                        </div>
                        <div className="rounded bg-[#141518] p-2">
                          <div className="text-[#737782]">Found</div>
                          <div className="font-semibold text-[#F4F4F5]">{b.found_count}</div>
                        </div>
                        <div className="rounded bg-[#141518] p-2">
                          <div className="text-[#737782]">Imported</div>
                          <div className="font-semibold text-[#22C55E]">{b.imported_count}</div>
                        </div>
                        <div className="rounded bg-[#141518] p-2">
                          <div className="text-[#737782]">Deduped</div>
                          <div className="font-semibold text-[#F59E0B]">{b.duplicate_count}</div>
                        </div>
                        <div className="rounded bg-[#141518] p-2">
                          <div className="text-[#737782]">Errors</div>
                          <div className="font-semibold text-[#EF4444]">{b.failed_jobs}</div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>

              {/* Job List for Selected Batch */}
              <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-sm font-semibold text-[#F4F4F5]">
                    Задания батча {effectiveBatchId}
                  </h2>
                  <span className="text-[11px] text-[#8E929B]">
                    Прогресс отображается численно только при поддержке источника, иначе — неопределённый индикатор.
                  </span>
                </div>

                <div className="space-y-2.5">
                  {visibleRunningJobs.map((job) => {
                    const isRunning = ACTIVE_ENGINE_JOB_STATUSES.has(job.status) && job.status !== 'queued';
                    const isExpanded = expandedJobId === job.id;
                    const cached = jobLogsCache[job.id];
                    const numericPct =
                      job.supports_progress === 1 &&
                      job.progress_total &&
                      job.progress_total > 0 &&
                      job.progress_current !== null
                        ? Math.min(100, Math.round((job.progress_current / job.progress_total) * 100))
                        : null;

                    return (
                      <article
                        key={job.id}
                        className="rounded-lg bg-[#141518] border border-[#262830] p-3.5 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            {isRunning && <Loader2 className="w-3.5 h-3.5 text-[#FF7A45] animate-spin" />}
                            <span className="font-semibold text-[#F4F4F5]">{job.category}</span>
                            <span className="text-[#8E929B]">
                              {[job.city, job.country].filter(Boolean).join(', ')}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-[#23252C] font-mono text-[10px] text-[#A1A5B0]">
                              {job.source}
                            </span>
                            <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${statusBadgeStyle(job.status)}`}>
                              {job.status}
                            </span>
                          </div>

                          <div className="flex items-center gap-3 text-[11px] text-[#8E929B] tabular-nums">
                            <span>Found: {job.found_count}</span>
                            <span className="text-[#22C55E]">New: {job.imported_count}</span>
                            <span className="text-[#F59E0B]">Dup: {job.duplicate_count}</span>
                            <span>{formatDuration(job.duration_ms)}</span>
                            <button
                              type="button"
                              onClick={() => void handleInspectJobLogs(job.id)}
                              className="inline-flex items-center gap-1 text-[#A1A5B0] hover:text-white"
                            >
                              <span>Logs</span>
                              {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                        </div>

                        {isRunning && (
                          <div className="space-y-1">
                            <div className="h-1.5 w-full rounded-full bg-[#22242B] overflow-hidden">
                              {numericPct !== null ? (
                                <div
                                  className="h-full rounded-full bg-[#FF7A45] transition-all"
                                  style={{ width: `${numericPct}%` }}
                                />
                              ) : (
                                <div className="h-full w-1/3 rounded-full bg-[#FF7A45] animate-pulse" />
                              )}
                            </div>
                            {numericPct !== null && (
                              <div className="text-[10px] text-[#8E929B] tabular-nums">
                                Progress: {job.progress_current}/{job.progress_total} ({numericPct}%)
                              </div>
                            )}
                          </div>
                        )}

                        {job.post_process_summary && (
                          <div className="text-[11px] text-[#22C55E]">{job.post_process_summary}</div>
                        )}

                        {job.error_message && (
                          <div className="rounded bg-[#EF4444]/10 border border-[#EF4444]/25 px-2.5 py-1.5 text-[11px] text-[#EF4444]">
                            {job.error_message}
                          </div>
                        )}

                        {isExpanded && (
                          <div className="rounded bg-[#101114] border border-[#24262E] p-3 text-[11px] font-mono space-y-1.5">
                            <div className="text-[#8E929B]">Query: {job.query}</div>
                            {cached?.logs && cached.logs.length > 0 ? (
                              cached.logs.map((line, i) => (
                                <div key={i} className="text-[#D4D6DC]">
                                  {line}
                                </div>
                              ))
                            ) : (
                              <div className="text-[#737782]">Нет записей лога для этого задания.</div>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              </section>
            </>
          )}
        </div>
      )}

      {/* TAB 5: SEARCH HISTORY */}
      {activeTab === 'history' && (
        <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] overflow-x-auto">
          {batches.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#8E929B]">
              История пакетных поисков пуста.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#25272D] text-[11px] text-[#737782]">
                  <th className="py-3 px-4">Batch / Created</th>
                  <th className="py-3 px-4">Cities &amp; Categories</th>
                  <th className="py-3 px-4">Sources</th>
                  <th className="py-3 px-4">Jobs</th>
                  <th className="py-3 px-4">Found / New / Dup</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#22242A]">
                {batches.map((b) => {
                  const bCities = safeParseJsonArray(b.cities_json);
                  const bCategories = safeParseJsonArray(b.categories_json);
                  const bSources = safeParseJsonArray(b.sources_json);
                  return (
                    <tr key={b.batch_id} className="hover:bg-[#202227]/60">
                      <td className="py-3 px-4">
                        <div className="font-mono text-[11px] text-[#E4E4E7]">{b.batch_id}</div>
                        <div className="text-[11px] text-[#737782]">
                          {b.created_at.slice(0, 16).replace('T', ' ')}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="text-[#E4E4E7]">{bCities.join(', ')}</div>
                        <div className="text-[11px] text-[#8E929B]">{bCategories.join(', ')}</div>
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-[#A1A5B0]">
                        {bSources.join(', ')}
                      </td>
                      <td className="py-3 px-4 tabular-nums">
                        {b.completed_jobs}/{b.total_jobs}
                        {b.failed_jobs > 0 && <span className="text-[#EF4444]"> ({b.failed_jobs} err)</span>}
                      </td>
                      <td className="py-3 px-4 tabular-nums">
                        {b.found_count} / <span className="text-[#22C55E]">{b.imported_count}</span> /{' '}
                        <span className="text-[#F59E0B]">{b.duplicate_count}</span>
                      </td>
                      <td className="py-3 px-4">
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${statusBadgeStyle(b.status)}`}>
                          {b.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedBatchId(b.batch_id);
                            setActiveTab('running');
                          }}
                          className="px-2.5 py-1 rounded bg-[#23252B] hover:bg-[#2E313A] text-[#E4E4E7]"
                        >
                          Details
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (bCities.length <= 1) {
                              setQuickCity(bCities[0] || '');
                              setQuickCategories(bCategories);
                              setQuickSources(bSources as SourceId[]);
                              setQuickLimit(b.per_source_limit || 30);
                              setActiveTab('quick');
                            } else {
                              setBatchCities(bCities);
                              setBatchCategories(bCategories);
                              setBatchSources(bSources as SourceId[]);
                              setBatchPerSourceLimit(b.per_source_limit || 30);
                              setActiveTab('batch');
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#23252B] hover:bg-[#2E313A] text-[#FF7A45]"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Repeat</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      )}
    </div>
  );
};
