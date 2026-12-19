import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  CheckCircle2,
  Loader2,
  MapPin,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  X,
} from 'lucide-react';
import type {
  EngineBatchRecord,
  EngineJobRecord,
  EngineSourceAvailability,
  GeoPlatform,
  IntegrationStatusPayload,
  SavedPreset,
  SearchEngine,
  SearchJobRecord,
  SearchJobStatus,
} from '../types/dashboard';

const ENGINE_SOURCE_OPTIONS: Array<{ id: string; label: string }> = [
  { id: 'openstreetmap', label: 'OpenStreetMap' },
  { id: 'google_maps', label: 'Google Maps' },
  { id: '2gis', label: '2GIS' },
  { id: 'yandex_maps', label: 'Yandex Maps' },
  { id: 'avito', label: 'Avito' },
  { id: 'vk', label: 'VK' },
];

interface EngineJobDetailPayload {
  job: EngineJobRecord;
  runs: Array<{
    id: number;
    source: string;
    transport: string;
    status: string;
    logs_json: string;
    started_at: string;
    finished_at: string | null;
  }>;
  errors: Array<{
    id: number;
    source: string;
    error_code: string;
    message: string;
    occurred_at: string;
  }>;
}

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

export const GEO_PLATFORMS: Array<{ id: GeoPlatform; label: string; hint: string }> = [
  { id: 'google_maps', label: 'Google Maps', hint: 'google_maps' },
  { id: 'yandex_maps', label: 'Yandex Maps', hint: 'yandex_maps' },
  { id: 'gis', label: '2GIS', hint: 'gis' },
];

export const JOB_STATUS_LABELS: Record<SearchJobStatus, string> = {
  initializing: 'Initializing',
  connecting: 'Connecting to GeoLeadScraper',
  waiting_extension: 'Waiting for Chrome Extension',
  collecting: 'Collecting Businesses',
  enriching: 'Enriching Contacts',
  importing: 'Importing Results',
  post_processing: 'Running Audit / AI Analysis',
  completed: 'Completed',
  partially_completed: 'Partially Completed',
  failed: 'Failed',
  cancelled_waiting: 'Stopped Waiting',
};

const ACTIVE_STATUSES: SearchJobStatus[] = [
  'initializing',
  'connecting',
  'waiting_extension',
  'collecting',
  'enriching',
  'importing',
  'post_processing',
];

export interface SearchPrefill {
  engine?: SearchEngine;
  city: string;
  categories: string[];
  platform: GeoPlatform;
  limit: number;
}

const COLLECTION_ENGINES: Array<{
  id: SearchEngine;
  label: string;
  subtitle: string;
}> = [
  { id: 'overpass_osm', label: 'OpenStreetMap (Headless)', subtitle: 'Бесплатно · без Chrome/ключей' },
  { id: 'serper_maps', label: 'Serper.dev Maps', subtitle: 'Google Maps API (SERPER_API_KEY)' },
  { id: 'foursquare', label: 'Foursquare Places', subtitle: 'Foursquare v3 (FOURSQUARE_API_KEY)' },
  { id: 'geoleadscraper', label: 'GeoLeadScraper (Chrome)', subtitle: 'Google/Yandex/2GIS через Extension' },
];

interface SearchCompaniesViewProps {
  presets: { regions: SavedPreset[]; categories: SavedPreset[] };
  integrationStatus: IntegrationStatusPayload | null;
  engineSources?: EngineSourceAvailability[];
  activeJobs: SearchJobRecord[];
  prefill: SearchPrefill | null;
  onClearPrefill: () => void;
  onStartScraping: (payload: {
    city: string;
    categories: string[];
    platform: GeoPlatform;
    limit: number | null;
    customQuery?: string;
    options: {
      enrichMissingContacts: boolean;
      runWebsiteAudit: boolean;
      runAiAnalysis: boolean;
      updateLeadScores: boolean;
    };
  }) => Promise<void>;
  onStartHeadlessScraping: (payload: {
    engine: Exclude<SearchEngine, 'geoleadscraper'>;
    city: string;
    categories: string[];
    limit: number | null;
    queuePipeline: boolean;
  }) => Promise<void>;
  onStopWaiting: (jobId: number) => Promise<void>;
  onSavePreset: (kind: 'region' | 'category', label: string) => Promise<void>;
  onDeletePreset: (id: number) => Promise<void>;
  onOpenIntegrationStatus: () => void;
  onOpenLeads: () => void;
}

