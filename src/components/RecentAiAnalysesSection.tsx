import React from 'react';
import { ArrowRight, Sparkles } from 'lucide-react';
import type { NavSection, RecentAiAnalysisItem } from '../types/dashboard';

interface RecentAiAnalysesSectionProps {
  analyses: RecentAiAnalysisItem[];
  onNavigate: (section: NavSection) => void;
  onInspectBusiness: (businessId: number) => void;
}

export const RecentAiAnalysesSection: React.FC<RecentAiAnalysesSectionProps> = ({
  analyses,
  onNavigate,
  onInspectBusiness,
}) => {
  return (
    <section
      aria-label="Recent AI Analyses"
      className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5"
    >
      <div className="flex items-center justify-between gap-4 mb-4">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[#FF7A45]" aria-hidden="true" />
          <h2 className="font-display text-base font-semibold text-[#F4F4F5]">
            AI Analysis Highlights
          </h2>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('ai-analysis')}
          className="inline-flex items-center gap-1 text-xs font-medium text-[#A1A5B0] hover:text-white transition-colors"
        >
          <span>Open AI Analysis</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {analyses.length === 0 ? (
        <div className="rounded-xl bg-[#16171B] border border-[#24262C] p-6 text-center">
          <p className="text-xs text-[#8E929B] mb-3">
            Нет выполненных AI-анализов. Запустите реальный анализ компании через Gemini или Groq.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('ai-analysis')}
            className="px-3.5 py-2 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#F4F4F5] transition-colors"
          >
            Перейти к AI Analysis
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {analyses.map((item) => (
            <article
              key={item.id}
              className="rounded-xl bg-[#16171B] border border-[#24262C] p-4 flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div className="min-w-0">
                    <h3 className="font-display text-[15px] font-medium text-[#F4F4F5] truncate">
                      {item.business_name}
                    </h3>
                    <div className="text-[11px] text-[#737782] mt-0.5">
                      {item.category} · {item.provider}/{item.model}
                    </div>
                  </div>
                  <span className="shrink-0 rounded-md bg-[#23252B] px-2 py-0.5 text-[11px] font-medium text-[#FF7A45] tabular-nums">
                    Score {item.lead_score}
                  </span>
                </div>

                <div className="space-y-2">
                  <div>
                    <div className="text-[11px] text-[#737782] mb-0.5">Summary</div>
                    <p className="text-xs text-[#D4D6DC] line-clamp-2 leading-relaxed">
                      {item.summary}
                    </p>
                  </div>

                  <div>
                    <div className="text-[11px] text-[#737782] mb-0.5">Recommended Offer</div>
                    <p className="text-xs text-[#A1A5B0] line-clamp-2 leading-relaxed">
                      {item.recommended_offer}
                    </p>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onInspectBusiness(item.business_id)}
                className="w-full h-9 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#F4F4F5] transition-colors"
              >
                Inspect Details
              </button>
            </article>
          ))}
        </div>
      )}
    </section>
  );
};
