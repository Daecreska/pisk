import React from 'react';
import { Globe, Sparkles, Upload } from 'lucide-react';
import type { DashboardPayload, NavSection } from '../types/dashboard';

interface PipelineReadinessCardProps {
  kpis: DashboardPayload['kpis'];
  onNavigate: (section: NavSection) => void;
  onOpenImport: () => void;
}

export const PipelineReadinessCard: React.FC<PipelineReadinessCardProps> = ({
  kpis,
  onNavigate,
  onOpenImport,
}) => {
  return (
    <section
      aria-label="Pipeline coverage summary"
      className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 flex flex-col justify-between"
    >
      <div>
        <h2 className="font-display text-base font-semibold text-[#F4F4F5] mb-3.5">
          Состояние пайплайна
        </h2>

        <div className="space-y-2.5 text-xs">
          <div className="flex items-center justify-between py-1 border-b border-[#24262C]">
            <span className="text-[#8E929B]">Проверено сайтов</span>
            <span className="font-medium text-[#E4E4E7] tabular-nums">
              {kpis.auditedCount} / {kpis.totalCompanies}
            </span>
          </div>
          <div className="flex items-center justify-between py-1 border-b border-[#24262C]">
            <span className="text-[#8E929B]">AI-анализов завершено</span>
            <span className="font-medium text-[#E4E4E7] tabular-nums">
              {kpis.analyzedCount} / {kpis.totalCompanies}
            </span>
          </div>
          <div className="flex items-center justify-between py-1">
            <span className="text-[#8E929B]">В работе CRM</span>
            <span className="font-medium text-[#E4E4E7] tabular-nums">{kpis.crmCount}</span>
          </div>
        </div>
      </div>

      <div className="mt-4 pt-3 border-t border-[#26282E] grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => (kpis.totalCompanies === 0 ? onOpenImport() : onNavigate('website-audit'))}
          className="inline-flex items-center justify-center gap-1.5 h-8.5 px-3 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#F4F4F5] transition-colors whitespace-nowrap"
        >
          {kpis.totalCompanies === 0 ? (
            <>
              <Upload className="w-3.5 h-3.5" />
              <span>Импорт</span>
            </>
          ) : (
            <>
              <Globe className="w-3.5 h-3.5" />
              <span>Аудит сайтов</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => onNavigate('ai-analysis')}
          className="inline-flex items-center justify-center gap-1.5 h-8.5 px-3 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#F4F4F5] transition-colors whitespace-nowrap"
        >
          <Sparkles className="w-3.5 h-3.5 text-[#FF7A45]" />
          <span>AI Анализ</span>
        </button>
      </div>
    </section>
  );
};
