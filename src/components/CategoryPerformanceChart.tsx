import React, { useState } from 'react';
import { BarChart3, Upload } from 'lucide-react';
import type { CategoryChartItem } from '../types/dashboard';

interface CategoryPerformanceChartProps {
  categories: CategoryChartItem[];
  onOpenImport: () => void;
}

export const CategoryPerformanceChart: React.FC<CategoryPerformanceChartProps> = ({
  categories,
  onOpenImport,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (categories.length === 0) {
    return (
      <section
        aria-label="Companies by category distribution"
        className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-6 flex flex-col items-center justify-center text-center min-h-[320px]"
      >
        <div className="w-11 h-11 rounded-xl bg-[#23252B] border border-[#2D3038] flex items-center justify-center text-[#8E929B] mb-3.5">
          <BarChart3 className="w-5 h-5" />
        </div>
        <h2 className="font-display text-base font-semibold text-[#F4F4F5] mb-1.5">
          Статистика по категориям
        </h2>
        <p className="text-xs text-[#8E929B] max-w-sm mb-4 leading-relaxed">
          Пока нет данных. Импортируйте компании, чтобы увидеть статистику.
        </p>
        <button
          type="button"
          onClick={onOpenImport}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold transition-colors"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Импортировать данные</span>
        </button>
      </section>
    );
  }

  const maxCount = Math.max(1, ...categories.map((c) => c.companiesCount));
  const hovered = hoveredIdx !== null ? categories[hoveredIdx] : null;

  return (
    <section
      aria-label="Companies by category distribution"
      className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 flex flex-col justify-between min-h-[320px]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="font-display text-base font-semibold text-[#F4F4F5]">
            Компании по категориям и качеству сайтов
          </h2>
          <p className="text-[11px] text-[#8E929B] mt-0.5">
            Реальное распределение записей из SQLite ({categories.reduce((s, c) => s + c.companiesCount, 0)} компаний)
          </p>
        </div>

        {hovered && (
          <div className="rounded-lg bg-[#141518] border border-[#2A2C34] px-3 py-1.5 text-[11px] tabular-nums">
            <span className="font-semibold text-[#F4F4F5]">{hovered.category}:</span>{' '}
            <span className="text-[#D4D6DC]">{hovered.companiesCount} всего</span> ·{' '}
            <span className="text-[#FF7A45]">{hovered.weakOrAbsentCount} без/со слабым сайтом</span>
            {hovered.avgLeadScore !== null && (
              <span className="text-[#22C55E]"> · Lead {hovered.avgLeadScore}</span>
            )}
          </div>
        )}
      </div>

      {/* Real Bar Chart built directly from SQLite category aggregations */}
      <div className="flex-1 flex items-end gap-3 pt-4 pb-2 border-b border-[#25272D] min-h-[190px]">
        {categories.map((cat, idx) => {
          const totalHeightPct = Math.max(8, Math.round((cat.companiesCount / maxCount) * 100));
          const weakHeightPct =
            cat.companiesCount > 0
              ? Math.round((cat.weakOrAbsentCount / cat.companiesCount) * 100)
              : 0;

          return (
            <button
              key={cat.category}
              type="button"
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              onFocus={() => setHoveredIdx(idx)}
              onBlur={() => setHoveredIdx(null)}
              className="flex-1 min-w-0 flex flex-col items-center justify-end h-full group focus:outline-none"
            >
              <span className="text-[11px] font-medium text-[#A1A5B0] tabular-nums mb-1.5">
                {cat.companiesCount}
              </span>
              <div
                className="w-full max-w-[44px] rounded-t-md bg-[#343741] group-hover:bg-[#464A57] transition-all relative overflow-hidden flex flex-col justify-end"
                style={{ height: `${totalHeightPct}%` }}
              >
                {weakHeightPct > 0 && (
                  <div
                    className="w-full bg-[#FF7A45] transition-all"
                    style={{ height: `${weakHeightPct}%` }}
                  />
                )}
              </div>
              <span className="mt-2 text-[11px] text-[#8E929B] group-hover:text-[#F4F4F5] truncate w-full text-center">
                {cat.category}
              </span>
            </button>
          );
        })}
      </div>

      <div className="mt-3 flex items-center justify-center gap-6 text-xs text-[#D4D6DC]">
        <span className="inline-flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-xs bg-[#343741]" aria-hidden="true" />
          <span>Всего в категории</span>
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-xs bg-[#FF7A45]" aria-hidden="true" />
          <span>Без сайта / слабый сайт</span>
        </span>
      </div>
    </section>
  );
};
