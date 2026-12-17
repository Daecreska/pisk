import React, { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  Eye,
  Globe,
  RefreshCw,
  SearchCode,
  Sparkles,
} from 'lucide-react';
import type { BusinessRecord, WebsiteStatus } from '../types/dashboard';
import { formatWebsiteStatusLabel, websiteStatusTone } from '../utils/analytics';

type RecommendationFilter =
  | 'all_prospective'
  | 'no_website'
  | 'weak_website'
  | 'no_booking'
  | 'needs_seo'
  | 'priority_a';

const FILTER_TABS: Array<{ id: RecommendationFilter; label: string }> = [
  { id: 'all_prospective', label: 'Все перспективные' },
  { id: 'no_website', label: 'Нет сайта' },
  { id: 'weak_website', label: 'Слабые сайты' },
  { id: 'no_booking', label: 'Нет онлайн-записи' },
  { id: 'needs_seo', label: 'Нужен SEO-аудит' },
  { id: 'priority_a', label: 'Priority A' },
];

interface AiRecommendationsViewProps {
  onInspect: (business: BusinessRecord) => void;
  onAudit: (businessId: number) => Promise<void>;
  onAnalyze: (businessId: number) => Promise<void>;
  onEnrich: (businessId: number) => Promise<void>;
  onAddToCrm: (businessId: number) => Promise<void>;
  onNavigateToSearch: () => void;
  busyActionId: string | null;
  refreshSignal: number;
}

