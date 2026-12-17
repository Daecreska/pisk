import React, { useState } from 'react';
import { Menu, Plus, Search, Settings, Upload, X } from 'lucide-react';
import type { NavSection, SettingsPayload } from '../types/dashboard';

interface TopBarProps {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onOpenImport: () => void;
  onOpenAddCompany: () => void;
  onNavigate: (section: NavSection) => void;
  onOpenMobileMenu: () => void;
  settings: SettingsPayload | null;
}

export const TopBar: React.FC<TopBarProps> = ({
  searchQuery,
  onSearchChange,
  onOpenImport,
  onOpenAddCompany,
  onNavigate,
  onOpenMobileMenu,
  settings,
}) => {
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);

  const aiReady = Boolean(
    settings?.providers.geminiConfigured ||
      settings?.providers.groqConfigured ||
      settings?.providers.openrouterConfigured ||
      settings?.providers.ollamaConfigured,
  );

  return (
    <header className="border-b border-[#22242A] bg-[#141518] px-5 lg:px-7 py-3.5">
      <div className="flex items-center justify-between gap-3">
        {/* Left: Mobile Menu Trigger + Global Search */}
        <div className="flex items-center gap-2.5 flex-1 min-w-0 max-w-lg">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Open navigation menu"
            className="lg:hidden p-2 rounded-lg bg-[#1C1D22] border border-[#282A31] text-[#D4D4D8] hover:text-white transition-colors shrink-0"
          >
            <Menu className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setMobileSearchOpen((v) => !v)}
            aria-label="Toggle search bar"
            aria-expanded={mobileSearchOpen}
            className="sm:hidden p-2 rounded-lg bg-[#1C1D22] border border-[#282A31] text-[#D4D4D8] hover:text-white transition-colors shrink-0"
          >
            <Search className="w-4 h-4" />
          </button>

          <div className="hidden sm:block relative flex-1 min-w-0">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#737782]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search companies, categories, cities..."
              aria-label="Search companies, categories, cities"
              className="w-full h-9.5 rounded-full bg-[#1B1C20] border border-[#282A32] pl-10 pr-8 text-xs text-[#F4F4F5] placeholder:text-[#737782] focus:outline-none focus:border-[#FF7A45]/60 focus-visible:ring-2 focus-visible:ring-[#FF7A45]/40 transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#737782] hover:text-[#F4F4F5]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Right: Real Actions */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onOpenAddCompany}
            className="hidden sm:inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-[#1C1D22] border border-[#282A31] hover:border-[#363842] text-xs font-medium text-[#E4E4E7] hover:text-white transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Company</span>
          </button>

          <button
            type="button"
            onClick={onOpenImport}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] active:scale-[0.99] text-[#141518] text-xs font-semibold transition-all whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF7A45]"
          >
            <Upload className="w-3.5 h-3.5 stroke-[2.5]" />
            <span>Import Data</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('settings')}
            aria-label={aiReady ? 'Settings (AI provider configured)' : 'Settings (API not configured)'}
            title={aiReady ? 'AI Provider Configured' : 'API не настроен'}
            className={`inline-flex items-center justify-center w-9 h-9 rounded-full border transition-colors shrink-0 ${
              aiReady
                ? 'bg-[#1C1D22] border-[#282A31] text-[#D4D4D8] hover:text-white'
                : 'bg-[#1C1D22] border-[#F59E0B]/50 text-[#F59E0B] hover:border-[#F59E0B]'
            }`}
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </div>

      {mobileSearchOpen && (
        <div className="sm:hidden mt-3 relative">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#737782]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search companies, categories, cities..."
            aria-label="Mobile search companies"
            className="w-full h-9 rounded-full bg-[#1B1C20] border border-[#282A32] pl-10 pr-8 text-xs text-[#F4F4F5] placeholder:text-[#737782] focus:outline-none focus:border-[#FF7A45]/60"
          />
        </div>
      )}
    </header>
  );
};
