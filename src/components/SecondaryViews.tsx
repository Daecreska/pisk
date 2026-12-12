import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Download,
  FileBarChart2,
  Globe,
  Kanban,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  AiAnalysisRecord,
  BusinessRecord,
  CrmRecord,
  CrmStage,
  EngineRuntimeDiagnostics,
  ReportRecord,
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
          <h1 className="font-display text-2xl font-semibold text-[#F4F4F5]">Website Audit</h1>
          <p className="text-xs text-[#8E929B] mt-1">
            Реальная HTTP/HTML-проверка доступности, HTTPS, мобильного viewport, мета-тегов и скорости ответа.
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
                <th className="py-3 px-4">Checks</th>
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
                      {audit.has_meta_description ? 'Meta OK' : 'No Meta'}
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
  provider: 'gemini' | 'groq';
  providersStatus: { geminiConfigured: boolean; groqConfigured: boolean };
  onRunAnalysis: (businessId: number, provider: 'gemini' | 'groq') => Promise<void>;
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
  const [selectedProvider, setSelectedProvider] = useState<'gemini' | 'groq'>(provider);

  useEffect(() => {
    setSelectedProvider(provider);
  }, [provider]);

  useEffect(() => {
    if (!selectedBizId && businesses.length > 0) {
      setSelectedBizId(String(businesses[0].id));
    }
  }, [businesses, selectedBizId]);

  const activeConfigured =
    selectedProvider === 'gemini'
      ? providersStatus.geminiConfigured
      : providersStatus.groqConfigured;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#F4F4F5]">AI Analysis</h1>
          <p className="text-xs text-[#8E929B] mt-1">
            Настоящая оценка лидов через Gemini или Groq строго на основе проверенных фактов из SQLite.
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
              onChange={(e) => setSelectedProvider(e.target.value as 'gemini' | 'groq')}
              className="h-9 rounded-lg bg-[#1A1B1F] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5]"
            >
              <option value="gemini">Gemini</option>
              <option value="groq">Groq</option>
            </select>

            <button
              type="button"
              disabled={!selectedBizId || busyId === `analyze-${selectedBizId}`}
              onClick={() => selectedBizId && onRunAnalysis(Number(selectedBizId), selectedProvider)}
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
              API не настроен. Добавьте ключ Gemini или Groq в настройках (Settings &gt; Secrets).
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
                  <div>
                    <span className="text-[#737782]">Recommended Offer: </span>
                    <span className="text-[#22C55E]">{a.recommended_offer}</span>
                  </div>
                </div>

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

/* ---------------- CRM View ---------------- */
interface CrmViewProps {
  records: CrmRecord[];
  availableBusinesses: Array<{ id: number; name: string; category: string; city: string }>;
  onAddToCrm: (businessId: number) => Promise<void>;
  onUpdateCrm: (id: number, patch: Partial<Pick<CrmRecord, 'stage' | 'notes' | 'follow_up_date'>>) => Promise<void>;
  onDeleteCrm: (id: number) => Promise<void>;
  onGenerateOffer: (id: number) => Promise<void>;
  busyId: string | null;
}

