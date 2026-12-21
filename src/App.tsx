import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, Upload, X } from 'lucide-react';
import { AiRecommendationsView } from './components/AiRecommendationsView';
import { AutomationView } from './components/AutomationView';
import { CategoryPerformanceChart } from './components/CategoryPerformanceChart';
import { CompetitorAnalysisView } from './components/CompetitorAnalysisView';
import { ImportView } from './components/ImportView';
import { IntegrationStatusView } from './components/IntegrationStatusView';
import { KpiRow } from './components/KpiRow';
import { LeadsTable } from './components/LeadsTable';
import { BusinessDetailModal, BusinessFormModal } from './components/Modals';
import { OutreachView } from './components/OutreachView';
import { PipelineReadinessCard } from './components/PipelineReadinessCard';
import { RecentAiAnalysesSection } from './components/RecentAiAnalysesSection';
import { SearchCompaniesView, type SearchPrefill } from './components/SearchCompaniesView';
import { SearchHistoryView } from './components/SearchHistoryView';
import {
  AiAnalysisView,
  CrmView,
  MarketIntelligenceView,
  ReportsView,
  SettingsView,
  WebsiteAuditView,
} from './components/SecondaryViews';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { WebsiteBreakdownCard } from './components/WebsiteBreakdownCard';
import type {
  AiAnalysisRecord,
  AiProvider,
  AutomationStatusPayload,
  BusinessRecord,
  CrmRecord,
  DashboardPayload,
  EngineRuntimeDiagnostics,
  EngineSourceAvailability,
  GeoPlatform,
  IntegrationStatusPayload,
  NavSection,
  ReportRecord,
  SavedPreset,
  SearchEngine,
  SearchJobRecord,
  SettingsPayload,
  WebsiteAuditRecord,
} from './types/dashboard';
import { exportBusinessesToCsv } from './utils/analytics';

const EMPTY_DASHBOARD: DashboardPayload = {
  kpis: {
    totalCompanies: 0,
    activeBusinesses: 0,
    withoutWebsite: 0,
    weakWebsites: 0,
    avgLeadScore: null,
    analyzedCount: 0,
    auditedCount: 0,
    crmCount: 0,
  },
  websiteBreakdown: [],
  categoryChart: [],
  recentAnalyses: [],
  recentBusinesses: [],
};

