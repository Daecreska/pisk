import React, { useEffect, useState } from 'react';
import { Scale } from 'lucide-react';
import type { BusinessRecord, CompetitorComparisonPayload, WebsiteStatus } from '../types/dashboard';
import { formatWebsiteStatusLabel, websiteStatusTone } from '../utils/analytics';

interface CompetitorAnalysisViewProps {
  businesses: BusinessRecord[];
  onInspect: (business: BusinessRecord) => void;
  onNavigateToImport: () => void;
}

export const CompetitorAnalysisView: React.FC<CompetitorAnalysisViewProps> = ({
  businesses,
  onInspect,
  onNavigateToImport,
}) => {
  const [selectedBizId, setSelectedBizId] = useState<string>('');
  const [comparison, setComparison] = useState<CompetitorComparisonPayload | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!selectedBizId && businesses.length > 0) {
      setSelectedBizId(String(businesses[0].id));
    }
  }, [businesses, selectedBizId]);

  useEffect(() => {
    if (!selectedBizId) {
      setComparison(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const res = await fetch(`/api/competitors/${selectedBizId}`);
        if (res.ok && !cancelled) {
          setComparison((await res.json()) as CompetitorComparisonPayload);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedBizId]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#F4F4F5]">Competitor Analysis</h1>
          <p className="text-xs text-[#8E929B] mt-1">
            Локальное сравнение компании с конкурентами из той же категории и города в SQLite.
          </p>
        </div>

        {businesses.length > 0 && (
          <select
            aria-label="Select company for competitor benchmarking"
            value={selectedBizId}
            onChange={(e) => setSelectedBizId(e.target.value)}
            className="h-9 rounded-lg bg-[#1A1B1F] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5] max-w-xs"
          >
            {businesses.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({b.category} · {b.city})
              </option>
            ))}
          </select>
        )}
      </div>

      {businesses.length === 0 ? (
        <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-8 text-center">
          <Scale className="w-6 h-6 text-[#8E929B] mx-auto mb-3" />
          <p className="text-sm font-medium text-[#E4E4E7] mb-1">
            Нет компаний для конкурентного сравнения
          </p>
          <p className="text-xs text-[#8E929B] mb-4">
            Соберите или импортируйте несколько компаний одной ниши в одном городе.
          </p>
          <button
            type="button"
            onClick={onNavigateToImport}
            className="px-4 py-2 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold"
          >
            Импортировать данные
          </button>
        </div>
      ) : loading ? (
        <div className="h-48 rounded-xl bg-[#1A1B1F] border border-[#25272D] animate-pulse" />
      ) : comparison ? (
        <div className="space-y-4">
          {/* Benchmarks Summary */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 tabular-nums">
            <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-4">
              <div className="text-[11px] text-[#737782]">Найдено конкурентов</div>
              <div className="font-display text-xl font-semibold text-[#F4F4F5] mt-1">
                {comparison.benchmarks.peerCount}
              </div>
              <div className="text-[11px] text-[#8E929B] truncate mt-0.5">
                {comparison.target.category} · {comparison.target.city}
              </div>
            </div>

            <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-4">
              <div className="text-[11px] text-[#737782]">Рейтинг vs Средний</div>
              <div className="font-display text-xl font-semibold text-[#F4F4F5] mt-1">
                {comparison.target.rating ?? '—'} / {comparison.benchmarks.avgRating ?? '—'}
              </div>
              <div className="text-[11px] text-[#8E929B] mt-0.5">Цель / Конкуренты</div>
            </div>

            <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-4">
              <div className="text-[11px] text-[#737782]">Отзывы vs Среднее</div>
              <div className="font-display text-xl font-semibold text-[#F4F4F5] mt-1">
                {comparison.target.reviews_count ?? '—'} /{' '}
                {comparison.benchmarks.avgReviews !== null
                  ? Math.round(comparison.benchmarks.avgReviews)
                  : '—'}
              </div>
              <div className="text-[11px] text-[#8E929B] mt-0.5">Объём отзывов</div>
            </div>

            <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-4">
              <div className="text-[11px] text-[#737782]">Сайты у конкурентов</div>
              <div className="font-display text-xl font-semibold text-[#FF7A45] mt-1">
                {comparison.benchmarks.withWebsiteCount} / {comparison.benchmarks.peerCount}
              </div>
              <div className="text-[11px] text-[#8E929B] mt-0.5">
                Ср. Audit: {comparison.benchmarks.avgAuditScore ?? '—'}
              </div>
            </div>

            <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-4">
              <div className="text-[11px] text-[#737782]">Онлайн-запись</div>
              <div className="font-display text-xl font-semibold text-[#22C55E] mt-1">
                {comparison.benchmarks.withBookingCount} / {comparison.benchmarks.peerCount}
              </div>
              <div className="text-[11px] text-[#8E929B] mt-0.5">
                У цели:{' '}
                {comparison.target.has_online_booking === 1
                  ? 'Есть'
                  : comparison.target.has_online_booking === 0
                    ? 'Нет'
                    : 'Не проверено'}
              </div>
            </div>
          </div>

          {comparison.competitors.length === 0 ? (
            <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-6 text-center text-xs text-[#8E929B]">
              В базе SQLite пока нет других компаний категории «{comparison.target.category}» в городе «
              {comparison.target.city}».
            </div>
          ) : (
            <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#25272D] text-[11px] text-[#737782]">
                    <th className="py-3 px-4">Company</th>
                    <th className="py-3 px-4">Rating / Reviews</th>
                    <th className="py-3 px-4">Website Status</th>
                    <th className="py-3 px-4">Audit</th>
                    <th className="py-3 px-4">Online Booking</th>
                    <th className="py-3 px-4">Lead Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#22242A] tabular-nums">
                  {[comparison.target, ...comparison.competitors].map((row, idx) => (
                    <tr
                      key={row.id}
                      onClick={() => onInspect(row)}
                      className={`cursor-pointer hover:bg-[#202227]/70 ${
                        idx === 0 ? 'bg-[#FF7A45]/10' : ''
                      }`}
                    >
                      <td className="py-3 px-4">
                        <div className="font-medium text-[#F4F4F5]">
                          {idx === 0 ? `★ ${row.name} (Выбрана)` : row.name}
                        </div>
                        <div className="text-[11px] text-[#737782] truncate max-w-[240px]">
                          {row.website || row.address}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-[#E4E4E7]">
                        {row.rating ?? '—'} ({row.reviews_count ?? 0})
                      </td>
                      <td className="py-3 px-4">
                        <span className={websiteStatusTone(row.website_status as WebsiteStatus)}>
                          {formatWebsiteStatusLabel(row.website_status as WebsiteStatus)}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-[#E4E4E7]">
                        {row.audit_score !== null ? `${row.audit_score}/100` : '—'}
                      </td>
                      <td className="py-3 px-4 text-[#A1A5B0]">
                        {row.has_online_booking === 1
                          ? 'Да'
                          : row.has_online_booking === 0
                            ? 'Нет'
                            : '—'}
                      </td>
                      <td className="py-3 px-4 font-semibold text-[#FF7A45]">
                        {row.lead_score !== null ? `${row.lead_score}/100` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
};
