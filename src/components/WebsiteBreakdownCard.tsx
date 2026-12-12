import React, { useMemo, useState } from 'react';
import type { WebsiteBreakdownItem } from '../types/dashboard';
import { computeDonutSegments } from '../utils/analytics';

interface WebsiteBreakdownCardProps {
  breakdown: WebsiteBreakdownItem[];
  totalCompanies: number;
}

export const WebsiteBreakdownCard: React.FC<WebsiteBreakdownCardProps> = ({
  breakdown,
  totalCompanies,
}) => {
  const [activeStatus, setActiveStatus] = useState<string | null>(null);
  const radius = 44;
  const segments = useMemo(() => computeDonutSegments(breakdown, radius), [breakdown]);
  const activeItem = breakdown.find((b) => b.status === activeStatus) ?? null;

  return (
    <section
      aria-label="Website status breakdown"
      className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5"
    >
      <div className="flex items-center justify-between mb-4">
        <h2 className="font-display text-base font-semibold text-[#F4F4F5]">Website Status</h2>
        {activeItem && (
          <span className="text-[11px] text-[#A1A5B0] tabular-nums">
            {activeItem.label}: {activeItem.count}
          </span>
        )}
      </div>

      <div className="flex items-center gap-6">
        <div className="relative w-[118px] h-[118px] shrink-0">
          <svg
            viewBox="0 0 120 120"
            className="w-full h-full -rotate-90"
            role="img"
            aria-label={`Website status chart for ${totalCompanies} companies`}
          >
            {segments.length === 0 ? (
              <circle
                cx="60"
                cy="60"
                r={radius}
                fill="none"
                stroke="#25272D"
                strokeWidth="16"
              />
            ) : (
              segments.map((seg) => {
                const isDimmed = activeStatus !== null && activeStatus !== seg.status;
                return (
                  <circle
                    key={seg.status}
                    cx="60"
                    cy="60"
                    r={radius}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth={activeStatus === seg.status ? 19 : 16}
                    strokeDasharray={seg.dashArray}
                    strokeDashoffset={seg.dashOffset}
                    className="transition-all duration-150 cursor-pointer"
                    opacity={isDimmed ? 0.35 : 1}
                    onMouseEnter={() => setActiveStatus(seg.status)}
                    onMouseLeave={() => setActiveStatus(null)}
                  />
                );
              })
            )}
          </svg>

          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="font-display text-sm font-semibold text-[#F4F4F5] tabular-nums leading-tight">
              {activeItem ? activeItem.count : totalCompanies}
            </span>
            <span className="text-[9px] font-medium tracking-wider text-[#8E929B] uppercase mt-0.5">
              {activeItem ? activeItem.label : 'TOTAL'}
            </span>
          </div>
        </div>

        <div className="flex-1 space-y-2 min-w-0">
          {totalCompanies === 0 ? (
            <p className="text-xs text-[#8E929B]">Нет данных в базе SQLite</p>
          ) : (
            breakdown
              .filter((b) => b.count > 0)
              .map((item) => (
                <button
                  key={item.status}
                  type="button"
                  onMouseEnter={() => setActiveStatus(item.status)}
                  onMouseLeave={() => setActiveStatus(null)}
                  className="w-full flex items-center gap-2 text-left text-xs text-[#E4E4E7] hover:text-white transition-colors rounded px-1 py-0.5"
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: item.color }}
                    aria-hidden="true"
                  />
                  <span className="truncate font-medium">{item.label}</span>
                  <span className="tabular-nums text-[#D4D6DC] ml-auto">
                    {item.count} ({item.percentage}%)
                  </span>
                </button>
              ))
          )}
        </div>
      </div>
    </section>
  );
};