export const AiRecommendationsView: React.FC<AiRecommendationsViewProps> = ({
  onInspect,
  onAudit,
  onAnalyze,
  onEnrich,
  onAddToCrm,
  onNavigateToSearch,
  busyActionId,
  refreshSignal,
}) => {
  const [filter, setFilter] = useState<RecommendationFilter>('all_prospective');
  const [items, setItems] = useState<BusinessRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const loadRecommendations = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/recommendations?filter=${encodeURIComponent(filter)}`);
      if (res.ok) {
        const data = (await res.json()) as { items?: BusinessRecord[] };
        setItems(data.items ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void loadRecommendations();
  }, [loadRecommendations, refreshSignal]);

  const tierTone = (tier?: string | null) => {
    if (tier === 'A') return 'text-[#22C55E] border-[#22C55E]/40 bg-[#22C55E]/10';
    if (tier === 'B') return 'text-[#FF7A45] border-[#FF7A45]/40 bg-[#FF7A45]/10';
    return 'text-[#A1A5B0] border-[#2E3038] bg-[#23252B]';
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#F4F4F5]">AI Recommendations</h1>
          <p className="text-xs text-[#8E929B] mt-1">
            Приоритетные лиды из SQLite с доказанными пробелами в цифровом присутствии (без выдуманных оценок).
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadRecommendations()}
          className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#1A1B1F] border border-[#272930] hover:border-[#363842] text-xs font-medium text-[#E4E4E7]"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Recommendation filters">
        {FILTER_TABS.map((tab) => {
          const active = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setFilter(tab.id)}
              className={`h-8.5 px-3.5 rounded-lg text-xs font-medium transition-colors border ${
                active
                  ? 'bg-[#FF7A45] border-[#FF7A45] text-[#141518] font-semibold'
                  : 'bg-[#1A1B1F] border-[#272930] text-[#A1A5B0] hover:text-white hover:border-[#373A45]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-36 rounded-xl bg-[#1A1B1F] border border-[#25272D] animate-pulse" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-8 text-center">
          <Bot className="w-6 h-6 text-[#8E929B] mx-auto mb-3" />
          <p className="text-sm font-medium text-[#E4E4E7] mb-1">
            Нет компаний, подходящих под выбранный фильтр
          </p>
          <p className="text-xs text-[#8E929B] mb-4">
            Соберите компании через Search Companies или запустите Website Audit, чтобы система выявила точки роста.
          </p>
          <button
            type="button"
            onClick={onNavigateToSearch}
            className="px-4 py-2 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold"
          >
            Открыть Search Companies
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {items.map((item) => {
            const issues = item.issues_json ? (JSON.parse(item.issues_json) as string[]) : [];
            return (
              <article
                key={item.id}
                className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="font-display text-base font-semibold text-[#F4F4F5] truncate">
                        {item.name}
                      </h2>
                      <div className="text-[11px] text-[#8E929B] mt-0.5">
                        {item.category} · {item.city} ·{' '}
                        <span className={websiteStatusTone(item.website_status as WebsiteStatus)}>
                          {formatWebsiteStatusLabel(item.website_status as WebsiteStatus)}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {item.priority_tier && (
                        <span
                          className={`px-2 py-0.5 rounded border text-[11px] font-semibold tabular-nums ${tierTone(
                            item.priority_tier,
                          )}`}
                        >
                          Tier {item.priority_tier}
                        </span>
                      )}
                      <span className="px-2.5 py-0.5 rounded bg-[#23252B] text-xs font-semibold text-[#FF7A45] tabular-nums">
                        {item.lead_score ?? 0}/100
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-[11px] tabular-nums">
                    <div className="rounded-lg bg-[#141518] border border-[#23252B] px-2.5 py-1.5">
                      <span className="text-[#737782] block">Need / Commercial</span>
                      <span className="text-[#E4E4E7] font-medium">
                        {item.need_score ?? '—'} / {item.commercial_score ?? '—'}
                      </span>
                    </div>
                    <div className="rounded-lg bg-[#141518] border border-[#23252B] px-2.5 py-1.5">
                      <span className="text-[#737782] block">Rating / Reviews</span>
                      <span className="text-[#E4E4E7] font-medium">
                        {item.rating !== null ? item.rating : '—'} ({item.reviews_count ?? 0})
                      </span>
                    </div>
                    <div className="rounded-lg bg-[#141518] border border-[#23252B] px-2.5 py-1.5">
                      <span className="text-[#737782] block">Audit / Booking</span>
                      <span className="text-[#E4E4E7] font-medium">
                        {item.audit_score !== null ? `${item.audit_score}/100` : '—'} ·{' '}
                        {item.has_online_booking === 1 ? 'Есть запись' : item.has_online_booking === 0 ? 'Нет записи' : '—'}
                      </span>
                    </div>
                  </div>

                  {issues.length > 0 && (
                    <div className="text-xs text-[#A1A5B0]">
                      <span className="text-[#737782]">Выявлено: </span>
                      {issues.slice(0, 3).join(' · ')}
                    </div>
                  )}

                  {item.recommended_offer && (
                    <div className="rounded-lg bg-[#141518] border border-[#23252B] p-2.5 text-xs text-[#D4D6DC]">
                      <span className="text-[#22C55E] font-medium">AI Offer: </span>
                      {item.recommended_offer}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#24262C]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyActionId === `enrich-${item.id}`}
                      onClick={() => void onEnrich(item.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#23252B] hover:bg-[#2E313A] text-[11px] font-medium text-[#E4E4E7] disabled:opacity-50"
                    >
                      <SearchCode className="w-3 h-3" />
                      <span>{busyActionId === `enrich-${item.id}` ? 'Enriching...' : 'Enrich'}</span>
                    </button>

                    {item.website && (
                      <button
                        type="button"
                        disabled={busyActionId === `audit-${item.id}`}
                        onClick={() => void onAudit(item.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#23252B] hover:bg-[#2E313A] text-[11px] font-medium text-[#E4E4E7] disabled:opacity-50"
                      >
                        <Globe className="w-3 h-3" />
                        <span>{busyActionId === `audit-${item.id}` ? '...' : 'Audit'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={busyActionId === `analyze-${item.id}`}
                      onClick={() => void onAnalyze(item.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#23252B] hover:bg-[#2E313A] text-[11px] font-medium text-[#FF7A45] disabled:opacity-50"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>{busyActionId === `analyze-${item.id}` ? '...' : 'AI Analyze'}</span>
                    </button>

                    {!item.crm_id && (
                      <button
                        type="button"
                        onClick={() => void onAddToCrm(item.id)}
                        className="px-2.5 py-1 rounded-md bg-[#23252B] hover:bg-[#2E313A] text-[11px] font-medium text-[#A1A5B0] hover:text-white"
                      >
                        + CRM
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onInspect(item)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#141518] border border-[#2B2D35] hover:border-[#3D404C] text-[11px] font-medium text-[#E4E4E7]"
                  >
                    <Eye className="w-3 h-3" />
                    <span>Details</span>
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
