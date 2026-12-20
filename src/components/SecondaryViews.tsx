import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  FileBarChart2,
  Globe,
  History,
  Kanban,
  KeyRound,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  AiAnalysisRecord,
  AiProvider,
  BusinessRecord,
  ConcreteAiProvider,
  CrmInteractionRecord,
  CrmRecord,
  CrmStage,
  ReportRecord,
  SecretStatusItem,
  SettingsPayload,
  WebsiteAuditRecord,
} from '../types/dashboard';
import { formatWebsiteStatusLabel, websiteStatusTone } from '../utils/analytics';

/* ---------------- Website Audit View ---------------- */
interface WebsiteAuditViewProps {
  audits: WebsiteAuditRecord[];
  candidates: Array<Pick<BusinessRecord, 'id' | 'name' | 'website' | 'website_status' | 'audit_score'>>;
  onRunAudit: (businessId: number) => Promise<void>;
  onNavigateToImport: () => void;
  busyId: string | null;
}

export const WebsiteAuditView: React.FC<WebsiteAuditViewProps> = ({
  audits,
  candidates,
  onRunAudit,
  onNavigateToImport,
  busyId,
}) => {
  const [selectedId, setSelectedId] = useState<string>('');
  const auditableCandidates = candidates.filter((c) => Boolean(c.website));

  useEffect(() => {
    if (!selectedId && auditableCandidates.length > 0) {
      setSelectedId(String(auditableCandidates[0].id));
    }
  }, [auditableCandidates, selectedId]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#F4F4F5]">Website Audit 2.0</h1>
          <p className="text-xs text-[#8E929B] mt-1">
            HTTP/HTML-проверка с SSRF-защитой: HTTPS, viewport, формы, мессенджеры, онлайн-запись, SPA, robots.txt и PageSpeed.
          </p>
        </div>

        {auditableCandidates.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Select company to audit"
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
              className="h-9 rounded-lg bg-[#1A1B1F] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5]"
            >
              {auditableCandidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.website})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!selectedId || busyId === `audit-${selectedId}`}
              onClick={() => selectedId && onRunAudit(Number(selectedId))}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold disabled:opacity-50"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>{busyId === `audit-${selectedId}` ? 'Checking...' : 'Audit Website'}</span>
            </button>
          </div>
        )}
      </div>

      {audits.length === 0 ? (
        <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-8 text-center">
          <Globe className="w-6 h-6 text-[#8E929B] mx-auto mb-3" />
          <p className="text-sm font-medium text-[#E4E4E7] mb-1">Нет выполненных проверок сайтов</p>
          <p className="text-xs text-[#8E929B] mb-4">
            {candidates.length === 0
              ? 'Сначала импортируйте компании с URL сайтов.'
              : auditableCandidates.length === 0
                ? 'У добавленных компаний не указаны URL сайтов для проверки.'
                : 'Выберите компанию выше и запустите реальный HTTP-аудит.'}
          </p>
          {candidates.length === 0 && (
            <button
              type="button"
              onClick={onNavigateToImport}
              className="px-4 py-2 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold"
            >
              Импортировать компании
            </button>
          )}
        </div>
      ) : (
        <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#25272D] text-[11px] text-[#737782]">
                <th className="py-3 px-4">Company</th>
                <th className="py-3 px-4">URL Checked</th>
                <th className="py-3 px-4">HTTP / Latency</th>
                <th className="py-3 px-4">Conversion &amp; Tech Signals</th>
                <th className="py-3 px-4">Score</th>
                <th className="py-3 px-4">Detected Issues</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#22242A]">
              {audits.map((audit) => {
                const issues = JSON.parse(audit.issues_json || '[]') as string[];
                return (
                  <tr key={audit.id} className="hover:bg-[#202227]/60">
                    <td className="py-3 px-4">
                      <div className="font-medium text-[#E4E4E7]">{audit.business_name}</div>
                      <div className="text-[11px] text-[#737782]">{audit.checked_at.slice(0, 16).replace('T', ' ')}</div>
                    </td>
                    <td className="py-3 px-4 text-[#A1A5B0] max-w-[200px] truncate">{audit.url_checked}</td>
                    <td className="py-3 px-4 tabular-nums">
                      {audit.reachable ? (
                        <span className="text-[#22C55E]">
                          HTTP {audit.http_status} · {audit.response_time_ms}ms
                        </span>
                      ) : (
                        <span className="text-[#EF4444]">Unreachable</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-[11px] text-[#A1A5B0]">
                      {audit.is_https ? 'HTTPS' : 'HTTP'} · {audit.has_viewport_meta ? 'Mobile OK' : 'No Viewport'} ·{' '}
                      {audit.has_contact_form ? 'Form' : 'No Form'} ·{' '}
                      {audit.has_online_booking ? 'Booking' : 'No Booking'}
                    </td>
                    <td className="py-3 px-4 tabular-nums font-semibold">
                      <span className={audit.is_weak ? 'text-[#FF7A45]' : 'text-[#22C55E]'}>
                        {audit.audit_score}/100
                      </span>
                    </td>
                    <td className="py-3 px-4 text-[#A1A5B0] max-w-[260px]">
                      {issues.length === 0 ? 'No issues detected' : issues.join(' · ')}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        disabled={busyId === `audit-${audit.business_id}`}
                        onClick={() => onRunAudit(audit.business_id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#23252B] hover:bg-[#2D3038] text-[#E4E4E7]"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Recheck</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

/* ---------------- AI Analysis View ---------------- */
interface AiAnalysisViewProps {
  analyses: AiAnalysisRecord[];
  businesses: Array<Pick<BusinessRecord, 'id' | 'name' | 'category' | 'city' | 'website_status' | 'audit_score' | 'lead_score'>>;
  provider: AiProvider;
  providersStatus: {
    geminiConfigured: boolean;
    groqConfigured: boolean;
    openrouterConfigured: boolean;
    ollamaConfigured: boolean;
  };
  onRunAnalysis: (businessId: number, provider: AiProvider, model?: string) => Promise<void>;
  onNavigateToImport: () => void;
  onNavigateToSettings: () => void;
  busyId: string | null;
}

export const AiAnalysisView: React.FC<AiAnalysisViewProps> = ({
  analyses,
  businesses,
  provider,
  providersStatus,
  onRunAnalysis,
  onNavigateToImport,
  onNavigateToSettings,
  busyId,
}) => {
  const [selectedBizId, setSelectedBizId] = useState<string>('');
  const [selectedProvider, setSelectedProvider] = useState<AiProvider>(provider);
  const [models, setModels] = useState<Array<{ id: string; label: string }>>([]);
  const [selectedModel, setSelectedModel] = useState<string>('');

  useEffect(() => {
    setSelectedProvider(provider);
  }, [provider]);

  useEffect(() => {
    if (!selectedBizId && businesses.length > 0) {
      setSelectedBizId(String(businesses[0].id));
    }
  }, [businesses, selectedBizId]);

  useEffect(() => {
    if (selectedProvider === 'auto') {
      setModels([]);
      setSelectedModel('');
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/ai/models?provider=${selectedProvider}`);
        if (res.ok && !cancelled) {
          const data = (await res.json()) as { models?: Array<{ id: string; label: string }> };
          const list = data.models ?? [];
          setModels(list);
          setSelectedModel(list[0]?.id ?? '');
        }
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedProvider]);

  const anyConfigured =
    providersStatus.geminiConfigured ||
    providersStatus.groqConfigured ||
    providersStatus.openrouterConfigured ||
    providersStatus.ollamaConfigured;

  const activeConfigured =
    selectedProvider === 'auto'
      ? anyConfigured
      : selectedProvider === 'gemini'
        ? providersStatus.geminiConfigured
        : selectedProvider === 'groq'
          ? providersStatus.groqConfigured
          : selectedProvider === 'openrouter'
            ? providersStatus.openrouterConfigured
            : providersStatus.ollamaConfigured;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#F4F4F5]">AI Analysis</h1>
          <p className="text-xs text-[#8E929B] mt-1">
            Анализ лидов через Gemini, Groq, OpenRouter или Ollama с автопереключением и защитой от инъекций.
          </p>
        </div>

        {businesses.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Select company for AI analysis"
              value={selectedBizId}
              onChange={(e) => setSelectedBizId(e.target.value)}
              className="h-9 rounded-lg bg-[#1A1B1F] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5]"
            >
              {businesses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.city})
                </option>
              ))}
            </select>

            <select
              aria-label="Select AI provider"
              value={selectedProvider}
              onChange={(e) => setSelectedProvider(e.target.value as AiProvider)}
              className="h-9 rounded-lg bg-[#1A1B1F] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5]"
            >
              <option value="auto">Auto Failover</option>
              <option value="gemini">Gemini</option>
              <option value="groq">Groq</option>
              <option value="openrouter">OpenRouter</option>
              <option value="ollama">Ollama (Local)</option>
            </select>

            {selectedProvider !== 'auto' && models.length > 0 && (
              <select
                aria-label="Select AI model"
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                className="h-9 rounded-lg bg-[#1A1B1F] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5] max-w-[200px]"
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              disabled={!selectedBizId || busyId === `analyze-${selectedBizId}`}
              onClick={() =>
                selectedBizId &&
                onRunAnalysis(Number(selectedBizId), selectedProvider, selectedModel || undefined)
              }
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{busyId === `analyze-${selectedBizId}` ? 'Analyzing...' : 'Analyze'}</span>
            </button>
          </div>
        )}
      </div>

      {!activeConfigured && (
        <div className="rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/30 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-[#F59E0B]">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>
              API не настроен для выбранного провайдера. Добавьте ключ в Settings &gt; AI &amp; API Keys.
            </span>
          </div>
          <button
            type="button"
            onClick={onNavigateToSettings}
            className="px-3 py-1.5 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#F4F4F5]"
          >
            Open Settings
          </button>
        </div>
      )}

      {businesses.length === 0 ? (
        <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-8 text-center">
          <Sparkles className="w-6 h-6 text-[#8E929B] mx-auto mb-3" />
          <p className="text-sm font-medium text-[#E4E4E7] mb-1">
            Нет компаний для анализа. Сначала добавьте данные.
          </p>
          <p className="text-xs text-[#8E929B] mb-4">
            Импортируйте CSV, XLSX или JSON, чтобы AI-анализатор мог работать с реальными компаниями.
          </p>
          <button
            type="button"
            onClick={onNavigateToImport}
            className="px-4 py-2 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold"
          >
            Импортировать данные
          </button>
        </div>
      ) : analyses.length === 0 ? (
        <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-8 text-center">
          <Sparkles className="w-6 h-6 text-[#8E929B] mx-auto mb-3" />
          <p className="text-sm font-medium text-[#E4E4E7] mb-1">
            Нет сохранённых результатов AI Analysis
          </p>
          <p className="text-xs text-[#8E929B]">
            Выберите компанию выше и нажмите Analyze. Поддельные результаты не генерируются.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {analyses.map((a) => {
            const opportunities = JSON.parse(a.opportunities_json || '[]') as string[];
            const dataGaps = JSON.parse(a.data_gaps_json || '[]') as string[];
            const problems = a.problems_json
              ? (JSON.parse(a.problems_json) as Array<{ title: string; evidence: string }>)
              : [];
            return (
              <article
                key={a.id}
                className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#F4F4F5]">
                      {a.business_name}
                    </h2>
                    <div className="text-[11px] text-[#737782] mt-0.5">
                      {a.category} · {a.city} · {a.provider}/{a.model} · {a.analyzed_at.slice(0, 16).replace('T', ' ')}
                    </div>
                  </div>
                  <span className="rounded-md bg-[#23252B] px-2.5 py-1 text-xs font-semibold text-[#FF7A45] tabular-nums">
                    Lead Score: {a.lead_score}
                  </span>
                </div>

                <div className="text-xs text-[#D4D6DC] leading-relaxed">{a.summary}</div>

                <div className="rounded-lg bg-[#151619] border border-[#23252B] p-3 text-xs space-y-1.5">
                  <div>
                    <span className="text-[#737782]">Website Assessment: </span>
                    <span className="text-[#E4E4E7]">{a.website_assessment}</span>
                  </div>
                  {a.recommended_service && (
                    <div>
                      <span className="text-[#737782]">Recommended Service: </span>
                      <span className="text-[#E4E4E7] font-medium">{a.recommended_service}</span>
                    </div>
                  )}
                  <div>
                    <span className="text-[#737782]">Recommended Offer: </span>
                    <span className="text-[#22C55E]">{a.recommended_offer}</span>
                  </div>
                </div>

                {problems.length > 0 && (
                  <div>
                    <div className="text-[11px] font-medium text-[#737782] mb-1">Evidence-Grounded Issues</div>
                    <ul className="list-disc pl-4 space-y-0.5 text-xs text-[#A1A5B0]">
                      {problems.map((p, i) => (
                        <li key={i}>
                          <span className="text-[#E4E4E7]">{p.title}:</span> {p.evidence}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {opportunities.length > 0 && (
                  <div>
                    <div className="text-[11px] font-medium text-[#737782] mb-1">Verified Opportunities</div>
                    <ul className="list-disc pl-4 space-y-0.5 text-xs text-[#A1A5B0]">
                      {opportunities.map((op, i) => (
                        <li key={i}>{op}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {dataGaps.length > 0 && (
                  <div className="pt-2 border-t border-[#24262C] text-[11px] text-[#8E929B]">
                    <span className="font-medium text-[#A1A5B0]">Unknown / Not Verified: </span>
                    {dataGaps.join(' · ')}
                  </div>
                )}

                <div className="text-[11px] text-[#737782]">{a.confidence_note}</div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};

/* ---------------- CRM v2 View ---------------- */
interface CrmViewProps {
  records: CrmRecord[];
  availableBusinesses: Array<{ id: number; name: string; category: string; city: string }>;
  onAddToCrm: (businessId: number) => Promise<void>;
  onUpdateCrm: (
    id: number,
    patch: Partial<Pick<CrmRecord, 'stage' | 'notes' | 'offer_text' | 'follow_up_date'>>,
  ) => Promise<void>;
  onDeleteCrm: (id: number) => Promise<void>;
  onGenerateOffer: (id: number) => Promise<void>;
  busyId: string | null;
}

const CRM_STAGES: CrmStage[] = [
  'New',
  'Analyzed',
  'Ready to Contact',
  'Contacted',
  'Replied',
  'Negotiation',
  'Won',
  'Lost',
  'Archived',
];

export const CrmView: React.FC<CrmViewProps> = ({
  records,
  availableBusinesses,
  onAddToCrm,
  onUpdateCrm,
  onDeleteCrm,
  onGenerateOffer,
  busyId,
}) => {
  const [selectedBizId, setSelectedBizId] = useState('');
  const [stageFilter, setStageFilter] = useState<string>('All');
  const [draftNotes, setDraftNotes] = useState<Record<number, string>>({});
  const [draftOffers, setDraftOffers] = useState<Record<number, string>>({});
  const [draftDates, setDraftDates] = useState<Record<number, string>>({});
  const [openHistoryId, setOpenHistoryId] = useState<number | null>(null);
  const [interactionsMap, setInteractionsMap] = useState<Record<number, CrmInteractionRecord[]>>({});
  const [newChannel, setNewChannel] = useState('telegram');
  const [newSummary, setNewSummary] = useState('');
  const [copiedId, setCopiedId] = useState<number | null>(null);

  useEffect(() => {
    if (!selectedBizId && availableBusinesses.length > 0) {
      setSelectedBizId(String(availableBusinesses[0].id));
    }
  }, [availableBusinesses, selectedBizId]);

  const toggleHistory = async (crmId: number) => {
    if (openHistoryId === crmId) {
      setOpenHistoryId(null);
      return;
    }
    setOpenHistoryId(crmId);
    const res = await fetch(`/api/crm/${crmId}/interactions`);
    if (res.ok) {
      const data = (await res.json()) as { interactions?: CrmInteractionRecord[] };
      setInteractionsMap((prev) => ({ ...prev, [crmId]: data.interactions ?? [] }));
    }
  };

  const handleLogInteraction = async (crmId: number) => {
    if (!newSummary.trim()) return;
    const res = await fetch(`/api/crm/${crmId}/interactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channel: newChannel,
        direction: 'outbound',
        summary: newSummary.trim(),
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { interaction: CrmInteractionRecord };
      setInteractionsMap((prev) => ({
        ...prev,
        [crmId]: [data.interaction, ...(prev[crmId] ?? [])],
      }));
      setNewSummary('');
    }
  };

  const visibleRecords =
    stageFilter === 'All' ? records : records.filter((r) => r.stage === stageFilter);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#F4F4F5]">CRM Pipeline v2</h1>
          <p className="text-xs text-[#8E929B] mt-1">
            9-этапная воронка продаж, история касаний (Telegram/Email/Звонки) и многоформатные офферы в SQLite.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter CRM stage"
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value)}
            className="h-9 rounded-lg bg-[#1A1B1F] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5]"
          >
            <option value="All">All Stages ({records.length})</option>
            {CRM_STAGES.map((st) => (
              <option key={st} value={st}>
                {st} ({records.filter((r) => r.stage === st).length})
              </option>
            ))}
          </select>

          {availableBusinesses.length > 0 && (
            <div className="flex items-center gap-2">
              <select
                aria-label="Select business to add to CRM"
                value={selectedBizId}
                onChange={(e) => setSelectedBizId(e.target.value)}
                className="h-9 rounded-lg bg-[#1A1B1F] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5]"
              >
                {availableBusinesses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.city})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!selectedBizId}
                onClick={() => selectedBizId && onAddToCrm(Number(selectedBizId))}
                className="h-9 px-4 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold"
              >
                + Add to CRM
              </button>
            </div>
          )}
        </div>
      </div>

      {visibleRecords.length === 0 ? (
        <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-8 text-center">
          <Kanban className="w-6 h-6 text-[#8E929B] mx-auto mb-3" />
          <p className="text-sm font-medium text-[#E4E4E7] mb-1">CRM-список пуст</p>
          <p className="text-xs text-[#8E929B]">
            Добавьте компанию из Leads Database или выберите её выше.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {visibleRecords.map((rec) => {
            const noteVal = draftNotes[rec.id] ?? rec.notes;
            const offerVal = draftOffers[rec.id] ?? rec.offer_text;
            const dateVal = draftDates[rec.id] ?? (rec.follow_up_date ?? '');
            const isHistOpen = openHistoryId === rec.id;
            const interactions = interactionsMap[rec.id] ?? [];

            return (
              <article
                key={rec.id}
                className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#F4F4F5]">
                      {rec.business_name}
                      {rec.priority_tier && (
                        <span className="ml-2 text-xs text-[#22C55E]">[Tier {rec.priority_tier}]</span>
                      )}
                    </h2>
                    <div className="text-xs text-[#8E929B] mt-0.5">
                      {rec.category} · {rec.city} ·{' '}
                      <span className={websiteStatusTone(rec.website_status)}>
                        {formatWebsiteStatusLabel(rec.website_status)}
                      </span>
                      {rec.lead_score !== null && ` · Lead Score: ${rec.lead_score}`}
                      {rec.phone && ` · ${rec.phone}`}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={`CRM stage for ${rec.business_name}`}
                      value={rec.stage}
                      onChange={(e) => onUpdateCrm(rec.id, { stage: e.target.value as CrmStage })}
                      className="h-8 rounded-lg bg-[#141518] border border-[#2B2D35] px-2.5 text-xs text-[#F4F4F5]"
                    >
                      {CRM_STAGES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      disabled={busyId === `offer-${rec.id}`}
                      onClick={() => onGenerateOffer(rec.id)}
                      className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#FF7A45]"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{busyId === `offer-${rec.id}` ? 'Generating...' : '4-Format Offer'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void toggleHistory(rec.id)}
                      className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-[#23252B] hover:bg-[#2E313A] text-xs font-medium text-[#E4E4E7]"
                    >
                      <History className="w-3.5 h-3.5" />
                      <span>History ({rec.interactions_count ?? interactions.length})</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteCrm(rec.id)}
                      aria-label={`Remove ${rec.business_name} from CRM`}
                      className="p-1.5 rounded text-[#8E929B] hover:text-[#EF4444]"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {offerVal && (
                  <div className="rounded-lg bg-[#151619] border border-[#24262C] p-3 text-xs space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-[#FF7A45] font-medium">
                        Outreach Offer Draft
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(offerVal).catch(() => {});
                          setCopiedId(rec.id);
                          setTimeout(() => setCopiedId(null), 1500);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#23252B] text-[11px] text-[#E4E4E7]"
                      >
                        {copiedId === rec.id ? <Check className="w-3 h-3 text-[#22C55E]" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedId === rec.id ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                    <textarea
                      rows={4}
                      value={offerVal}
                      onChange={(e) => setDraftOffers((p) => ({ ...p, [rec.id]: e.target.value }))}
                      className="w-full rounded bg-[#111214] border border-[#262830] p-2 text-xs text-[#E4E4E7]"
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-end gap-3">
                  <div className="flex-1 min-w-[220px]">
                    <label htmlFor={`crm-note-${rec.id}`} className="block text-[11px] text-[#737782] mb-1">
                      Notes
                    </label>
                    <input
                      id={`crm-note-${rec.id}`}
                      type="text"
                      value={noteVal}
                      onChange={(e) => setDraftNotes((p) => ({ ...p, [rec.id]: e.target.value }))}
                      placeholder="Real call / outreach notes..."
                      className="w-full h-8.5 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5]"
                    />
                  </div>
                  <div className="w-40">
                    <label htmlFor={`crm-date-${rec.id}`} className="block text-[11px] text-[#737782] mb-1">
                      Follow-up Date
                    </label>
                    <input
                      id={`crm-date-${rec.id}`}
                      type="date"
                      value={dateVal}
                      onChange={(e) => setDraftDates((p) => ({ ...p, [rec.id]: e.target.value }))}
                      className="w-full h-8.5 rounded-lg bg-[#141518] border border-[#2B2D35] px-2.5 text-xs text-[#F4F4F5]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateCrm(rec.id, {
                        notes: noteVal,
                        offer_text: offerVal,
                        follow_up_date: dateVal || null,
                      })
                    }
                    className="inline-flex items-center gap-1 h-8.5 px-3 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Save</span>
                  </button>
                </div>

                {isHistOpen && (
                  <div className="rounded-lg bg-[#141518] border border-[#25272D] p-3 space-y-2.5 text-xs">
                    <div className="font-medium text-[#E4E4E7]">История касаний</div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={newChannel}
                        onChange={(e) => setNewChannel(e.target.value)}
                        className="h-8 rounded bg-[#1A1B1F] border border-[#2B2D35] px-2 text-xs text-[#F4F4F5]"
                      >
                        <option value="telegram">Telegram</option>
                        <option value="whatsapp">WhatsApp</option>
                        <option value="email">Email</option>
                        <option value="phone">Звонок</option>
                      </select>
                      <input
                        type="text"
                        value={newSummary}
                        onChange={(e) => setNewSummary(e.target.value)}
                        placeholder="Результат касания (например: Отправлено КП в Telegram)..."
                        className="flex-1 min-w-[200px] h-8 rounded bg-[#1A1B1F] border border-[#2B2D35] px-2.5 text-xs text-[#F4F4F5]"
                      />
                      <button
                        type="button"
                        onClick={() => void handleLogInteraction(rec.id)}
                        className="h-8 px-3 rounded bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#F4F4F5]"
                      >
                        Log Touch
                      </button>
                    </div>
                    {interactions.length === 0 ? (
                      <div className="text-[#8E929B]">Касания ещё не зафиксированы.</div>
                    ) : (
                      <ul className="space-y-1.5 max-h-40 overflow-y-auto">
                        {interactions.map((item) => (
                          <li key={item.id} className="text-[11px] text-[#A1A5B0] flex justify-between gap-2">
                            <span>
                              <span className="font-mono text-[#FF7A45] uppercase mr-1.5">[{item.channel}]</span>
                              {item.summary}
                            </span>
                            <span className="text-[#737782] shrink-0">
                              {item.created_at.slice(0, 16).replace('T', ' ')}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};

/* ---------------- Reports View ---------------- */
interface ReportsViewProps {
  reports: ReportRecord[];
  totalCompanies: number;
  onGenerateReport: (title: string) => Promise<void>;
  onDeleteReport: (id: number) => Promise<void>;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  reports,
  totalCompanies,
  onGenerateReport,
  onDeleteReport,
}) => {
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onGenerateReport(title.trim());
      setTitle('');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadSnapshot = (rep: ReportRecord) => {
    const blob = new Blob([rep.snapshot_json], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `leadhunter-report-${rep.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#F4F4F5]">Reports &amp; Exports</h1>
          <p className="text-xs text-[#8E929B] mt-1">
            Снимки отчётов и профессиональный экспорт в XLSX и PDF (с кириллицей) из SQLite.
          </p>
        </div>

        {totalCompanies > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/api/export/xlsx"
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#1A1B1F] border border-[#272930] hover:border-[#363842] text-xs font-medium text-[#E4E4E7]"
            >
              <Download className="w-3.5 h-3.5 text-[#22C55E]" />
              <span>Export Full XLSX</span>
            </a>
            <a
              href="/api/export/pdf"
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#1A1B1F] border border-[#272930] hover:border-[#363842] text-xs font-medium text-[#E4E4E7]"
            >
              <Download className="w-3.5 h-3.5 text-[#FF7A45]" />
              <span>Export Full PDF</span>
            </a>
          </div>
        )}
      </div>

      {totalCompanies > 0 && (
        <form
          onSubmit={handleGenerate}
          className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-4 flex flex-wrap items-end gap-3"
        >
          <div className="flex-1 min-w-[220px]">
            <label htmlFor="report-title-input" className="block text-[11px] text-[#8E929B] mb-1">
              Report Title (optional)
            </label>
            <input
              id="report-title-input"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Gomel Barbershops Snapshot"
              className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5]"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="h-9 px-4 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold disabled:opacity-50"
          >
            {busy ? 'Generating...' : 'Generate Report'}
          </button>
        </form>
      )}

      {reports.length === 0 ? (
        <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-8 text-center">
          <FileBarChart2 className="w-6 h-6 text-[#8E929B] mx-auto mb-3" />
          <p className="text-sm font-medium text-[#E4E4E7] mb-1">
            Отчёты появятся после проведения анализа
          </p>
          <p className="text-xs text-[#8E929B]">
            {totalCompanies === 0
              ? 'Сначала импортируйте компании, затем сформируйте отчёт по реальной базе.'
              : 'Нажмите Generate Report выше, чтобы сохранить срез текущих метрик SQLite.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {reports.map((rep) => (
            <article
              key={rep.id}
              className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-4 flex items-center justify-between gap-4"
            >
              <div className="min-w-0">
                <h2 className="font-display text-sm font-semibold text-[#F4F4F5] truncate">
                  {rep.title}
                </h2>
                <p className="text-xs text-[#8E929B] tabular-nums mt-1">
                  Companies: {rep.total_companies} · Audited: {rep.audited_count} · AI Analyzed:{' '}
                  {rep.analyzed_count} · Avg Lead: {rep.avg_lead_score}
                </p>
                <p className="text-[11px] text-[#737782] mt-0.5">
                  Created {rep.created_at.slice(0, 16).replace('T', ' ')}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDownloadSnapshot(rep)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#F4F4F5]"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>JSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteReport(rep.id)}
                  aria-label={`Delete report ${rep.title}`}
                  className="p-1.5 rounded text-[#8E929B] hover:text-[#EF4444]"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
};

/* ---------------- Market Intelligence View ---------------- */
interface MarketIntelligenceViewProps {
  data: {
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
  };
  onNavigateToImport: () => void;
}

export const MarketIntelligenceView: React.FC<MarketIntelligenceViewProps> = ({
  data,
  onNavigateToImport,
}) => (
  <div className="space-y-5">
    <div>
      <h1 className="font-display text-2xl font-semibold text-[#F4F4F5]">Market Intelligence</h1>
      <p className="text-xs text-[#8E929B] mt-1">
        Реальная статистика по собранным компаниям из SQLite в разрезе категорий и городов.
      </p>
    </div>

    {data.byCategory.length === 0 ? (
      <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-8 text-center">
        <BarChart3 className="w-6 h-6 text-[#8E929B] mx-auto mb-3" />
        <p className="text-sm font-medium text-[#E4E4E7] mb-1">
          Пока нет данных для Market Intelligence
        </p>
        <p className="text-xs text-[#8E929B] mb-4">
          Импортируйте компании, чтобы увидеть реальное распределение по нишам и городам.
        </p>
        <button
          type="button"
          onClick={onNavigateToImport}
          className="px-4 py-2 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold"
        >
          Импортировать данные
        </button>
      </div>
    ) : (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 rounded-xl bg-[#1A1B1F] border border-[#25272D] overflow-x-auto">
          <div className="p-4 border-b border-[#25272D] font-display text-sm font-semibold text-[#F4F4F5]">
            По категориям
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#25272D] text-[11px] text-[#737782]">
                <th className="py-2.5 px-4">Category</th>
                <th className="py-2.5 px-4">Companies</th>
                <th className="py-2.5 px-4">No Website</th>
                <th className="py-2.5 px-4">Weak Website</th>
                <th className="py-2.5 px-4">Avg Rating</th>
                <th className="py-2.5 px-4">Avg Audit</th>
                <th className="py-2.5 px-4">Avg Lead</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#22242A] tabular-nums">
              {data.byCategory.map((row) => (
                <tr key={row.category} className="hover:bg-[#202227]/60">
                  <td className="py-2.5 px-4 font-medium text-[#E4E4E7]">{row.category}</td>
                  <td className="py-2.5 px-4 text-[#E4E4E7]">{row.count}</td>
                  <td className="py-2.5 px-4 text-[#F59E0B]">{row.no_website_count}</td>
                  <td className="py-2.5 px-4 text-[#FF7A45]">{row.weak_website_count}</td>
                  <td className="py-2.5 px-4 text-[#A1A5B0]">
                    {row.avg_rating !== null ? row.avg_rating.toFixed(1) : '—'}
                  </td>
                  <td className="py-2.5 px-4 text-[#A1A5B0]">
                    {row.avg_audit_score !== null ? Math.round(row.avg_audit_score) : '—'}
                  </td>
                  <td className="py-2.5 px-4 text-[#22C55E]">
                    {row.avg_lead_score !== null ? Math.round(row.avg_lead_score) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="lg:col-span-4 rounded-xl bg-[#1A1B1F] border border-[#25272D] p-4 space-y-3">
          <h2 className="font-display text-sm font-semibold text-[#F4F4F5]">Города</h2>
          <div className="divide-y divide-[#22242A] text-xs">
            {data.byCity.map((c) => (
              <div key={c.city} className="py-2.5 flex items-center justify-between gap-3">
                <div>
                  <div className="font-medium text-[#E4E4E7]">{c.city}</div>
                  <div className="text-[11px] text-[#737782] tabular-nums">
                    Без/со слабым сайтом: {c.opportunity_count}
                  </div>
                </div>
                <span className="font-semibold text-[#F4F4F5] tabular-nums">{c.count}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    )}
  </div>
);

/* ---------------- Settings v2 View (4 Tabs + Encrypted Secrets Vault) ---------------- */
type SettingsTab = 'ai_keys' | 'scoring' | 'automation' | 'database';

const SECRET_META: Array<{ keyName: string; label: string; placeholder: string }> = [
  { keyName: 'GEMINI_API_KEY', label: 'Google Gemini API Key', placeholder: 'AIza... or AQ....' },
  { keyName: 'GROQ_API_KEY', label: 'Groq Cloud API Key', placeholder: 'gsk_...' },
  { keyName: 'OPENROUTER_API_KEY', label: 'OpenRouter API Key', placeholder: 'sk-or-v1-...' },
  { keyName: 'OLLAMA_BASE_URL', label: 'Ollama Base URL (Local)', placeholder: 'http://localhost:11434' },
  { keyName: 'PAGESPEED_API_KEY', label: 'Google PageSpeed Insights Key', placeholder: 'Optional API key' },
  { keyName: 'JINA_API_KEY', label: 'Jina Reader API Key (SPA)', placeholder: 'Optional jina_...' },
  { keyName: 'SERPER_API_KEY', label: 'Serper.dev Search & Maps Key', placeholder: 'Serper API key' },
  { keyName: 'FOURSQUARE_API_KEY', label: 'Foursquare Places API Key', placeholder: 'fsq3...' },
  { keyName: 'HUNTER_API_KEY', label: 'Hunter.io Domain Search Key', placeholder: 'Hunter API key' },
  { keyName: 'GOOGLE_PLACES_API_KEY', label: 'Google Places API (New) Key', placeholder: 'AIza...' },
  { keyName: 'TWOGIS_API_KEY', label: '2GIS Catalog API 3.0 Key', placeholder: '2GIS API key' },
  { keyName: 'YANDEX_MAPS_API_KEY', label: 'Yandex Geosearch API Key', placeholder: 'Yandex API key' },
  { keyName: 'AVITO_CLIENT_ID', label: 'Avito API Client ID (optional)', placeholder: 'Avito client_id' },
  { keyName: 'AVITO_CLIENT_SECRET', label: 'Avito API Client Secret (optional)', placeholder: 'Avito client_secret' },
  { keyName: 'VK_ACCESS_TOKEN', label: 'VK API Service/Access Token', placeholder: 'vk1.a...' },
  { keyName: 'TELEGRAM_BOT_TOKEN', label: 'Telegram Bot Token', placeholder: '123456:ABC-DEF...' },
  { keyName: 'TELEGRAM_CHAT_ID', label: 'Telegram Target Chat ID', placeholder: '-100... or user id' },
  { keyName: 'OUTBOUND_WEBHOOK_URL', label: 'Outbound Webhook URL', placeholder: 'https://hooks.example.com/...' },
];

interface SettingsViewProps {
  settings: SettingsPayload | null;
  onSaveSettings: (next: Partial<SettingsPayload>) => Promise<void>;
  onTestApi: (provider: AiProvider) => Promise<{ ok: boolean; message: string }>;
  onRecalculateAll: () => Promise<void>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onSaveSettings,
  onTestApi,
  onRecalculateAll,
}) => {
  const [tab, setTab] = useState<SettingsTab>('ai_keys');
  const [workspaceName, setWorkspaceName] = useState(settings?.workspaceName ?? 'Lead Operations');
  const [aiProvider, setAiProvider] = useState<AiProvider>(settings?.aiProvider ?? 'auto');
  const [aiModels, setAiModels] = useState<Record<ConcreteAiProvider, string>>(
    settings?.aiModels ?? {
      gemini: 'gemini-4-hydrogen',
      groq: 'openai/gpt-oss-120b',
      openrouter: 'openrouter/free',
      ollama: 'llama3.2',
    },
  );
  const [modelOptions, setModelOptions] = useState<Array<{ id: string; label: string }>>([]);
  const [threshold, setThreshold] = useState<number>(settings?.weakWebsiteThreshold ?? 60);
  const [minAutoAiScore, setMinAutoAiScore] = useState<number>(settings?.minAutoAiScore ?? 65);
  const [aiRpmDelayMs, setAiRpmDelayMs] = useState<number>(settings?.aiRpmDelayMs ?? 3500);
  const [autoPipelineOnImport, setAutoPipelineOnImport] = useState<boolean>(
    settings?.autoPipelineOnImport ?? true,
  );
  const [autoAiOnImport, setAutoAiOnImport] = useState<boolean>(
    settings?.autoAiOnImport ?? false,
  );
  const [maxAutoAiPerDay, setMaxAutoAiPerDay] = useState<number>(
    settings?.maxAutoAiPerDay ?? 15,
  );
  const [workerEnabled, setWorkerEnabled] = useState<boolean>(settings?.workerEnabled ?? true);
  const [weights, setWeights] = useState(
    settings?.scoringWeights ?? {
      need: 35,
      commercial: 25,
      activity: 25,
      contactability: 15,
      priorityAMin: 75,
      priorityBMin: 55,
    },
  );
  const [geoUrl, setGeoUrl] = useState<string>(
    settings?.geoleadscraperBackendUrl ?? 'http://localhost:5050',
  );
  const [geoMcpPath, setGeoMcpPath] = useState<string>(settings?.geoleadscraperMcpPath ?? '');

  // Encrypted Secrets Vault state (never holds plaintext from server; only user-typed drafts)
  const [secretsStatus, setSecretsStatus] = useState<SecretStatusItem[]>([]);
  const [secretDrafts, setSecretDrafts] = useState<Record<string, string>>({});
  const [savingSecrets, setSavingSecrets] = useState(false);

  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [settingsError, setSettingsError] = useState('');
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [testingProvider, setTestingProvider] = useState<string | null>(null);
  const [integrityResult, setIntegrityResult] = useState<{
    ok: boolean;
    result: string[];
    pageCount: number;
    sizeBytes: number;
  } | null>(null);

  const fetchSecretsStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/settings/secrets');
      if (res.ok) {
        const data = (await res.json()) as { secrets?: SecretStatusItem[] };
        setSecretsStatus(data.secrets ?? []);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void fetchSecretsStatus();
  }, [fetchSecretsStatus]);

  useEffect(() => {
    if (settings) {
      setWorkspaceName(settings.workspaceName);
      setAiProvider(settings.aiProvider);
      setAiModels(settings.aiModels);
      setThreshold(settings.weakWebsiteThreshold);
      setMinAutoAiScore(settings.minAutoAiScore);
      setAiRpmDelayMs(settings.aiRpmDelayMs);
      setAutoPipelineOnImport(settings.autoPipelineOnImport);
      setAutoAiOnImport(settings.autoAiOnImport ?? false);
      setMaxAutoAiPerDay(settings.maxAutoAiPerDay ?? 15);
      setWorkerEnabled(settings.workerEnabled);
      setWeights(settings.scoringWeights);
      setGeoUrl(settings.geoleadscraperBackendUrl || 'http://localhost:5050');
      setGeoMcpPath(settings.geoleadscraperMcpPath || '');
    }
  }, [settings]);

  useEffect(() => {
    if (aiProvider === 'auto') {
      setModelOptions([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/ai/models?provider=${aiProvider}`);
        if (res.ok && !cancelled) {
          const data = (await res.json()) as { models?: Array<{ id: string; label: string }> };
          setModelOptions(data.models ?? []);
        }
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [aiProvider]);

  const buildSecretsPayload = (): Record<string, string> | null => {
    const payload: Record<string, string> = {};
    for (const [k, v] of Object.entries(secretDrafts)) {
      const trimmed = v.trim();
      if (!trimmed) continue;
      if (k === 'OLLAMA_BASE_URL' || k === 'OUTBOUND_WEBHOOK_URL') {
        try {
          const parsed = new URL(trimmed);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            setSavedMsg('');
            setSettingsError(`${k}: допустимы только протоколы http:// и https://.`);
            return null;
          }
        } catch {
          setSavedMsg('');
          setSettingsError(`${k}: введите корректный URL (например https://...).`);
          return null;
        }
      } else if (/[^\x21-\x7E]/.test(trimmed)) {
        setSavedMsg('');
        setSettingsError(
          `${k}: ключ должен содержать только латинские/ASCII символы без пробелов и кириллицы.`,
        );
        return null;
      }
      payload[k] = trimmed;
    }
    return payload;
  };

  const persistSecretPayload = async (payload: Record<string, string>): Promise<boolean> => {
    if (Object.keys(payload).length === 0) return true;
    setSavingSecrets(true);
    try {
      const res = await fetch('/api/settings/secrets', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secrets: payload }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        secrets?: SecretStatusItem[];
        error?: string;
      };
      if (!res.ok) {
        setSettingsError(data.error || 'Не удалось проверить или сохранить API-ключи.');
        return false;
      }
      setSecretsStatus(data.secrets ?? []);
      setSecretDrafts({});
      return true;
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : 'Ошибка сети при сохранении ключей.');
      return false;
    } finally {
      setSavingSecrets(false);
    }
  };

  const handleSave = async (recalcAfter = false) => {
    setSaving(true);
    setSavedMsg('');
    setSettingsError('');
    try {
      const pendingKeys = buildSecretsPayload();
      if (pendingKeys === null) {
        return;
      }
      const hasPendingKeys = Object.keys(pendingKeys).length > 0;
      if (hasPendingKeys) {
        const ok = await persistSecretPayload(pendingKeys);
        if (!ok) return;
      }

      await onSaveSettings({
        workspaceName,
        aiProvider,
        aiModels,
        weakWebsiteThreshold: threshold,
        minAutoAiScore,
        aiRpmDelayMs,
        autoPipelineOnImport,
        autoAiOnImport,
        maxAutoAiPerDay,
        workerEnabled,
        scoringWeights: weights,
        geoleadscraperBackendUrl: geoUrl,
        geoleadscraperMcpPath: geoMcpPath,
      });
      if (recalcAfter) {
        await onRecalculateAll();
      }
      setSavedMsg(
        recalcAfter
          ? 'Настройки сохранены и все скоры пересчитаны'
          : hasPendingKeys
            ? 'Настройки и API-ключи сохранены и зашифрованы (AES-256-GCM)'
            : 'Настройки сохранены в SQLite',
      );
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : 'Не удалось сохранить настройки.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSecrets = async () => {
    setSavedMsg('');
    setSettingsError('');
    const payload = buildSecretsPayload();
    if (payload === null || Object.keys(payload).length === 0) return;
    const ok = await persistSecretPayload(payload);
    if (!ok) return;
    setSavedMsg('Ключи проверены, зашифрованы (AES-256-GCM) и сохранены на сервере');
    await onSaveSettings({});
  };

  const handleClearSecret = async (keyName: string) => {
    setSavedMsg('');
    setSettingsError('');
    try {
      const res = await fetch(`/api/settings/secrets/${encodeURIComponent(keyName)}`, {
        method: 'DELETE',
      });
      const data = (await res.json().catch(() => ({}))) as {
        secrets?: SecretStatusItem[];
        error?: string;
      };
      if (!res.ok) {
        setSettingsError(data.error || `Не удалось удалить ключ ${keyName}.`);
        return;
      }
      setSecretsStatus(data.secrets ?? []);
      setSavedMsg(`Ключ ${keyName} удалён из зашифрованного хранилища`);
      await onSaveSettings({});
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : `Ошибка при удалении ключа ${keyName}.`);
    }
  };

  const handleTestProvider = async (prov: AiProvider) => {
    setTestingProvider(prov);
    setTestResult(null);
    try {
      const res = await onTestApi(prov);
      setTestResult({ ok: res.ok, text: res.message });
    } catch (err) {
      setTestResult({ ok: false, text: err instanceof Error ? err.message : 'Test failed' });
    } finally {
      setTestingProvider(null);
    }
  };

  const handleTestIntegration = async (kind: 'telegram' | 'webhook') => {
    setTestingProvider(kind);
    setTestResult(null);
    try {
      const res = await fetch(`/api/automation/test-${kind}`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Connection test failed');
      setTestResult({ ok: true, text: data.detail || `${kind} подключен и работает.` });
    } catch (err) {
      setTestResult({ ok: false, text: err instanceof Error ? err.message : 'Test failed' });
    } finally {
      setTestingProvider(null);
    }
  };

  const handleIntegrityCheck = async () => {
    const res = await fetch('/api/database/integrity-check', { method: 'POST' });
    if (res.ok) {
      setIntegrityResult(await res.json());
    }
  };

  return (
    <div className="space-y-5 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl font-semibold text-[#F4F4F5]">Settings</h1>
        <p className="text-xs text-[#8E929B] mt-1">
          Зашифрованное хранилище API-ключей (AES-256-GCM), веса скоринга, автоматизация и обслуживание SQLite.
        </p>
      </div>

      {/* 4 Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-[#25272D] pb-3" role="tablist">
        {[
          { id: 'ai_keys' as SettingsTab, label: 'AI & API Keys', icon: KeyRound },
          { id: 'scoring' as SettingsTab, label: 'Lead Scoring', icon: ShieldCheck },
          { id: 'automation' as SettingsTab, label: 'Automation', icon: RefreshCw },
          { id: 'database' as SettingsTab, label: 'Database', icon: Database },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 h-8.5 px-3.5 rounded-lg text-xs font-medium border ${
                active
                  ? 'bg-[#FF7A45] border-[#FF7A45] text-[#141518] font-semibold'
                  : 'bg-[#1A1B1F] border-[#272930] text-[#A1A5B0] hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {savedMsg && (
        <div
          role="status"
          className="rounded-lg bg-[#22C55E]/10 border border-[#22C55E]/30 px-3.5 py-2 text-xs text-[#22C55E]"
        >
          {savedMsg}
        </div>
      )}

      {settingsError && (
        <div
          role="alert"
          className="rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/30 px-3.5 py-2.5 text-xs text-[#EF4444] flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{settingsError}</span>
        </div>
      )}

      {testResult && (
        <div
          className={`rounded-lg px-3.5 py-2.5 text-xs flex items-center gap-2 ${
            testResult.ok
              ? 'bg-[#22C55E]/10 border border-[#22C55E]/30 text-[#22C55E]'
              : 'bg-[#EF4444]/10 border border-[#EF4444]/30 text-[#EF4444]'
          }`}
        >
          {testResult.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
          <span>{testResult.text}</span>
        </div>
      )}

      {/* Tab 1: AI & API Keys */}
      {tab === 'ai_keys' && (
        <div className="space-y-5">
          <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="settings-ws-name" className="block text-xs text-[#A1A5B0] mb-1.5">
                  Workspace Name
                </label>
                <input
                  id="settings-ws-name"
                  type="text"
                  value={workspaceName}
                  onChange={(e) => setWorkspaceName(e.target.value)}
                  className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5]"
                />
              </div>

              <div>
                <label htmlFor="settings-ai-provider" className="block text-xs text-[#A1A5B0] mb-1.5">
                  Default AI Provider
                </label>
                <select
                  id="settings-ai-provider"
                  value={aiProvider}
                  onChange={(e) => setAiProvider(e.target.value as AiProvider)}
                  className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5]"
                >
                  <option value="auto">Auto Failover (Gemini → Groq → OpenRouter → Ollama)</option>
                  <option value="gemini">Google Gemini</option>
                  <option value="groq">Groq (gpt-oss-120b)</option>
                  <option value="openrouter">OpenRouter (:free)</option>
                  <option value="ollama">Ollama (Local)</option>
                </select>
              </div>
            </div>

            {aiProvider !== 'auto' && (
              <div>
                <label htmlFor="settings-ai-model" className="block text-xs text-[#A1A5B0] mb-1.5">
                  Model for {aiProvider}
                </label>
                {modelOptions.length > 0 ? (
                  <select
                    id="settings-ai-model"
                    value={aiModels[aiProvider]}
                    onChange={(e) =>
                      setAiModels((prev) => ({ ...prev, [aiProvider]: e.target.value }))
                    }
                    className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5]"
                  >
                    {modelOptions.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id="settings-ai-model"
                    type="text"
                    value={aiModels[aiProvider]}
                    onChange={(e) =>
                      setAiModels((prev) => ({ ...prev, [aiProvider]: e.target.value }))
                    }
                    className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5]"
                  />
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#25272D]">
              <div>
                <label htmlFor="settings-geo-url" className="block text-xs text-[#A1A5B0] mb-1.5">
                  GeoLeadScraper Backend URL
                </label>
                <input
                  id="settings-geo-url"
                  type="url"
                  value={geoUrl}
                  onChange={(e) => setGeoUrl(e.target.value)}
                  placeholder="http://localhost:5050"
                  className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5] font-mono"
                />
              </div>

              <div>
                <label htmlFor="settings-geo-mcp" className="block text-xs text-[#A1A5B0] mb-1.5">
                  MCP Server Script Path
                </label>
                <input
                  id="settings-geo-mcp"
                  type="text"
                  value={geoMcpPath}
                  onChange={(e) => setGeoMcpPath(e.target.value)}
                  placeholder="Auto-detected mcp-server.mjs"
                  className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5] font-mono"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave(false)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'Saving...' : 'Save Settings'}</span>
              </button>
              {(['gemini', 'groq', 'openrouter', 'ollama'] as ConcreteAiProvider[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  disabled={testingProvider === p}
                  onClick={() => void handleTestProvider(p)}
                  className="px-3 py-2 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#E4E4E7]"
                >
                  {testingProvider === p ? '...' : `Test ${p}`}
                </button>
              ))}
              <button
                type="button"
                disabled={testingProvider === 'telegram'}
                onClick={() => void handleTestIntegration('telegram')}
                className="px-3 py-2 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#E4E4E7]"
              >
                {testingProvider === 'telegram' ? '...' : 'Test Telegram'}
              </button>
              <button
                type="button"
                disabled={testingProvider === 'webhook'}
                onClick={() => void handleTestIntegration('webhook')}
                className="px-3 py-2 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#E4E4E7]"
              >
                {testingProvider === 'webhook' ? '...' : 'Test Webhook'}
              </button>
            </div>
          </div>

          {/* Encrypted Secrets Vault */}
          <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[#F4F4F5]">
                  Encrypted API Keys Vault (AES-256-GCM)
                </h2>
                <p className="text-[11px] text-[#8E929B]">
                  Сервер никогда не возвращает ключи в открытом виде — после сохранения поле ввода очищается, но статус справа остаётся зелёным. Вводить заново не нужно.
                </p>
              </div>
              <button
                type="button"
                disabled={savingSecrets || Object.values(secretDrafts).every((v) => !v.trim())}
                onClick={() => void handleSaveSecrets()}
                className="inline-flex items-center gap-1.5 h-8.5 px-3.5 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold disabled:opacity-40"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>{savingSecrets ? 'Encrypting...' : 'Save Keys'}</span>
              </button>
            </div>

            {Object.values(secretDrafts).some((v) => v.trim().length > 0) && (
              <div className="rounded-lg bg-[#F59E0B]/10 border border-[#F59E0B]/30 px-3 py-2 text-[11px] text-[#F59E0B] flex items-center gap-2">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Есть несохранённые ключи — нажмите «Save Keys» (или «Save Settings»), чтобы зашифровать и записать их в SQLite.
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {SECRET_META.map((item) => {
                const st = secretsStatus.find((s) => s.keyName === item.keyName);
                const draft = secretDrafts[item.keyName] ?? '';
                return (
                  <div
                    key={item.keyName}
                    className={`rounded-lg bg-[#141518] border p-3 space-y-1.5 text-xs ${
                      st?.unreadable ? 'border-[#F59E0B]/50' : 'border-[#262830]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor={`secret-${item.keyName}`} className="font-medium text-[#E4E4E7]">
                        {item.label}
                      </label>
                      {st?.configured ? (
                        <span className="text-[11px] font-mono text-[#22C55E]">
                          Saved · {st.masked} ({st.source})
                        </span>
                      ) : st?.unreadable ? (
                        <span className="text-[11px] font-mono text-[#F59E0B]">
                          Unreadable {st.masked ? `(${st.masked})` : ''}
                        </span>
                      ) : (
                        <span className="text-[11px] text-[#737782]">Not set</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        id={`secret-${item.keyName}`}
                        type={item.keyName.includes('URL') || item.keyName === 'TELEGRAM_CHAT_ID' ? 'text' : 'password'}
                        value={draft}
                        onChange={(e) =>
                          setSecretDrafts((prev) => ({ ...prev, [item.keyName]: e.target.value }))
                        }
                        placeholder={
                          st?.configured
                            ? `Сохранён (${st.masked}) — введите новый только для замены`
                            : st?.unreadable
                              ? 'Не удалось расшифровать — введите ключ заново'
                              : item.placeholder
                        }
                        className="flex-1 h-8 rounded bg-[#1A1B1F] border border-[#2B2D35] px-2.5 text-xs text-[#F4F4F5] font-mono"
                      />
                      {(st?.source === 'ui' || st?.unreadable) && (
                        <button
                          type="button"
                          onClick={() => void handleClearSecret(item.keyName)}
                          aria-label={`Clear ${item.keyName}`}
                          className="h-8 px-2.5 rounded bg-[#23252B] hover:bg-[#EF4444]/20 text-[11px] text-[#A1A5B0] hover:text-[#EF4444]"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    {st?.unreadable && st.error && (
                      <p className="text-[10px] text-[#F59E0B] leading-snug">{st.error}</p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Lead Scoring */}
      {tab === 'scoring' && (
        <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="w-need" className="block text-[#A1A5B0] mb-1">Need Weight (max 35 default)</label>
              <input
                id="w-need"
                type="number"
                min={0}
                max={100}
                value={weights.need}
                onChange={(e) => setWeights((p) => ({ ...p, need: Number(e.target.value) }))}
                className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-[#F4F4F5] tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="w-comm" className="block text-[#A1A5B0] mb-1">Commercial Weight (25)</label>
              <input
                id="w-comm"
                type="number"
                min={0}
                max={100}
                value={weights.commercial}
                onChange={(e) => setWeights((p) => ({ ...p, commercial: Number(e.target.value) }))}
                className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-[#F4F4F5] tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="w-act" className="block text-[#A1A5B0] mb-1">Activity Weight (25)</label>
              <input
                id="w-act"
                type="number"
                min={0}
                max={100}
                value={weights.activity}
                onChange={(e) => setWeights((p) => ({ ...p, activity: Number(e.target.value) }))}
                className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-[#F4F4F5] tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="w-cont" className="block text-[#A1A5B0] mb-1">Contactability Weight (15)</label>
              <input
                id="w-cont"
                type="number"
                min={0}
                max={100}
                value={weights.contactability}
                onChange={(e) => setWeights((p) => ({ ...p, contactability: Number(e.target.value) }))}
                className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-[#F4F4F5] tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="p-a-min" className="block text-[#A1A5B0] mb-1">Priority A Min Score (&gt;=)</label>
              <input
                id="p-a-min"
                type="number"
                min={50}
                max={100}
                value={weights.priorityAMin}
                onChange={(e) => setWeights((p) => ({ ...p, priorityAMin: Number(e.target.value) }))}
                className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-[#F4F4F5] tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="p-b-min" className="block text-[#A1A5B0] mb-1">Priority B Min Score (&gt;=)</label>
              <input
                id="p-b-min"
                type="number"
                min={20}
                max={99}
                value={weights.priorityBMin}
                onChange={(e) => setWeights((p) => ({ ...p, priorityBMin: Number(e.target.value) }))}
                className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-[#F4F4F5] tabular-nums"
              />
            </div>
          </div>

          <div className="max-w-xs">
            <label htmlFor="settings-weak-threshold" className="block text-[#A1A5B0] mb-1">
              Weak Website Audit Threshold (&lt; {threshold})
            </label>
            <input
              id="settings-weak-threshold"
              type="number"
              min={10}
              max={95}
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
              className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-[#F4F4F5] tabular-nums"
            />
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] font-semibold"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving...' : 'Save & Recalculate All Scores'}</span>
          </button>
        </div>
      )}

      {/* Tab 3: Automation */}
      {tab === 'automation' && (
        <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-4 text-xs">
          <div className="space-y-2.5">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={workerEnabled}
                onChange={(e) => setWorkerEnabled(e.target.checked)}
                className="accent-[#FF7A45]"
              />
              <span className="text-[#E4E4E7] font-medium">Фоновый воркер очереди активен (2.5s poll)</span>
            </label>

            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={autoPipelineOnImport}
                onChange={(e) => setAutoPipelineOnImport(e.target.checked)}
                className="accent-[#FF7A45]"
              />
              <span className="text-[#E4E4E7] font-medium">
                Автоматический pipeline после импорта / парсинга (Enrich → Audit → Score → Telegram)
              </span>
            </label>

            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={autoAiOnImport}
                onChange={(e) => setAutoAiOnImport(e.target.checked)}
                className="accent-[#FF7A45]"
              />
              <span className="text-[#E4E4E7] font-medium">
                Разрешить авто-запуск AI-анализа при импорте (по умолчанию выключено для экономии квот)
              </span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="min-auto-ai" className="block text-[#A1A5B0] mb-1">
                Минимальный Lead Score для авто-запуска AI
              </label>
              <input
                id="min-auto-ai"
                type="number"
                min={0}
                max={100}
                value={minAutoAiScore}
                onChange={(e) => setMinAutoAiScore(Number(e.target.value))}
                className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-[#F4F4F5] tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="max-auto-ai-day" className="block text-[#A1A5B0] mb-1">
                Лимит авто AI-анализов в день
              </label>
              <input
                id="max-auto-ai-day"
                type="number"
                min={0}
                max={1000}
                value={maxAutoAiPerDay}
                onChange={(e) => setMaxAutoAiPerDay(Number(e.target.value))}
                className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-[#F4F4F5] tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="ai-rpm-delay" className="block text-[#A1A5B0] mb-1">
                Задержка между AI-задачами в очереди (мс)
              </label>
              <input
                id="ai-rpm-delay"
                type="number"
                min={500}
                max={60000}
                value={aiRpmDelayMs}
                onChange={(e) => setAiRpmDelayMs(Number(e.target.value))}
                className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-[#F4F4F5] tabular-nums"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave(false)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] font-semibold"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save Automation Settings</span>
          </button>
        </div>
      )}

      {/* Tab 4: Database */}
      {tab === 'database' && (
        <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-4 text-xs">
          <div>
            <h2 className="text-sm font-semibold text-[#F4F4F5]">Обслуживание и резервное копирование SQLite</h2>
            <p className="text-[#8E929B] mt-1">
              Скачивание файла базы данных выполняет <code className="text-[#E4E4E7]">PRAGMA wal_checkpoint(TRUNCATE)</code> перед отправкой.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <a
              href="/api/database/backup"
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] font-semibold"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download SQLite Backup (.db)</span>
            </a>

            <button
              type="button"
              onClick={() => void handleIntegrityCheck()}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-[#F4F4F5] font-medium"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#22C55E]" />
              <span>Run PRAGMA integrity_check</span>
            </button>
          </div>

          {integrityResult && (
            <div
              className={`rounded-lg p-3 border ${
                integrityResult.ok
                  ? 'bg-[#22C55E]/10 border-[#22C55E]/30 text-[#22C55E]'
                  : 'bg-[#EF4444]/10 border-[#EF4444]/30 text-[#EF4444]'
              }`}
            >
              Status: {integrityResult.result.join(', ')} · Pages: {integrityResult.pageCount} · Size:{' '}
              {(integrityResult.sizeBytes / 1024).toFixed(1)} KB
            </div>
          )}
        </div>
      )}
    </div>
  );
};