export default function App() {
  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Real SQLite-backed state
  const [dashboard, setDashboard] = useState<DashboardPayload>(EMPTY_DASHBOARD);
  const [businesses, setBusinesses] = useState<BusinessRecord[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [audits, setAudits] = useState<WebsiteAuditRecord[]>([]);
  const [auditCandidates, setAuditCandidates] = useState<
    Array<Pick<BusinessRecord, 'id' | 'name' | 'website' | 'website_status' | 'audit_score'>>
  >([]);
  const [analyses, setAnalyses] = useState<AiAnalysisRecord[]>([]);
  const [crmRecords, setCrmRecords] = useState<CrmRecord[]>([]);
  const [crmAvailableBusinesses, setCrmAvailableBusinesses] = useState<
    Array<{ id: number; name: string; category: string; city: string }>
  >([]);
  const [reports, setReports] = useState<ReportRecord[]>([]);
  const [marketIntel, setMarketIntel] = useState<{
    byCategory: Array<{
      category: string;
      count: number;
      no_website_count: number;
      weak_website_count: number;
      avg_rating: number | null;
      avg_audit_score: number | null;
      avg_lead_score: number | null;
    }>;
    byCity: Array<{
      city: string;
      count: number;
      opportunity_count: number;
      avg_lead_score: number | null;
    }>;
  }>({ byCategory: [], byCity: [] });
  const [settings, setSettings] = useState<SettingsPayload | null>(null);
  const [searchPresets, setSearchPresets] = useState<{ regions: SavedPreset[]; categories: SavedPreset[] }>({
    regions: [],
    categories: [],
  });
  const [searchJobs, setSearchJobs] = useState<SearchJobRecord[]>([]);
  const [activeBatchId, setActiveBatchId] = useState<string | null>(null);
  const [integrationStatus, setIntegrationStatus] = useState<IntegrationStatusPayload | null>(null);
  const [engineSources, setEngineSources] = useState<EngineSourceAvailability[]>([]);
  const [engineDiagnostics, setEngineDiagnostics] = useState<EngineRuntimeDiagnostics | null>(null);
  const [checkingIntegrations, setCheckingIntegrations] = useState(false);
  const [searchPrefill, setSearchPrefill] = useState<SearchPrefill | null>(null);
  const [automationStatus, setAutomationStatus] = useState<AutomationStatusPayload | null>(null);
  const [unhandledRepliesCount, setUnhandledRepliesCount] = useState(0);
  const [refreshSignal, setRefreshSignal] = useState(0);

  // Query filters for Leads Database & Dashboard table
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [priorityFilter, setPriorityFilter] = useState('All');
  const [sortBy, setSortBy] = useState('created_at');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  // UI operational feedback (honest loading / error / success)
  const [loading, setLoading] = useState(true);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; message: string } | null>(
    null,
  );

  // Modals
  const [formModalOpen, setFormModalOpen] = useState(false);
  const [editingBusiness, setEditingBusiness] = useState<BusinessRecord | null>(null);
  const [inspectedBusinessId, setInspectedBusinessId] = useState<number | null>(null);

  const handleOutreachNotify = useCallback((type: 'error' | 'success', message: string) => {
    setFeedback({ type, message });
  }, []);

  const readJsonSafe = async (res: Response): Promise<Record<string, unknown>> => {
    try {
      const data: unknown = await res.json();
      return data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  };

  const recheckIntegrations = useCallback(async () => {
    setCheckingIntegrations(true);
    try {
      const [intRes, srcRes] = await Promise.all([
        fetch('/api/integrations/status'),
        fetch('/api/search/sources?refresh=1'),
      ]);
      if (intRes.ok) {
        setIntegrationStatus(await intRes.json());
      }
      if (srcRes.ok) {
        const sData = (await srcRes.json()) as {
          sources?: EngineSourceAvailability[];
          diagnostics?: EngineRuntimeDiagnostics;
        };
        setEngineSources(sData.sources ?? []);
        setEngineDiagnostics(sData.diagnostics ?? null);
      }
    } finally {
      setCheckingIntegrations(false);
    }
  }, []);

  const loadAutomation = useCallback(async () => {
    try {
      const res = await fetch('/api/automation/status');
      if (res.ok) {
        setAutomationStatus((await res.json()) as AutomationStatusPayload);
      }
    } catch {
      // ignore transient error
    }
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const params = new URLSearchParams({
        search: searchQuery,
        category: categoryFilter,
        websiteStatus: statusFilter,
        priorityTier: priorityFilter,
        sortBy,
        sortDir,
      });

      const [
        dashRes,
        bizRes,
        auditRes,
        aiRes,
        crmRes,
        repRes,
        marketRes,
        setRes,
        presetRes,
        jobsRes,
        autoRes,
      ] = await Promise.all([
        fetch('/api/dashboard'),
        fetch(`/api/businesses?${params.toString()}`),
        fetch('/api/audits'),
        fetch('/api/ai/analyses'),
        fetch('/api/crm'),
        fetch('/api/reports'),
        fetch('/api/market-intelligence'),
        fetch('/api/settings'),
        fetch('/api/search/presets'),
        fetch('/api/search/jobs'),
        fetch('/api/automation/status'),
      ]);

      if (dashRes.ok) setDashboard(await dashRes.json());
      if (bizRes.ok) {
        const bData = await bizRes.json();
        setBusinesses(bData.businesses ?? []);
        setCategories(bData.categories ?? []);
      }
      if (auditRes.ok) {
        const aData = await auditRes.json();
        setAudits(aData.audits ?? []);
        setAuditCandidates(aData.candidates ?? []);
      }
      if (aiRes.ok) {
        const aiData = await aiRes.json();
        setAnalyses(aiData.analyses ?? []);
      }
      if (crmRes.ok) {
        const cData = await crmRes.json();
        setCrmRecords(cData.records ?? []);
        setCrmAvailableBusinesses(cData.availableBusinesses ?? []);
      }
      if (repRes.ok) {
        const rData = await repRes.json();
        setReports(rData.reports ?? []);
      }
      if (marketRes.ok) setMarketIntel(await marketRes.json());
      if (setRes.ok) setSettings(await setRes.json());
      if (presetRes.ok) setSearchPresets(await presetRes.json());
      if (jobsRes.ok) {
        const jData = await jobsRes.json();
        setSearchJobs(jData.jobs ?? []);
      }
      if (autoRes.ok) {
        setAutomationStatus((await autoRes.json()) as AutomationStatusPayload);
      }
      void fetch('/api/outreach/overview?days=7')
        .then((r) => (r.ok ? r.json() : null))
        .then((ov) => {
          if (ov?.kpis?.unhandledReplies !== undefined) {
            setUnhandledRepliesCount(Number(ov.kpis.unhandledReplies) || 0);
          }
        })
        .catch(() => undefined);
      setRefreshSignal((s) => s + 1);
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to connect to SQLite backend.',
      });
    } finally {
      setLoading(false);
    }
  }, [searchQuery, categoryFilter, statusFilter, priorityFilter, sortBy, sortDir]);

  useEffect(() => {
    void loadAll();
    void recheckIntegrations();
  }, [loadAll, recheckIntegrations]);

  useEffect(() => {
    if (
      (activeSection === 'search-companies' || activeSection === 'integration-status') &&
      !integrationStatus
    ) {
      void recheckIntegrations();
    }
  }, [activeSection, integrationStatus, recheckIntegrations]);

  const hasActiveJobs = searchJobs.some((j) =>
    [
      'initializing',
      'connecting',
      'waiting_extension',
      'collecting',
      'enriching',
      'importing',
      'post_processing',
    ].includes(j.status),
  );

  useEffect(() => {
    if (!hasActiveJobs) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch('/api/search/jobs');
        if (!res.ok) return;
        const data = (await res.json()) as { jobs: SearchJobRecord[] };
        const nextJobs = data.jobs ?? [];
        setSearchJobs(nextJobs);
        const stillRunning = nextJobs.some((j) =>
          [
            'initializing',
            'connecting',
            'waiting_extension',
            'collecting',
            'enriching',
            'importing',
            'post_processing',
          ].includes(j.status),
        );
        if (!stillRunning) {
          await loadAll();
          await recheckIntegrations();
        }
      } catch {
        // ignore transient poll error
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [hasActiveJobs, loadAll, recheckIntegrations]);

  const hasQueueWork =
    (automationStatus?.counts.pending ?? 0) > 0 || (automationStatus?.counts.running ?? 0) > 0;

  useEffect(() => {
    if (activeSection !== 'automation' && !hasQueueWork) return;
    const timer = setInterval(() => {
      void loadAutomation();
    }, 3000);
    return () => clearInterval(timer);
  }, [activeSection, hasQueueWork, loadAutomation]);

  const handleSortChange = (col: string) => {
    if (sortBy === col) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir('desc');
    }
  };

  const handleSaveBusiness = async (payload: Record<string, unknown>, id?: number) => {
    const res = await fetch(id ? `/api/businesses/${id}` : '/api/businesses', {
      method: id ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to save record');
    }
    setFeedback({
      type: 'success',
      message: id ? 'Запись компании обновлена в SQLite.' : 'Компания сохранена в SQLite.',
    });
    await loadAll();
  };

  const handleDeleteBusiness = async (id: number) => {
    const res = await fetch(`/api/businesses/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: 'error', message: data.error || 'Delete failed.' });
      return;
    }
    if (inspectedBusinessId === id) setInspectedBusinessId(null);
    setFeedback({ type: 'success', message: 'Запись удалена из SQLite.' });
    await loadAll();
  };

  const handleBulkDelete = async (ids: number[]) => {
    const res = await fetch('/api/businesses/bulk-delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: 'error', message: data.error || 'Bulk delete failed.' });
      return;
    }
    setFeedback({
      type: 'success',
      message: `Удалено записей: ${data.deletedCount}.`,
    });
    await loadAll();
  };

  const handleAuditWebsite = async (businessId: number) => {
    setBusyActionId(`audit-${businessId}`);
    setFeedback(null);
    try {
      const res = await fetch(`/api/audits/${businessId}`, { method: 'POST' });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        setFeedback({ type: 'error', message: String(data.error || 'Website audit failed.') });
        return;
      }
      const audit = data.audit as {
        reachable: boolean;
        auditScore: number;
        httpStatus: number | null;
        errorMessage: string | null;
      };
      setFeedback({
        type: audit?.reachable ? 'success' : 'error',
        message: audit?.reachable
          ? `Аудит завершён: HTTP ${audit.httpStatus}, оценка ${audit.auditScore}/100.`
          : `Сайт недоступен: ${audit?.errorMessage || 'unknown error'}`,
      });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Website audit request failed.' });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleRunAiAnalysis = async (
    businessId: number,
    providerOverride?: AiProvider,
    model?: string,
  ) => {
    setBusyActionId(`analyze-${businessId}`);
    setFeedback(null);
    try {
      const res = await fetch(`/api/ai/analyze/${businessId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: providerOverride ?? settings?.aiProvider ?? 'auto',
          model,
        }),
      });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        setFeedback({ type: 'error', message: String(data.error || 'AI analysis failed.') });
        return;
      }
      const analysis = data.analysis as { lead_score?: number } | undefined;
      setFeedback({
        type: 'success',
        message: `AI Analysis (${String(data.provider || 'AI')}) сохранён в SQLite: Lead Score ${analysis?.lead_score ?? 0}/100.`,
      });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'AI analysis request failed.' });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleEnrichBusiness = async (businessId: number) => {
    setBusyActionId(`enrich-${businessId}`);
    setFeedback(null);
    try {
      const res = await fetch(`/api/businesses/${businessId}/enrich`, { method: 'POST' });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        setFeedback({ type: 'error', message: String(data.error || 'Contact enrichment failed.') });
        return;
      }
      const enr = data.enrichment as
        | { websiteFound?: string | null; emailsFound?: string[]; socialsFound?: string[] }
        | undefined;
      const added =
        (enr?.emailsFound?.length ?? 0) +
        (enr?.socialsFound?.length ?? 0) +
        (enr?.websiteFound ? 1 : 0);
      setFeedback({
        type: 'success',
        message: `Обогащение завершено: найдено новых данных ${added}.`,
      });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Enrichment request failed.' });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleRecalculateScore = async (businessId: number) => {
    setBusyActionId(`score-${businessId}`);
    try {
      const res = await fetch(`/api/scoring/recalculate/${businessId}`, { method: 'POST' });
      if (!res.ok) {
        const data = await readJsonSafe(res);
        setFeedback({ type: 'error', message: String(data.error || 'Failed to recalculate score.') });
        return;
      }
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Score recalculation failed.' });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleRecalculateAll = async () => {
    const res = await fetch('/api/scoring/recalculate-all', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: 'error', message: data.error || 'Recalculation failed.' });
      return;
    }
    setFeedback({
      type: 'success',
      message: `Скоринг пересчитан для ${data.updated} компаний (A: ${data.tierCounts.A}, B: ${data.tierCounts.B}, C: ${data.tierCounts.C}).`,
    });
    await loadAll();
  };

  const handleAddToCrm = async (businessId: number, offerText?: string) => {
    const res = await fetch('/api/crm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        business_id: businessId,
        stage: 'New',
        offer_text: offerText ?? '',
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: 'error', message: data.error || 'Failed to add to CRM.' });
      return;
    }
    setFeedback({ type: 'success', message: 'Компания добавлена в CRM.' });
    await loadAll();
  };

  const handleUpdateCrm = async (
    id: number,
    patch: Partial<Pick<CrmRecord, 'stage' | 'notes' | 'offer_text' | 'follow_up_date'>>,
  ) => {
    const res = await fetch(`/api/crm/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: 'error', message: data.error || 'Failed to update CRM.' });
      return;
    }
    setFeedback({ type: 'success', message: 'CRM-запись обновлена.' });
    await loadAll();
  };

  const handleDeleteCrm = async (id: number) => {
    const res = await fetch(`/api/crm/${id}`, { method: 'DELETE' });
    if (res.ok) {
      setFeedback({ type: 'success', message: 'Удалено из CRM.' });
      await loadAll();
    }
  };

  const handleGenerateOffer = async (crmId: number) => {
    setBusyActionId(`offer-${crmId}`);
    setFeedback(null);
    try {
      const res = await fetch(`/api/crm/${crmId}/generate-offer`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'error', message: data.error || 'Failed to generate offer.' });
        return;
      }
      setFeedback({ type: 'success', message: 'Оффер (4 формата) сгенерирован и сохранён в SQLite.' });
      await loadAll();
    } finally {
      setBusyActionId(null);
    }
  };

  const handleGenerateReport = async (title: string) => {
    const res = await fetch('/api/reports/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: 'error', message: data.error || 'Failed to generate report.' });
      return;
    }
    setFeedback({ type: 'success', message: 'Отчёт сформирован из SQLite.' });
    await loadAll();
  };

  const handleDeleteReport = async (id: number) => {
    const res = await fetch(`/api/reports/${id}`, { method: 'DELETE' });
    if (res.ok) {
      await loadAll();
    }
  };

  const handleSaveSettings = async (next: Partial<SettingsPayload>) => {
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    const data = await res.json();
    if (!res.ok) {
      const msg = data.error || 'Failed to save settings.';
      setFeedback({ type: 'error', message: msg });
      throw new Error(msg);
    }
    setSettings(data);
    await recheckIntegrations();
  };

  const handleStartScraping = async (payload: {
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
  }) => {
    const res = await fetch('/api/search/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to start GeoLeadScraper job.');
    }
    setActiveBatchId(data.batchId);
    const createdJobs = (data.jobs ?? []) as SearchJobRecord[];
    setSearchJobs((prev) => [...createdJobs, ...prev.filter((j) => !createdJobs.some((c) => c.id === j.id))]);
  };

  const handleStopWaiting = async (jobId: number) => {
    const res = await fetch(`/api/search/jobs/${jobId}/stop`, { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      setSearchJobs((prev) => prev.map((j) => (j.id === jobId ? data.job : j)));
    }
  };

  const handleSavePreset = async (kind: 'region' | 'category', label: string) => {
    const res = await fetch('/api/search/presets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, label }),
    });
    if (res.ok) {
      await loadAll();
    }
  };

  const handleDeletePreset = async (id: number) => {
    const res = await fetch(`/api/search/presets/${id}`, { method: 'DELETE' });
    if (res.ok) {
      await loadAll();
    }
  };

  const handleStartHeadlessScraping = async (payload: {
    engine: Exclude<SearchEngine, 'geoleadscraper'>;
    city: string;
    categories: string[];
    limit: number | null;
    queuePipeline: boolean;
  }) => {
    const res = await fetch('/api/search/headless', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Headless collection failed.');
    }
    setFeedback({
      type: 'success',
      message: `Сбор (${payload.engine}) завершён: импортировано ${data.totalImported ?? 0} компаний, в очередь поставлено ${data.queuedTasks ?? 0} задач.`,
    });
    await loadAll();
  };

  const handleToggleWorker = async (enabled: boolean) => {
    try {
      const res = await fetch('/api/automation/worker/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        setFeedback({ type: 'error', message: String(data.error || 'Failed to toggle worker.') });
        return;
      }
      setAutomationStatus(data as unknown as AutomationStatusPayload);
    } catch (err) {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Failed to toggle worker.' });
    }
  };

  const handleRetryFailed = async () => {
    try {
      const res = await fetch('/api/automation/tasks/retry-failed', { method: 'POST' });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        setFeedback({ type: 'error', message: String(data.error || 'Failed to retry tasks.') });
        return;
      }
      setFeedback({ type: 'success', message: `Повторно поставлено в очередь: ${Number(data.retried) || 0}` });
      await loadAutomation();
    } catch (err) {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Failed to retry tasks.' });
    }
  };

  const handleEnqueueBatch = async (
    taskType: 'audit_website' | 'enrich_contacts' | 'recalculate_score' | 'ai_analyze',
  ) => {
    try {
      const res = await fetch('/api/automation/enqueue-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskType, limit: 30 }),
      });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        setFeedback({ type: 'error', message: String(data.error || 'Failed to enqueue tasks.') });
        return;
      }
      setFeedback({ type: 'success', message: `Добавлено задач в очередь (${taskType}): ${Number(data.queued) || 0}` });
      await loadAutomation();
    } catch (err) {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Failed to enqueue tasks.' });
    }
  };

  const handleCreateSchedule = async (payload: {
    name: string;
    engine: SearchEngine;
    city: string;
    categories: string[];
    platform: GeoPlatform;
    limit_count: number;
    interval_minutes: number;
  }) => {
    try {
      const res = await fetch('/api/automation/schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        setFeedback({ type: 'error', message: String(data.error || 'Failed to create schedule.') });
        return;
      }
      setFeedback({ type: 'success', message: 'Расписание автосбора сохранено.' });
      await loadAutomation();
    } catch (err) {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Failed to create schedule.' });
    }
  };

  const handleToggleSchedule = async (id: number, enabled: boolean) => {
    try {
      const res = await fetch(`/api/automation/schedules/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      if (!res.ok) {
        const data = await readJsonSafe(res);
        setFeedback({ type: 'error', message: String(data.error || 'Failed to update schedule.') });
        return;
      }
      await loadAutomation();
    } catch (err) {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Failed to update schedule.' });
    }
  };

  const handleRunScheduleNow = async (id: number) => {
    try {
      const res = await fetch(`/api/automation/schedules/${id}/run-now`, { method: 'POST' });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        setFeedback({ type: 'error', message: String(data.error || 'Failed to execute schedule.') });
        return;
      }
      setFeedback({ type: 'success', message: 'Запланированный сбор запущен.' });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Failed to execute schedule.' });
    }
  };

  const handleDeleteSchedule = async (id: number) => {
    try {
      const res = await fetch(`/api/automation/schedules/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = await readJsonSafe(res);
        setFeedback({ type: 'error', message: String(data.error || 'Failed to delete schedule.') });
        return;
      }
      await loadAutomation();
    } catch (err) {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Failed to delete schedule.' });
    }
  };

  const handleTestApi = async (provider: AiProvider) => {
    const res = await fetch('/api/ai/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'API test failed.');
    }
    return data as { ok: boolean; message: string };
  };

  const handleExportDashboardCsv = () => {
    const csv = exportBusinessesToCsv(businesses);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'leadhunter-sqlite-export.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const inspectedBusiness = businesses.find((b) => b.id === inspectedBusinessId) ?? null;
  const activeBatchJobs = activeBatchId
    ? searchJobs.filter((j) => j.batch_id === activeBatchId)
    : searchJobs.slice(0, 3);

  return (
    <div className="min-h-screen bg-[#111214] text-[#F4F4F5] flex">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        workspaceName={settings?.workspaceName ?? 'Lead Operations'}
        totalCompanies={dashboard.kpis.totalCompanies}
        auditedCount={dashboard.kpis.auditedCount}
        crmCount={dashboard.kpis.crmCount}
        unhandledRepliesCount={unhandledRepliesCount}
        searchJobsCount={searchJobs.length}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0 bg-[#141518]">
        <TopBar
          searchQuery={searchQuery}
          onSearchChange={(q) => {
            setSearchQuery(q);
            if (activeSection !== 'dashboard' && activeSection !== 'leads') {
              setActiveSection('leads');
            }
          }}
          onOpenImport={() => setActiveSection('import')}
          onOpenAddCompany={() => {
            setEditingBusiness(null);
            setFormModalOpen(true);
          }}
          onNavigate={setActiveSection}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          settings={settings}
        />

        <main className="flex-1 p-5 lg:p-7 space-y-5 max-w-[1440px] w-full mx-auto">
          {feedback && (
            <div
              role="status"
              className={`rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-xs ${
                feedback.type === 'error'
                  ? 'bg-[#EF4444]/10 border border-[#EF4444]/30 text-[#EF4444]'
                  : 'bg-[#22C55E]/10 border border-[#22C55E]/30 text-[#22C55E]'
              }`}
            >
              <div className="flex items-center gap-2">
                {feedback.type === 'error' ? (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                )}
                <span>{feedback.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                aria-label="Dismiss notification"
                className="p-1 rounded hover:bg-white/10"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {loading ? (
            <div className="space-y-4">
              <div className="h-8 w-64 rounded-lg bg-[#1A1B1F] animate-pulse" />
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="h-28 rounded-xl bg-[#1A1B1F] border border-[#25272D]" />
                ))}
              </div>
            </div>
          ) : (
            <>
              {activeSection === 'dashboard' && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h1 className="font-display text-[22px] sm:text-2xl font-semibold tracking-tight text-[#F4F4F5]">
                        {settings?.workspaceName ?? 'Lead Operations'}
                      </h1>
                      <p className="text-xs text-[#8E929B] mt-0.5">
                        Реальная статистика из локальной базы данных SQLite
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => setActiveSection('import')}
                        className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#1A1B1F] border border-[#272930] hover:border-[#353842] text-xs font-medium text-[#E4E4E7] hover:text-white transition-colors"
                      >
                        <Upload className="w-3.5 h-3.5 text-[#FF7A45]" />
                        <span>Import File</span>
                      </button>

                      {businesses.length > 0 && (
                        <button
                          type="button"
                          onClick={handleExportDashboardCsv}
                          className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#1A1B1F] border border-[#272930] hover:border-[#353842] text-xs font-medium text-[#E4E4E7] hover:text-white transition-colors"
                        >
                          <Download className="w-3.5 h-3.5 text-[#A1A5B0]" />
                          <span>Export CSV</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <KpiRow kpis={dashboard.kpis} />

                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
                    <div className="xl:col-span-8 flex flex-col">
                      <div className="flex-1 flex flex-col [&>section]:flex-1">
                        <CategoryPerformanceChart
                          categories={dashboard.categoryChart}
                          onOpenImport={() => setActiveSection('import')}
                        />
                      </div>
                    </div>

                    <div className="xl:col-span-4 flex flex-col gap-4">
                      <WebsiteBreakdownCard
                        breakdown={dashboard.websiteBreakdown}
                        totalCompanies={dashboard.kpis.totalCompanies}
                      />
                      <div className="flex-1 flex flex-col [&>section]:flex-1">
                        <PipelineReadinessCard
                          kpis={dashboard.kpis}
                          onNavigate={setActiveSection}
                          onOpenImport={() => setActiveSection('import')}
                        />
                      </div>
                    </div>
                  </div>

                  <RecentAiAnalysesSection
                    analyses={dashboard.recentAnalyses}
                    onNavigate={setActiveSection}
                    onInspectBusiness={(id) => setInspectedBusinessId(id)}
                  />

                  <LeadsTable
                    title="Companies Database"
                    businesses={businesses}
                    categories={categories}
                    searchQuery={searchQuery}
                    onSearchChange={setSearchQuery}
                    categoryFilter={categoryFilter}
                    onCategoryChange={setCategoryFilter}
                    statusFilter={statusFilter}
                    onStatusChange={setStatusFilter}
                    priorityFilter={priorityFilter}
                    onPriorityChange={setPriorityFilter}
                    sortBy={sortBy}
                    sortDir={sortDir}
                    onSortChange={handleSortChange}
                    onInspect={(b) => setInspectedBusinessId(b.id)}
                    onAudit={handleAuditWebsite}
                    onAnalyze={(id) => handleRunAiAnalysis(id)}
                    onDelete={handleDeleteBusiness}
                    onBulkDelete={handleBulkDelete}
                    onAddToCrm={handleAddToCrm}
                    onOpenImport={() => setActiveSection('import')}
                    onOpenAddCompany={() => {
                      setEditingBusiness(null);
                      setFormModalOpen(true);
                    }}
                    busyActionId={busyActionId}
                  />
                </>
              )}

              {activeSection === 'search-companies' && (
                <SearchCompaniesView
                  presets={searchPresets}
                  integrationStatus={integrationStatus}
                  engineSources={engineSources}
                  activeJobs={activeBatchJobs}
                  prefill={searchPrefill}
                  onClearPrefill={() => setSearchPrefill(null)}
                  onStartScraping={handleStartScraping}
                  onStartHeadlessScraping={handleStartHeadlessScraping}
                  onStopWaiting={handleStopWaiting}
                  onSavePreset={handleSavePreset}
                  onDeletePreset={handleDeletePreset}
                  onOpenIntegrationStatus={() => setActiveSection('integration-status')}
                  onOpenLeads={() => setActiveSection('leads')}
                />
              )}

              {activeSection === 'search-history' && (
                <SearchHistoryView
                  jobs={searchJobs}
                  onRepeatSearch={(prefill) => {
                    setSearchPrefill(prefill);
                    setActiveSection('search-companies');
                  }}
                  onNavigateToSearch={() => setActiveSection('search-companies')}
                />
              )}

              {activeSection === 'integration-status' && (
                <IntegrationStatusView
                  status={integrationStatus}
                  engineSources={engineSources}
                  engineDiagnostics={engineDiagnostics}
                  checking={checkingIntegrations}
                  onRecheck={recheckIntegrations}
                  onOpenSettings={() => setActiveSection('settings')}
                />
              )}

              {activeSection === 'leads' && (
                <LeadsTable
                  title="Leads Database"
                  businesses={businesses}
                  categories={categories}
                  searchQuery={searchQuery}
                  onSearchChange={setSearchQuery}
                  categoryFilter={categoryFilter}
                  onCategoryChange={setCategoryFilter}
                  statusFilter={statusFilter}
                  onStatusChange={setStatusFilter}
                  priorityFilter={priorityFilter}
                  onPriorityChange={setPriorityFilter}
                  sortBy={sortBy}
                  sortDir={sortDir}
                  onSortChange={handleSortChange}
                  onInspect={(b) => setInspectedBusinessId(b.id)}
                  onAudit={handleAuditWebsite}
                  onAnalyze={(id) => handleRunAiAnalysis(id)}
                  onDelete={handleDeleteBusiness}
                  onBulkDelete={handleBulkDelete}
                  onAddToCrm={handleAddToCrm}
                  onOpenImport={() => setActiveSection('import')}
                  onOpenAddCompany={() => {
                    setEditingBusiness(null);
                    setFormModalOpen(true);
                  }}
                  busyActionId={busyActionId}
                />
              )}

              {activeSection === 'import' && (
                <ImportView
                  onImportComplete={loadAll}
                  onNavigateToLeads={() => setActiveSection('leads')}
                />
              )}

              {activeSection === 'website-audit' && (
                <WebsiteAuditView
                  audits={audits}
                  candidates={auditCandidates}
                  onRunAudit={handleAuditWebsite}
                  onNavigateToImport={() => setActiveSection('import')}
                  busyId={busyActionId}
                />
              )}

              {activeSection === 'ai-analysis' && (
                <AiAnalysisView
                  analyses={analyses}
                  businesses={businesses}
                  provider={settings?.aiProvider ?? 'auto'}
                  providersStatus={
                    settings?.providers ?? {
                      geminiConfigured: false,
                      groqConfigured: false,
                      openrouterConfigured: false,
                      ollamaConfigured: false,
                    }
                  }
                  onRunAnalysis={handleRunAiAnalysis}
                  onNavigateToImport={() => setActiveSection('import')}
                  onNavigateToSettings={() => setActiveSection('settings')}
                  busyId={busyActionId}
                />
              )}

              {activeSection === 'ai-recommendations' && (
                <AiRecommendationsView
                  onInspect={(b) => setInspectedBusinessId(b.id)}
                  onAudit={handleAuditWebsite}
                  onAnalyze={(id) => handleRunAiAnalysis(id)}
                  onEnrich={handleEnrichBusiness}
                  onAddToCrm={handleAddToCrm}
                  onNavigateToSearch={() => setActiveSection('search-companies')}
                  busyActionId={busyActionId}
                  refreshSignal={refreshSignal}
                />
              )}

              {activeSection === 'competitor-analysis' && (
                <CompetitorAnalysisView
                  businesses={businesses}
                  onInspect={(b) => setInspectedBusinessId(b.id)}
                  onNavigateToImport={() => setActiveSection('import')}
                />
              )}

              {activeSection === 'automation' && (
                <AutomationView
                  status={automationStatus}
                  onRefresh={loadAutomation}
                  onToggleWorker={handleToggleWorker}
                  onRetryFailed={handleRetryFailed}
                  onEnqueueBatch={handleEnqueueBatch}
                  onCreateSchedule={handleCreateSchedule}
                  onToggleSchedule={handleToggleSchedule}
                  onRunScheduleNow={handleRunScheduleNow}
                  onDeleteSchedule={handleDeleteSchedule}
                />
              )}

              {activeSection === 'crm' && (
                <CrmView
                  records={crmRecords}
                  availableBusinesses={crmAvailableBusinesses}
                  onAddToCrm={handleAddToCrm}
                  onUpdateCrm={handleUpdateCrm}
                  onDeleteCrm={handleDeleteCrm}
                  onGenerateOffer={handleGenerateOffer}
                  busyId={busyActionId}
                />
              )}

              {activeSection === 'outreach' && (
                <OutreachView
                  businesses={businesses}
                  categories={categories}
                  onNavigate={setActiveSection}
                  onUnhandledRepliesChange={setUnhandledRepliesCount}
                  onNotify={handleOutreachNotify}
                />
              )}

              {activeSection === 'reports' && (
                <ReportsView
                  reports={reports}
                  totalCompanies={dashboard.kpis.totalCompanies}
                  onGenerateReport={handleGenerateReport}
                  onDeleteReport={handleDeleteReport}
                />
              )}

              {activeSection === 'market-intelligence' && (
                <MarketIntelligenceView
                  data={marketIntel}
                  onNavigateToImport={() => setActiveSection('import')}
                />
              )}

              {activeSection === 'settings' && (
                <SettingsView
                  settings={settings}
                  onSaveSettings={handleSaveSettings}
                  onTestApi={handleTestApi}
                  onRecalculateAll={handleRecalculateAll}
                />
              )}
            </>
          )}
        </main>
      </div>

      <BusinessFormModal
        open={formModalOpen}
        initial={editingBusiness}
        onClose={() => setFormModalOpen(false)}
        onSave={handleSaveBusiness}
      />

      <BusinessDetailModal
        business={inspectedBusiness}
        onClose={() => setInspectedBusinessId(null)}
        onEdit={(b) => {
          setEditingBusiness(b);
          setFormModalOpen(true);
        }}
        onAudit={handleAuditWebsite}
        onAnalyze={(id) => handleRunAiAnalysis(id)}
        onEnrich={handleEnrichBusiness}
        onRecalculateScore={handleRecalculateScore}
        onAddToCrm={handleAddToCrm}
        busyAction={busyActionId}
      />
    </div>
  );
}