const CRM_STAGES: CrmStage[] = ['New', 'Qualified', 'Offer Sent', 'In Discussion', 'Won', 'Lost'];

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
  const [draftNotes, setDraftNotes] = useState<Record<number, string>>({});
  const [draftDates, setDraftDates] = useState<Record<number, string>>({});

  useEffect(() => {
    if (!selectedBizId && availableBusinesses.length > 0) {
      setSelectedBizId(String(availableBusinesses[0].id));
    }
  }, [availableBusinesses, selectedBizId]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#F4F4F5]">CRM Pipeline</h1>
          <p className="text-xs text-[#8E929B] mt-1">
            Управление статусами переговоров, заметками и реальными офферами, сохранёнными в SQLite.
          </p>
        </div>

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

      {records.length === 0 ? (
        <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-8 text-center">
          <Kanban className="w-6 h-6 text-[#8E929B] mx-auto mb-3" />
          <p className="text-sm font-medium text-[#E4E4E7] mb-1">CRM-список пуст</p>
          <p className="text-xs text-[#8E929B]">
            Добавьте компанию из Leads Database или выберите её выше.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {records.map((rec) => {
            const noteVal = draftNotes[rec.id] ?? rec.notes;
            const dateVal = draftDates[rec.id] ?? (rec.follow_up_date ?? '');
            return (
              <article
                key={rec.id}
                className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#F4F4F5]">
                      {rec.business_name}
                    </h2>
                    <div className="text-xs text-[#8E929B] mt-0.5">
                      {rec.category} · {rec.city} ·{' '}
                      <span className={websiteStatusTone(rec.website_status)}>
                        {formatWebsiteStatusLabel(rec.website_status)}
                      </span>
                      {rec.lead_score !== null && ` · Lead Score: ${rec.lead_score}`}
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
                      <span>{busyId === `offer-${rec.id}` ? 'Generating...' : 'Generate Offer'}</span>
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

                {rec.offer_text && (
                  <div className="rounded-lg bg-[#151619] border border-[#24262C] p-3 text-xs">
                    <div className="text-[11px] text-[#FF7A45] font-medium mb-1">
                      AI-Generated Offer
                    </div>
                    <p className="text-[#E4E4E7] leading-relaxed">{rec.offer_text}</p>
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
                        follow_up_date: dateVal || null,
                      })
                    }
                    className="inline-flex items-center gap-1 h-8.5 px-3 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Save</span>
                  </button>
                </div>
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
    a.download = `buildly-report-${rep.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-semibold text-[#F4F4F5]">Reports</h1>
        <p className="text-xs text-[#8E929B] mt-1">
          Отчёты формируются исключительно на основе текущих данных в SQLite.
        </p>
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
              placeholder="e.g., Stockholm Dental Audit Snapshot"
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

/* ---------------- Settings View ---------------- */
interface SettingsViewProps {
  settings: SettingsPayload | null;
  engineDiagnostics?: EngineRuntimeDiagnostics | null;
  onSaveSettings: (next: {
    workspaceName: string;
    aiProvider: 'gemini' | 'groq';
    weakWebsiteThreshold: number;
    geoleadscraperBackendUrl: string;
    geoleadscraperMcpPath: string;
  }) => Promise<void>;
  onTestApi: (provider: 'gemini' | 'groq') => Promise<{ ok: boolean; message: string }>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  engineDiagnostics,
  onSaveSettings,
  onTestApi,
}) => {
  const [workspaceName, setWorkspaceName] = useState(settings?.workspaceName ?? 'Lead Operations');
  const [aiProvider, setAiProvider] = useState<'gemini' | 'groq'>(settings?.aiProvider ?? 'gemini');
  const [threshold, setThreshold] = useState<number>(settings?.weakWebsiteThreshold ?? 60);
  const [geoUrl, setGeoUrl] = useState<string>(
    settings?.geoleadscraperBackendUrl ?? 'http://localhost:5050',
  );
  const [geoMcpPath, setGeoMcpPath] = useState<string>(settings?.geoleadscraperMcpPath ?? '');
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    if (settings) {
      setWorkspaceName(settings.workspaceName);
      setAiProvider(settings.aiProvider);
      setThreshold(settings.weakWebsiteThreshold);
      setGeoUrl(settings.geoleadscraperBackendUrl || 'http://localhost:5050');
      setGeoMcpPath(settings.geoleadscraperMcpPath || '');
    }
  }, [settings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg('');
    try {
      await onSaveSettings({
        workspaceName,
        aiProvider,
        weakWebsiteThreshold: threshold,
        geoleadscraperBackendUrl: geoUrl,
        geoleadscraperMcpPath: geoMcpPath,
      });
      setSavedMsg('Настройки сохранены в SQLite');
    } finally {
      setSaving(false);
    }
  };

  const handleApiTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await onTestApi(aiProvider);
      setTestResult({ ok: res.ok, text: res.message });
    } catch (err) {
      setTestResult({
        ok: false,
        text: err instanceof Error ? err.message : 'API check failed',
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-5 max-w-2xl">
      <div>
        <h1 className="font-display text-2xl font-semibold text-[#F4F4F5]">Settings</h1>
        <p className="text-xs text-[#8E929B] mt-1">
          Настройки сохраняются в SQLite. API-ключи провайдеров читаются только на сервере из переменных окружения (Settings &gt; Secrets).
        </p>
      </div>

      <form
        onSubmit={handleSave}
        className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-4"
      >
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

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="settings-ai-provider" className="block text-xs text-[#A1A5B0] mb-1.5">
              Default AI Provider
            </label>
            <select
              id="settings-ai-provider"
              value={aiProvider}
              onChange={(e) => setAiProvider(e.target.value as 'gemini' | 'groq')}
              className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5]"
            >
              <option value="gemini">Google Gemini (GEMINI_API_KEY)</option>
              <option value="groq">Groq (GROQ_API_KEY)</option>
            </select>
          </div>

          <div>
            <label htmlFor="settings-weak-threshold" className="block text-xs text-[#A1A5B0] mb-1.5">
              Weak Website Score Threshold (&lt; {threshold})
            </label>
            <input
              id="settings-weak-threshold"
              type="number"
              min={10}
              max={95}
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
              className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5] tabular-nums"
            />
          </div>
        </div>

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

        <div className="rounded-lg bg-[#151619] border border-[#24262C] p-3.5 space-y-2 text-xs">
          <div className="font-medium text-[#E4E4E7]">Server Secrets Status</div>
          <div className="flex items-center justify-between">
            <span className="text-[#8E929B]">GEMINI_API_KEY</span>
            <span
              className={
                settings?.providers.geminiConfigured ? 'text-[#22C55E] font-medium' : 'text-[#F59E0B]'
              }
            >
              {settings?.providers.geminiConfigured ? 'Configured on server' : 'Not configured'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#8E929B]">GROQ_API_KEY</span>
            <span
              className={
                settings?.providers.groqConfigured ? 'text-[#22C55E] font-medium' : 'text-[#8E929B]'
              }
            >
              {settings?.providers.groqConfigured ? 'Configured on server' : 'Not configured'}
            </span>
          </div>
          {engineDiagnostics && (
            <>
              {(
                [
                  ['GOOGLE_PLACES_API_KEY', engineDiagnostics.secretsStatus.googlePlacesConfigured],
                  ['TWOGIS_API_KEY', engineDiagnostics.secretsStatus.twoGisApiConfigured],
                  ['YANDEX_MAPS_API_KEY', engineDiagnostics.secretsStatus.yandexMapsApiConfigured],
                  ['AVITO_CLIENT_ID / SECRET', engineDiagnostics.secretsStatus.avitoApiConfigured],
                  ['VK_ACCESS_TOKEN', engineDiagnostics.secretsStatus.vkTokenConfigured],
                ] as const
              ).map(([envName, isSet]) => (
                <div key={envName} className="flex items-center justify-between pt-1 border-t border-[#202229]">
                  <span className="text-[#8E929B] font-mono">{envName}</span>
                  <span className={isSet ? 'text-[#22C55E] font-medium' : 'text-[#8E929B]'}>
                    {isSet ? 'Configured on server' : 'Not configured'}
                  </span>
                </div>
              ))}
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving...' : 'Save Settings'}</span>
          </button>

          <button
            type="button"
            disabled={testing}
            onClick={handleApiTest}
            className="px-4 py-2 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#F4F4F5]"
          >
            {testing ? 'Testing...' : 'API Test'}
          </button>

          {savedMsg && <span className="text-xs text-[#22C55E]">{savedMsg}</span>}
        </div>

        {testResult && (
          <div
            className={`rounded-lg px-3.5 py-2.5 text-xs flex items-center gap-2 ${
              testResult.ok
                ? 'bg-[#22C55E]/10 border border-[#22C55E]/30 text-[#22C55E]'
                : 'bg-[#EF4444]/10 border border-[#EF4444]/30 text-[#EF4444]'
            }`}
          >
            {testResult.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{testResult.text}</span>
          </div>
        )}
      </form>
    </div>
  );
};
