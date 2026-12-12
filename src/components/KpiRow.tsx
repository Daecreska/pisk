import React from 'react';
import { Activity, AlertCircle, Building2, Globe, Sparkles } from 'lucide-react';
import type { DashboardPayload } from '../types/dashboard';

interface KpiRowProps {
  kpis: DashboardPayload['kpis'];
}

export const KpiRow: React.FC<KpiRowProps> = ({ kpis }) => {
  const cards = [
    {
      id: 'total-companies',
      label: 'Total Companies',
      value: kpis.totalCompanies.toLocaleString('en-US'),
      subtext: kpis.totalCompanies === 0 ? 'No records in SQLite' : 'Stored in SQLite',
      icon: Building2,
      tone: 'text-[#B4B8C2]',
    },
    {
      id: 'active-businesses',
      label: 'Active Businesses',
      value: kpis.activeBusinesses.toLocaleString('en-US'),
      subtext:
        kpis.totalCompanies === 0
          ? '0 verified active'
          : `${Math.round((kpis.activeBusinesses / kpis.totalCompanies) * 100)}% of database`,
      icon: Activity,
      tone: kpis.activeBusinesses > 0 ? 'text-[#22C55E]' : 'text-[#8E929B]',
    },
    {
      id: 'without-website',
      label: 'Without Website',
      value: kpis.withoutWebsite.toLocaleString('en-US'),
      subtext: kpis.withoutWebsite === 0 ? 'Confirmed absent: 0' : 'Confirmed absent',
      icon: Globe,
      tone: kpis.withoutWebsite > 0 ? 'text-[#F59E0B]' : 'text-[#8E929B]',
    },
    {
      id: 'weak-websites',
      label: 'Weak Websites',
      value: kpis.weakWebsites.toLocaleString('en-US'),
      subtext:
        kpis.auditedCount === 0
          ? 'No audits run yet'
          : `${kpis.auditedCount} total audited`,
      icon: AlertCircle,
      tone: kpis.weakWebsites > 0 ? 'text-[#FF7A45]' : 'text-[#8E929B]',
    },
    {
      id: 'avg-lead-score',
      label: 'Average Lead Score',
      value: kpis.avgLeadScore !== null ? `${kpis.avgLeadScore}` : '0',
      subtext:
        kpis.analyzedCount === 0
          ? 'No AI analyses yet'
          : `Across ${kpis.analyzedCount} analyzed`,
      icon: Sparkles,
      tone: kpis.avgLeadScore !== null ? 'text-[#FF7A45]' : 'text-[#8E929B]',
    },
  ];

  return (
    <section
      aria-label="Key performance indicators"
      className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5"
    >
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <div
            key={card.id}
            className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-4 flex flex-col justify-between"
          >
            <div className="flex items-center justify-between gap-2 mb-3.5">
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#23252B] border border-[#2D3038] text-[#B4B8C2]">
                <Icon className="w-4 h-4" />
              </span>
              <span className={`text-[11px] font-medium ${card.tone}`}>{card.subtext}</span>
            </div>

            <div className="text-xs text-[#8E929B] font-medium mb-1">{card.label}</div>
            <div className="font-display text-[24px] font-semibold tracking-tight text-[#F4F4F5] tabular-nums leading-tight">
              {card.value}
            </div>
          </div>
        );
      })}
    </section>
  );
};