export const SearchCompaniesView: React.FC<SearchCompaniesViewProps> = ({
  presets,
  integrationStatus,
  engineSources = [],
  activeJobs,
  prefill,
  onClearPrefill,
  onStartScraping,
  onStartHeadlessScraping,
  onStopWaiting,
  onSavePreset,
  onDeletePreset,
  onOpenIntegrationStatus,
  onOpenLeads,
}) => {
  const [engine, setEngine] = useState<SearchEngine>(prefill?.engine ?? 'overpass_osm');
  const [city, setCity] = useState(prefill?.city ?? '');
  const [selectedCategories, setSelectedCategories] = useState<string[]>(prefill?.categories ?? []);
  const [categorySearch, setCategorySearch] = useState('');
  const [customCategoryInput, setCustomCategoryInput] = useState('');
  const [platform, setPlatform] = useState<GeoPlatform>(prefill?.platform ?? 'google_maps');
  const [limit, setLimit] = useState<number>(prefill?.limit ?? 50);
  const [customQuery, setCustomQuery] = useState('');
  const [queuePipeline, setQueuePipeline] = useState(true);

  // Post-collection real processing switches
  const [enrichMissingContacts, setEnrichMissingContacts] = useState(true);
  const [runWebsiteAudit, setRunWebsiteAudit] = useState(true);
  const [runAiAnalysis, setRunAiAnalysis] = useState(false);
  const [updateLeadScores, setUpdateLeadScores] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  // Multi-Source Engine (async queue) state
  const [msSources, setMsSources] = useState<string[]>(['openstreetmap']);
  const [msCountry, setMsCountry] = useState('');
  const [msConcurrency, setMsConcurrency] = useState(2);
  const [msBatches, setMsBatches] = useState<EngineBatchRecord[]>([]);
  const [msSelectedBatchId, setMsSelectedBatchId] = useState<string | null>(null);
  const [msJobs, setMsJobs] = useState<EngineJobRecord[]>([]);
  const [msJobDetail, setMsJobDetail] = useState<EngineJobDetailPayload | null>(null);
  const [msBusy, setMsBusy] = useState(false);
  const [msError, setMsError] = useState('');

  const loadMsBatches = useCallback(async () => {
    try {
      const res = await fetch('/api/search/batches');
      if (!res.ok) return;
      const data = (await res.json()) as { batches?: EngineBatchRecord[] };
      const list = data.batches ?? [];
      setMsBatches(list);
      setMsSelectedBatchId((prev) => prev ?? (list[0]?.batch_id ?? null));
    } catch {
      // ignore transient network poll error
    }
  }, []);

  const loadMsBatchJobs = useCallback(async (batchId: string) => {
    try {
      const res = await fetch(`/api/search/batches/${encodeURIComponent(batchId)}/jobs`);
      if (!res.ok) return;
      const data = (await res.json()) as { jobs?: EngineJobRecord[] };
      setMsJobs(data.jobs ?? []);
    } catch {
      // ignore transient poll error
    }
  }, []);

  useEffect(() => {
    void loadMsBatches();
  }, [loadMsBatches]);

  useEffect(() => {
    if (msSelectedBatchId) {
      void loadMsBatchJobs(msSelectedBatchId);
    } else {
      setMsJobs([]);
    }
  }, [msSelectedBatchId, loadMsBatchJobs]);

  const hasActiveMsBatch = msBatches.some((b) => b.status === 'running' || b.status === 'paused');

  useEffect(() => {
    if (!hasActiveMsBatch) return;
    const timer = setInterval(() => {
      void loadMsBatches();
      if (msSelectedBatchId) {
        void loadMsBatchJobs(msSelectedBatchId);
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [hasActiveMsBatch, msSelectedBatchId, loadMsBatches, loadMsBatchJobs]);

  const toggleMsSource = (sourceId: string) => {
    setMsSources((prev) =>
      prev.includes(sourceId) ? prev.filter((s) => s !== sourceId) : [...prev, sourceId],
    );
  };

  const handleCreateMsBatch = async () => {
    setMsError('');
    if (!city.trim()) {
      setMsError('Укажите город или регион в форме выше.');
      return;
    }
    if (selectedCategories.length === 0) {
      setMsError('Выберите хотя бы одну категорию бизнеса в форме выше.');
      return;
    }
    if (msSources.length === 0) {
      setMsError('Выберите хотя бы один источник Multi-Source Engine.');
      return;
    }
    setMsBusy(true);
    try {
      const res = await fetch('/api/search/batches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          countries: msCountry.trim() ? [msCountry.trim()] : [],
          cities: [city.trim()],
          categories: selectedCategories,
          sources: msSources,
          perSourceLimit: limit,
          maxConcurrency: msConcurrency,
          options: {
            enrichMissingContacts,
            runWebsiteAudit,
            runAiAnalysis,
            updateLeadScores,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Не удалось запустить Multi-Source batch.');
      }
      setMsSelectedBatchId(data.batchId as string);
      await loadMsBatches();
      await loadMsBatchJobs(data.batchId as string);
    } catch (err) {
      setMsError(err instanceof Error ? err.message : 'Ошибка запуска Multi-Source batch');
    } finally {
      setMsBusy(false);
    }
  };

  const handleMsBatchAction = async (
    batchId: string,
    action: 'pause' | 'resume' | 'cancel' | 'retry',
  ) => {
    setMsError('');
    try {
      const res = await fetch(`/api/search/batches/${encodeURIComponent(batchId)}/${action}`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Не удалось выполнить ${action}.`);
      }
      if (Array.isArray(data.batches)) {
        setMsBatches(data.batches as EngineBatchRecord[]);
      } else {
        await loadMsBatches();
      }
      await loadMsBatchJobs(batchId);
    } catch (err) {
      setMsError(err instanceof Error ? err.message : `Ошибка действия ${action}`);
    }
  };

  const handleInspectMsJob = async (jobId: number) => {
    if (msJobDetail?.job.id === jobId) {
      setMsJobDetail(null);
      return;
    }
    try {
      const res = await fetch(`/api/search/engine-jobs/${jobId}`);
      if (!res.ok) return;
      const data = (await res.json()) as EngineJobDetailPayload;
      setMsJobDetail(data);
    } catch {
      // ignore transient error
    }
  };

  React.useEffect(() => {
    if (prefill) {
      if (prefill.engine) {
        setEngine(prefill.engine);
      }
      setCity(prefill.city);
      setSelectedCategories(prefill.categories);
      setPlatform(prefill.platform);
      setLimit(prefill.limit);
      setCustomQuery('');
      onClearPrefill();
    }
  }, [prefill, onClearPrefill]);

  const allCategories = useMemo(() => {
    const merged = [...DEFAULT_BUSINESS_CATEGORIES, ...presets.categories.map((c) => c.label)];
    const unique = Array.from(new Set(merged));
    const q = categorySearch.trim().toLowerCase();
    if (!q) return unique;
    return unique.filter((cat) => cat.toLowerCase().includes(q));
  }, [presets.categories, categorySearch]);

  const toggleCategory = (cat: string) => {
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((item) => item !== cat) : [...prev, cat],
    );
  };

  const handleAddCustomCategory = async (saveToSqlite: boolean) => {
    const trimmed = customCategoryInput.trim();
    if (!trimmed) return;
    if (!selectedCategories.includes(trimmed)) {
      setSelectedCategories((prev) => [...prev, trimmed]);
    }
    if (saveToSqlite) {
      await onSavePreset('category', trimmed);
    }
    setCustomCategoryInput('');
  };

  const generatedPreviewQueries = useMemo(() => {
    const cleanCity = city.trim();
    if (!cleanCity || selectedCategories.length === 0) return [];
    const hasCyrillic = /[\u0400-\u04FF]/.test(`${selectedCategories.join(' ')} ${cleanCity}`);
    return selectedCategories.map((cat) =>
      hasCyrillic ? `${cat}, ${cleanCity}` : `${cat} in ${cleanCity}`,
    );
  }, [city, selectedCategories]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!city.trim()) {
      setFormError('Укажите город или регион.');
      return;
    }
    if (selectedCategories.length === 0) {
      setFormError('Выберите хотя бы одну категорию бизнеса.');
      return;
    }
    setSubmitting(true);
    try {
      if (engine === 'geoleadscraper') {
        await onStartScraping({
          city: city.trim(),
          categories: selectedCategories,
          platform,
          limit,
          customQuery: selectedCategories.length === 1 && customQuery.trim() ? customQuery.trim() : undefined,
          options: {
            enrichMissingContacts,
            runWebsiteAudit,
            runAiAnalysis,
            updateLeadScores,
          },
        });
      } else {
        await onStartHeadlessScraping({
          engine,
          city: city.trim(),
          categories: selectedCategories,
          limit,
          queuePipeline,
        });
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to start collection job.');
    } finally {
      setSubmitting(false);
    }
  };

  const backendComp = integrationStatus?.components.find((c) => c.id === 'geoleadscraper_backend');
  const mcpComp = integrationStatus?.components.find((c) => c.id === 'mcp_connection');
  const extComp = integrationStatus?.components.find((c) => c.id === 'geoleadscraper_extension');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#F4F4F5]">Search Companies</h1>
          <p className="text-xs text-[#8E929B] mt-1">
            Прямой запуск GeoLeadScraper через MCP / Job API с автоматическим импортом в SQLite.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenIntegrationStatus}
          className="inline-flex items-center gap-2 min-h-9 px-3.5 py-1.5 rounded-lg bg-[#1A1B1F] border border-[#272930] hover:border-[#363842] text-xs text-left"
        >
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              backendComp?.status === 'connected' ? 'bg-[#22C55E]' : 'bg-[#EF4444]'
            }`}
          />
          <span className="text-[#E4E4E7]">
            Backend: {backendComp?.status ?? 'checking'} · MCP: {mcpComp?.status ?? 'checking'} · Ext:{' '}
            {extComp?.status ?? 'unknown'}
          </span>
        </button>
      </div>

      {/* Collection Engine Selector (4 Engines) */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3" aria-label="Collection engines">
        {COLLECTION_ENGINES.map((eng) => {
          const active = engine === eng.id;
          return (
            <button
              key={eng.id}
              type="button"
              onClick={() => setEngine(eng.id)}
              className={`rounded-xl border p-3.5 text-left transition-colors ${
                active
                  ? 'bg-[#FF7A45]/15 border-[#FF7A45] text-[#F4F4F5]'
                  : 'bg-[#1A1B1F] border-[#25272D] text-[#A1A5B0] hover:border-[#363842]'
              }`}
            >
              <div className="text-xs font-semibold">{eng.label}</div>
              <div className="text-[11px] text-[#8E929B] mt-0.5">{eng.subtitle}</div>
            </button>
          );
        })}
      </section>

      {engine === 'geoleadscraper' && backendComp && backendComp.status !== 'connected' && (
        <div className="rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/30 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5 text-[#F59E0B]">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <div className="font-medium">GeoLeadScraper backend недоступен ({integrationStatus?.backendUrl})</div>
              <div className="text-[#E4E4E7]/80 mt-0.5">
                Для режима Extension запустите GeoLeadScraper на порту 5050, или выберите OpenStreetMap / Serper / Foursquare выше для автономного серверного сбора.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenIntegrationStatus}
            className="px-3 py-1.5 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#F4F4F5]"
          >
            Integration Status
          </button>
        </div>
      )}

      <form onSubmit={handleSubmit} className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: City + Categories */}
        <div className="xl:col-span-7 space-y-5">
          {/* City / Region */}
          <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="scrape-city-input" className="text-sm font-semibold text-[#F4F4F5]">
                Город или регион *
              </label>
              <button
                type="button"
                disabled={!city.trim()}
                onClick={() => city.trim() && onSavePreset('region', city.trim())}
                className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#FF7A45] hover:text-[#FF9266] disabled:opacity-40"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                <span>Сохранить регион</span>
              </button>
            </div>

            <div className="relative">
              <MapPin className="w-4 h-4 text-[#737782] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="scrape-city-input"
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Например: Gomel, Belarus или Гомель"
                className="w-full h-10 rounded-lg bg-[#141518] border border-[#2B2D35] pl-9 pr-3 text-xs text-[#F4F4F5] placeholder:text-[#6B6F79] focus:outline-none focus:border-[#FF7A45]"
              />
            </div>

            {presets.regions.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {presets.regions.map((reg) => (
                  <span
                    key={reg.id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#141518] border border-[#272930] text-[11px] text-[#E4E4E7]"
                  >
                    <button
                      type="button"
                      onClick={() => setCity(reg.label)}
                      className="hover:text-[#FF7A45]"
                    >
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
            )}
          </section>

          {/* Categories Catalog */}
          <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[#F4F4F5]">
                  Категория бизнеса ({selectedCategories.length} выбрано)
                </h2>
                <p className="text-[11px] text-[#8E929B]">
                  Для нескольких категорий создаются последовательные задания сбора.
                </p>
              </div>
              {selectedCategories.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedCategories([])}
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

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 max-h-[260px] overflow-y-auto pr-1">
              {allCategories.map((cat) => {
                const selected = selectedCategories.includes(cat);
                const savedPreset = presets.categories.find((p) => p.label === cat);
                return (
                  <div
                    key={cat}
                    className={`flex items-center justify-between gap-1.5 rounded-lg border px-2.5 py-2 text-xs transition-colors ${
                      selected
                        ? 'bg-[#FF7A45]/15 border-[#FF7A45] text-[#F4F4F5]'
                        : 'bg-[#141518] border-[#262830] text-[#A1A5B0] hover:border-[#373A45] hover:text-[#E4E4E7]'
                    }`}
                  >
                    <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => toggleCategory(cat)}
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

            {/* Custom Niche Input */}
            <div className="pt-2 border-t border-[#25272D] flex flex-wrap items-center gap-2">
              <input
                type="text"
                aria-label="Собственная ниша"
                value={customCategoryInput}
                onChange={(e) => setCustomCategoryInput(e.target.value)}
                placeholder="Ввести собственную нишу (например: Детейлинг)..."
                className="flex-1 min-w-[200px] h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5]"
              />
              <button
                type="button"
                disabled={!customCategoryInput.trim()}
                onClick={() => void handleAddCustomCategory(false)}
                className="inline-flex items-center gap-1 h-9 px-3 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#E4E4E7] disabled:opacity-40"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Добавить</span>
              </button>
              <button
                type="button"
                disabled={!customCategoryInput.trim()}
                onClick={() => void handleAddCustomCategory(true)}
                className="inline-flex items-center gap-1 h-9 px-3 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#FF7A45] disabled:opacity-40"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                <span>Сохранить категорию</span>
              </button>
            </div>
          </section>
        </div>

        {/* Right: Source, Quantity, Automation, Launch */}
        <div className="xl:col-span-5 space-y-5">
          <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-4">
            {engine === 'geoleadscraper' && (
              <div>
                <div className="text-sm font-semibold text-[#F4F4F5] mb-2">Источник карт (Extension)</div>
                <div className="grid grid-cols-3 gap-2">
                  {GEO_PLATFORMS.map((src) => {
                    const active = platform === src.id;
                    return (
                      <button
                        key={src.id}
                        type="button"
                        onClick={() => setPlatform(src.id)}
                        className={`rounded-lg border px-3 py-2.5 text-left transition-colors ${
                          active
                            ? 'bg-[#FF7A45]/15 border-[#FF7A45] text-[#F4F4F5]'
                            : 'bg-[#141518] border-[#262830] text-[#A1A5B0] hover:border-[#373A45]'
                        }`}
                      >
                        <div className="text-xs font-semibold">{src.label}</div>
                        <div className="text-[10px] text-[#737782] font-mono mt-0.5">{src.hint}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div>
              <label htmlFor="scrape-limit-input" className="block text-sm font-semibold text-[#F4F4F5] mb-1.5">
                Желаемое количество компаний (limit)
              </label>
              <div className="flex items-center gap-2">
                {[20, 50, 100, 200].map((presetLimit) => (
                  <button
                    key={presetLimit}
                    type="button"
                    onClick={() => setLimit(presetLimit)}
                    className={`h-8 px-3 rounded-lg text-xs font-medium tabular-nums border ${
                      limit === presetLimit
                        ? 'bg-[#FF7A45] border-[#FF7A45] text-[#141518] font-semibold'
                        : 'bg-[#141518] border-[#2B2D35] text-[#A1A5B0] hover:text-white'
                    }`}
                  >
                    {presetLimit}
                  </button>
                ))}
                <input
                  id="scrape-limit-input"
                  type="number"
                  min={1}
                  max={10000}
                  value={limit}
                  onChange={(e) => setLimit(Math.max(1, Math.min(10000, Number(e.target.value) || 20)))}
                  className="w-24 h-8 rounded-lg bg-[#141518] border border-[#2B2D35] px-2.5 text-xs text-[#F4F4F5] tabular-nums"
                />
              </div>
              <p className="text-[11px] text-[#737782] mt-1">
                Передаётся в GeoLeadScraper как <code className="text-[#A1A5B0]">limit</code>; реальное число зависит от выдачи карты.
              </p>
            </div>

            {selectedCategories.length === 1 && (
              <div>
                <label htmlFor="scrape-custom-query" className="block text-xs text-[#A1A5B0] mb-1">
                  Поисковый запрос (необязательно, по умолчанию формируется автоматически)
                </label>
                <input
                  id="scrape-custom-query"
                  type="text"
                  value={customQuery}
                  onChange={(e) => setCustomQuery(e.target.value)}
                  placeholder={generatedPreviewQueries[0] || 'Например: Барбершопы в Гомеле'}
                  className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5]"
                />
              </div>
            )}

            {/* Post-Collection Processing Switches */}
            {engine === 'geoleadscraper' ? (
              <div className="pt-2 border-t border-[#25272D] space-y-2.5">
                <div className="text-xs font-semibold text-[#E4E4E7]">
                  Автоматическая обработка после сбора
                </div>
                {[
                  {
                    label: 'Enrich Missing Contacts',
                    desc: 'Сбор email / телефонов / соцсетей с сайтов через GeoLeadScraper',
                    checked: enrichMissingContacts,
                    onChange: setEnrichMissingContacts,
                  },
                  {
                    label: 'Run Website Audit',
                    desc: 'Реальная HTTP/HTML-проверка новых сайтов и обновление Weak Websites',
                    checked: runWebsiteAudit,
                    onChange: setRunWebsiteAudit,
                  },
                  {
                    label: 'Run AI Analysis',
                    desc: 'Запуск AI-анализа для импортированных компаний (до 15/батч)',
                    checked: runAiAnalysis,
                    onChange: (val: boolean) => setRunAiAnalysis(val),
                  },
                  {
                    label: 'Update Lead Scores',
                    desc: 'Программный пересчёт 4-компонентного Lead Score в SQLite',
                    checked: updateLeadScores,
                    onChange: (val: boolean) => setUpdateLeadScores(val),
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
            ) : (
              <div className="pt-2 border-t border-[#25272D]">
                <label className="flex items-start gap-2.5 rounded-lg bg-[#141518] border border-[#24262E] p-2.5 cursor-pointer hover:border-[#343742]">
                  <input
                    type="checkbox"
                    checked={queuePipeline}
                    onChange={(e) => setQueuePipeline(e.target.checked)}
                    className="mt-0.5 rounded accent-[#FF7A45]"
                  />
                  <span className="text-xs">
                    <span className="font-medium text-[#E4E4E7] block">
                      Поставить в фоновую очередь (Audit → Enrich → Score → AI)
                    </span>
                    <span className="text-[11px] text-[#737782]">
                      Автоматически обогатит контакты, проверит сайты, рассчитает Priority A/B/C и проанализирует топ-лиды.
                    </span>
                  </span>
                </label>
              </div>
            )}

            {generatedPreviewQueries.length > 0 && (
              <div className="rounded-lg bg-[#141518] border border-[#24262E] p-3 text-xs space-y-1">
                <div className="text-[11px] text-[#8E929B]">Запросы к GeoLeadScraper:</div>
                {generatedPreviewQueries.map((q, idx) => (
                  <div key={idx} className="text-[#F4F4F5] font-medium">
                    • {selectedCategories.length === 1 && customQuery.trim() ? customQuery.trim() : q}
                  </div>
                ))}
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
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Play className="w-4 h-4" />
              )}
              <span>{submitting ? 'Starting Scraping...' : 'Start Scraping'}</span>
            </button>
          </section>
        </div>
      </form>

      {/* Live Scraping Progress Panel */}
      {activeJobs.length > 0 && (
        <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-[#F4F4F5]">
                Ход выполнения сбора (SQLite &amp; GeoLeadScraper)
              </h2>
              <p className="text-[11px] text-[#8E929B]">
                Прогресс отражает реальные статусы задания без поддельных процентов.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenLeads}
              className="px-3 py-1.5 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#E4E4E7]"
            >
              Open Leads Database
            </button>
          </div>

          <div className="space-y-3">
            {activeJobs.map((job) => {
              const isActive = ACTIVE_STATUSES.includes(job.status);
              const isSuccess = job.status === 'completed';
              const isPartial = job.status === 'partially_completed';
              const isFailed = job.status === 'failed' || job.status === 'cancelled_waiting';
              return (
                <article
                  key={job.id}
                  className="rounded-xl bg-[#141518] border border-[#262830] p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        {isActive && <Loader2 className="w-4 h-4 text-[#FF7A45] animate-spin" />}
                        {isSuccess && <CheckCircle2 className="w-4 h-4 text-[#22C55E]" />}
                        {(isPartial || isFailed) && (
                          <AlertCircle
                            className={`w-4 h-4 ${isFailed ? 'text-[#EF4444]' : 'text-[#F59E0B]'}`}
                          />
                        )}
                        <span className="text-sm font-semibold text-[#F4F4F5]">
                          {job.query}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-[#23252C] text-[10px] font-mono text-[#A1A5B0]">
                          {job.platform} · {job.transport.toUpperCase()}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#8E929B] mt-1">
                        Started: {job.started_at.slice(0, 19).replace('T', ' ')} · Status:{' '}
                        <span className="text-[#E4E4E7] font-medium">
                          {JOB_STATUS_LABELS[job.status]}
                        </span>
                        {job.external_job_id && ` · Job ID: ${job.external_job_id.slice(0, 8)}`}
                      </div>
                    </div>

                    {isActive && (
                      <button
                        type="button"
                        onClick={() => onStopWaiting(job.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#EF4444]"
                        title="Останавливает ожидание в LeadHunter (GeoLeadScraper API не поддерживает отмену уже отправленного задания)"
                      >
                        <Square className="w-3 h-3" />
                        <span>Stop Waiting</span>
                      </button>
                    )}
                  </div>

                  {isActive && (
                    <div className="h-1.5 w-full rounded-full bg-[#22242B] overflow-hidden">
                      <div className="h-full w-1/3 rounded-full bg-[#FF7A45] animate-pulse" />
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs tabular-nums">
                    <div className="rounded-lg bg-[#1A1B1F] p-2.5">
                      <div className="text-[#737782]">Found</div>
                      <div className="font-semibold text-[#F4F4F5] mt-0.5">{job.found_count}</div>
                    </div>
                    <div className="rounded-lg bg-[#1A1B1F] p-2.5">
                      <div className="text-[#737782]">Processed</div>
                      <div className="font-semibold text-[#F4F4F5] mt-0.5">{job.processed_count}</div>
                    </div>
                    <div className="rounded-lg bg-[#1A1B1F] p-2.5">
                      <div className="text-[#737782]">Imported</div>
                      <div className="font-semibold text-[#22C55E] mt-0.5">{job.imported_count}</div>
                    </div>
                    <div className="rounded-lg bg-[#1A1B1F] p-2.5">
                      <div className="text-[#737782]">Duplicates</div>
                      <div className="font-semibold text-[#F59E0B] mt-0.5">{job.duplicate_count}</div>
                    </div>
                    <div className="rounded-lg bg-[#1A1B1F] p-2.5">
                      <div className="text-[#737782]">Errors</div>
                      <div className="font-semibold text-[#EF4444] mt-0.5">{job.error_count}</div>
                    </div>
                  </div>

                  {job.post_process_summary && (
                    <div className="text-xs text-[#22C55E]">{job.post_process_summary}</div>
                  )}
                  {job.error_message && (
                    <div className="text-xs text-[#EF4444] bg-[#EF4444]/10 border border-[#EF4444]/25 rounded-lg px-3 py-2">
                      {job.error_message}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* Multi-Source Engine (Async Queue) */}
      <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[#F4F4F5]">
              Multi-Source Engine (Асинхронная очередь)
            </h2>
            <p className="text-[11px] text-[#8E929B] mt-0.5">
              Параллельный сбор по выбранным адаптерам с использованием города, категорий, лимита и опций постобработки из формы выше.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              void loadMsBatches();
              if (msSelectedBatchId) void loadMsBatchJobs(msSelectedBatchId);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#E4E4E7]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Обновить</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {ENGINE_SOURCE_OPTIONS.map((opt) => {
            const info = engineSources.find((s) => s.source === opt.id);
            const status = info?.status ?? 'not_verified';
            const checked = msSources.includes(opt.id);
            const badgeCls =
              status === 'connected'
                ? 'bg-[#22C55E]/15 text-[#22C55E]'
                : status === 'disconnected'
                  ? 'bg-[#EF4444]/15 text-[#EF4444]'
                  : 'bg-[#F59E0B]/15 text-[#F59E0B]';
            return (
              <label
                key={opt.id}
                title={info?.detail || ''}
                className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs cursor-pointer transition-colors ${
                  checked
                    ? 'bg-[#FF7A45]/15 border-[#FF7A45] text-[#F4F4F5]'
                    : 'bg-[#141518] border-[#262830] text-[#A1A5B0] hover:border-[#373A45]'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleMsSource(opt.id)}
                    className="rounded accent-[#FF7A45]"
                  />
                  <span className="truncate font-medium">{opt.label}</span>
                </span>
                <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${badgeCls}`}>
                  {status === 'connected' ? 'ready' : status === 'disconnected' ? 'offline' : 'check'}
                </span>
              </label>
            );
          })}
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[180px]">
            <label htmlFor="ms-country-input" className="block text-[11px] text-[#8E929B] mb-1">
              Страна (необязательно)
            </label>
            <input
              id="ms-country-input"
              type="text"
              value={msCountry}
              onChange={(e) => setMsCountry(e.target.value)}
              placeholder="Например: Россия или Беларусь"
              className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5]"
            />
          </div>
          <div className="w-36">
            <label htmlFor="ms-concurrency-select" className="block text-[11px] text-[#8E929B] mb-1">
              Параллельность
            </label>
            <select
              id="ms-concurrency-select"
              value={msConcurrency}
              onChange={(e) => setMsConcurrency(Number(e.target.value))}
              className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-2.5 text-xs text-[#F4F4F5]"
            >
              <option value={1}>1 поток</option>
              <option value={2}>2 потока</option>
              <option value={3}>3 потока</option>
            </select>
          </div>
          <button
            type="button"
            disabled={msBusy}
            onClick={() => void handleCreateMsBatch()}
            className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold disabled:opacity-50"
          >
            {msBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            <span>Запустить Multi-Source Batch</span>
          </button>
        </div>

        {msError && (
          <div className="rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/30 px-3 py-2 text-xs text-[#EF4444] flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{msError}</span>
          </div>
        )}

        {msBatches.length > 0 && (
          <div className="space-y-3 pt-2 border-t border-[#25272D]">
            <div className="text-xs font-semibold text-[#E4E4E7]">Пакеты (Batches)</div>
            <div className="space-y-2">
              {msBatches.slice(0, 8).map((batch) => {
                const selected = batch.batch_id === msSelectedBatchId;
                return (
                  <div
                    key={batch.batch_id}
                    className={`rounded-xl border p-3.5 space-y-2.5 ${
                      selected ? 'bg-[#141518] border-[#FF7A45]/70' : 'bg-[#141518] border-[#262830]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setMsSelectedBatchId(batch.batch_id)}
                        className="text-left min-w-0"
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-mono font-semibold text-[#F4F4F5]">
                            {batch.batch_id}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-[#23252C] text-[10px] font-medium text-[#A1A5B0]">
                            {batch.status}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#8E929B] mt-0.5 tabular-nums">
                          Jobs: {batch.completed_jobs}/{batch.total_jobs} (err: {batch.failed_jobs}) · Found: {batch.found_count} · Imported: {batch.imported_count} · Dup: {batch.duplicate_count}
                        </div>
                      </button>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {batch.status === 'running' && (
                          <button
                            type="button"
                            onClick={() => void handleMsBatchAction(batch.batch_id, 'pause')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#26282E] hover:bg-[#31343C] text-[11px] text-[#F59E0B]"
                          >
                            <Pause className="w-3 h-3" />
                            <span>Pause</span>
                          </button>
                        )}
                        {batch.status === 'paused' && (
                          <button
                            type="button"
                            onClick={() => void handleMsBatchAction(batch.batch_id, 'resume')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#26282E] hover:bg-[#31343C] text-[11px] text-[#22C55E]"
                          >
                            <Play className="w-3 h-3" />
                            <span>Resume</span>
                          </button>
                        )}
                        {(batch.status === 'running' || batch.status === 'paused') && (
                          <button
                            type="button"
                            onClick={() => void handleMsBatchAction(batch.batch_id, 'cancel')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#26282E] hover:bg-[#31343C] text-[11px] text-[#EF4444]"
                          >
                            <Square className="w-3 h-3" />
                            <span>Cancel</span>
                          </button>
                        )}
                        {batch.failed_jobs > 0 && (
                          <button
                            type="button"
                            onClick={() => void handleMsBatchAction(batch.batch_id, 'retry')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#26282E] hover:bg-[#31343C] text-[11px] text-[#E4E4E7]"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Retry Failed</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {msSelectedBatchId && msJobs.length > 0 && (
              <div className="space-y-2 pt-2">
                <div className="text-xs font-semibold text-[#E4E4E7]">
                  Задания пакета <span className="font-mono text-[#A1A5B0]">{msSelectedBatchId}</span>
                </div>
                <div className="rounded-xl bg-[#141518] border border-[#262830] overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#25272D] text-[11px] text-[#737782]">
                        <th className="py-2 px-3">Source</th>
                        <th className="py-2 px-3">Query</th>
                        <th className="py-2 px-3">Status</th>
                        <th className="py-2 px-3">Found / New / Dup</th>
                        <th className="py-2 px-3">Logs</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#22242A]">
                      {msJobs.map((job) => (
                        <React.Fragment key={job.id}>
                          <tr className="hover:bg-[#1E2026]">
                            <td className="py-2 px-3 font-mono text-[#E4E4E7]">{job.source}</td>
                            <td className="py-2 px-3 text-[#A1A5B0]">{job.query}</td>
                            <td className="py-2 px-3 text-[#E4E4E7]">{job.status}</td>
                            <td className="py-2 px-3 tabular-nums text-[#A1A5B0]">
                              {job.found_count} / <span className="text-[#22C55E]">{job.imported_count}</span> / <span className="text-[#F59E0B]">{job.duplicate_count}</span>
                            </td>
                            <td className="py-2 px-3">
                              <button
                                type="button"
                                onClick={() => void handleInspectMsJob(job.id)}
                                className="text-[11px] text-[#FF7A45] hover:text-[#FF9266]"
                              >
                                {msJobDetail?.job.id === job.id ? 'Скрыть' : 'Логи'}
                              </button>
                            </td>
                          </tr>
                          {msJobDetail?.job.id === job.id && (
                            <tr className="bg-[#111216]">
                              <td colSpan={5} className="p-3 space-y-2 text-[11px]">
                                {msJobDetail.job.error_message && (
                                  <div className="text-[#EF4444]">Error: {msJobDetail.job.error_message}</div>
                                )}
                                {msJobDetail.job.post_process_summary && (
                                  <div className="text-[#22C55E]">{msJobDetail.job.post_process_summary}</div>
                                )}
                                {msJobDetail.runs.length > 0 && (
                                  <div>
                                    <div className="text-[#8E929B] font-semibold mb-1">Runs ({msJobDetail.runs.length}):</div>
                                    {msJobDetail.runs.slice(0, 5).map((r) => {
                                      let logsPreview = '';
                                      try {
                                        const parsed = JSON.parse(r.logs_json || '[]') as unknown[];
                                        if (Array.isArray(parsed) && parsed.length > 0) {
                                          logsPreview = parsed.slice(-3).map((x) => String(x)).join(' | ');
                                        }
                                      } catch {
                                        logsPreview = '';
                                      }
                                      return (
                                        <div key={r.id} className="text-[#A1A5B0] font-mono break-words">
                                          #{r.id} [{r.transport}] {r.status} · {r.started_at.slice(0, 19).replace('T', ' ')}
                                          {logsPreview ? ` — ${logsPreview}` : ''}
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                                {msJobDetail.errors.length > 0 && (
                                  <div>
                                    <div className="text-[#EF4444] font-semibold mb-1">Errors ({msJobDetail.errors.length}):</div>
                                    {msJobDetail.errors.slice(0, 8).map((er) => (
                                      <div key={er.id} className="text-[#EF4444]/90 font-mono break-words">
                                        [{er.error_code}] {er.message}
                                      </div>
                                    ))}
                                  </div>
                                )}
                                {msJobDetail.runs.length === 0 && msJobDetail.errors.length === 0 && !msJobDetail.job.error_message && (
                                  <div className="text-[#737782]">Записей логов пока нет.</div>
                                )}
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
