import React, { useState } from 'react';
import {
  Activity,
  BarChart3,
  Bot,
  Building2,
  ChevronDown,
  Cpu,
  FileBarChart2,
  Globe,
  History,
  Kanban,
  LayoutGrid,
  Mail,
  Scale,
  Search,
  Settings,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { NavSection } from '../types/dashboard';

interface SidebarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  workspaceName: string;
  totalCompanies: number;
  auditedCount: number;
  crmCount: number;
  unhandledRepliesCount?: number;
  searchJobsCount?: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

type NavItem = {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
};

export const Sidebar: React.FC<SidebarProps> = ({
  activeSection,
  onSelectSection,
  workspaceName,
  totalCompanies,
  auditedCount,
  crmCount,
  unhandledRepliesCount = 0,
  searchJobsCount = 0,
  mobileOpen,
  onCloseMobile,
}) => {
  const [moreOpen, setMoreOpen] = useState(false);

  const primaryItems: NavItem[] = [
    { id: 'search-companies', label: 'Поиск', icon: Search },
    { id: 'leads', label: 'Лиды', icon: Building2, badge: totalCompanies },
    { id: 'automation', label: 'Аудит и очередь', icon: Cpu },
    { id: 'outreach', label: 'Рассылка', icon: Mail, badge: unhandledRepliesCount > 0 ? unhandledRepliesCount : undefined },
    { id: 'crm', label: 'Сделки', icon: Kanban, badge: crmCount > 0 ? crmCount : undefined },
  ];

  const moreItems: NavItem[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutGrid },
    { id: 'ai-recommendations', label: 'AI Recommendations', icon: Bot },
    { id: 'competitor-analysis', label: 'Competitor Analysis', icon: Scale },
    { id: 'website-audit', label: 'Website Audit', icon: Globe, badge: auditedCount > 0 ? auditedCount : undefined },
    { id: 'ai-analysis', label: 'AI Analysis', icon: Sparkles },
    { id: 'search-history', label: 'Search History', icon: History, badge: searchJobsCount > 0 ? searchJobsCount : undefined },
    { id: 'reports', label: 'Reports', icon: FileBarChart2 },
    { id: 'market-intelligence', label: 'Market Intelligence', icon: BarChart3 },
    { id: 'import', label: 'Import Data', icon: Upload },
    { id: 'integration-status', label: 'Integration Status', icon: Activity },
  ];

  const settingsItem: NavItem = { id: 'settings', label: 'Настройки', icon: Settings };
  const isMoreSectionActive = moreItems.some((item) => item.id === activeSection);

  const handleNav = (section: NavSection) => {
    onSelectSection(section);
    onCloseMobile();
  };

  const renderNavButton = (item: NavItem) => {
    const Icon = item.icon;
    const isActive = activeSection === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => handleNav(item.id)}
        aria-current={isActive ? 'page' : undefined}
        className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF7A45] ${
          isActive
            ? 'bg-[#26282E] text-[#F4F4F5]'
            : 'text-[#8E929B] hover:text-[#E4E4E7] hover:bg-[#1C1D22]'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0">
          <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#F4F4F5]' : 'text-[#737782]'}`} />
          <span className="truncate">{item.label}</span>
        </span>
        {item.badge !== undefined && (
          <span
            className={`inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded text-[11px] font-medium tabular-nums ${
              isActive
                ? 'bg-[#34363E] text-[#F4F4F5]'
                : 'bg-[#202227] text-[#9A9EA8]'
            }`}
          >
            {item.badge}
          </span>
        )}
      </button>
    );
  };

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#141518] border-r border-[#23252B] px-4 py-5 select-none">
      {/* Brand Logo */}
      <div className="flex items-center justify-between px-2 mb-5">
        <button
          type="button"
          onClick={() => handleNav('dashboard')}
          className="flex items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF7A45] rounded-lg"
        >
          <svg
            width="28"
            height="28"
            viewBox="0 0 28 28"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <rect x="11.5" y="2.5" width="6.2" height="6.2" rx="1.4" transform="rotate(45 14 5.6)" fill="#FF7A45" />
            <rect x="17.8" y="8.8" width="6.2" height="6.2" rx="1.4" transform="rotate(45 20.3 11.9)" fill="#FF9266" />
            <rect x="5.2" y="8.8" width="6.2" height="6.2" rx="1.4" transform="rotate(45 7.7 11.9)" fill="#FF5D22" />
            <rect x="11.5" y="15.1" width="6.2" height="6.2" rx="1.4" transform="rotate(45 14 18.2)" fill="#FF7A45" />
          </svg>
          <span className="font-display text-lg font-semibold tracking-tight text-[#F4F4F5] whitespace-nowrap">
            LeadHunter
          </span>
        </button>

        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 rounded-lg text-[#8E929B] hover:text-white hover:bg-[#23252B] transition-colors"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Real Workspace Label from SQLite Settings */}
      <div className="mb-5 rounded-lg bg-[#1A1B1F] border border-[#272930] px-3 py-2.5">
        <div className="text-[10px] font-medium text-[#737782]">Workspace</div>
        <div className="text-xs font-medium text-[#E4E4E7] truncate mt-0.5">{workspaceName}</div>
      </div>

      {/* Primary Navigation */}
      <nav aria-label="Main navigation" className="flex-1 space-y-1 overflow-y-auto pr-0.5">
        <div className="space-y-1">
          {primaryItems.map(renderNavButton)}
        </div>

        {/* Collapsible secondary group */}
        <div className="pt-3 mt-3 border-t border-[#23252B]/80">
          <button
            type="button"
            onClick={() => setMoreOpen((prev) => !prev)}
            aria-expanded={moreOpen}
            className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF7A45] ${
              isMoreSectionActive && !moreOpen
                ? 'bg-[#1E2026] text-[#F4F4F5]'
                : 'text-[#8E929B] hover:text-[#E4E4E7] hover:bg-[#1C1D22]'
            }`}
          >
            <span>Ещё</span>
            <ChevronDown
              className={`w-4 h-4 shrink-0 text-[#737782] transition-transform duration-150 ${
                moreOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {moreOpen && (
            <div className="mt-1 space-y-1">
              {moreItems.map(renderNavButton)}
            </div>
          )}
        </div>
      </nav>

      {/* Pinned Settings at bottom */}
      <div className="pt-3 mt-3 border-t border-[#23252B]">
        {renderNavButton(settingsItem)}
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-[232px] shrink-0">{sidebarContent}</aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[250px] max-w-[80vw] h-full">{sidebarContent}</aside>
        </div>
      )}
    </>
  );
};
