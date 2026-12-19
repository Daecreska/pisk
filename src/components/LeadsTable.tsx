import React, { useState } from 'react';
import {
  ArrowUpDown,
  ChevronDown,
  Download,
  Eye,
  Filter,
  Globe,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { BusinessRecord, WebsiteStatus } from '../types/dashboard';
import {
  exportBusinessesToCsv,
  formatWebsiteStatusLabel,
  websiteStatusTone,
} from '../utils/analytics';

interface LeadsTableProps {
  title?: string;
  businesses: BusinessRecord[];
  categories: string[];
  searchQuery: string;
  onSearchChange: (q: string) => void;
  categoryFilter: string;
  onCategoryChange: (c: string) => void;
  statusFilter: string;
  onStatusChange: (s: string) => void;
  priorityFilter?: string;
  onPriorityChange?: (p: string) => void;
  sortBy: string;
  sortDir: 'asc' | 'desc';
  onSortChange: (col: string) => void;
  onInspect: (business: BusinessRecord) => void;
  onAudit: (businessId: number) => Promise<void>;
  onAnalyze: (businessId: number) => Promise<void>;
  onDelete: (businessId: number) => Promise<void>;
  onBulkDelete: (ids: number[]) => Promise<void>;
  onAddToCrm: (businessId: number) => Promise<void>;
  onOpenImport: () => void;
  onOpenAddCompany: () => void;
  busyActionId?: string | null;
}

const WEBSITE_STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'All', label: 'All Statuses' },
  { value: 'verified_ok', label: 'Verified OK' },
  { value: 'weak', label: 'Weak Website' },
  { value: 'confirmed_absent', label: 'No Website' },
  { value: 'unreachable', label: 'Unreachable' },
  { value: 'not_verified', label: 'Not Verified' },
];

export const LeadsTable: React.FC<LeadsTableProps> = ({
  title = 'Leads Database',
  businesses,
  categories,
  searchQuery,
  onSearchChange,
  categoryFilter,
  onCategoryChange,
  statusFilter,
  onStatusChange,
  priorityFilter = 'All',
  onPriorityChange,
  sortBy,
  sortDir,
  onSortChange,
  onInspect,
  onAudit,
  onAnalyze,
  onDelete,
  onBulkDelete,
  onAddToCrm,
  onOpenImport,
  onOpenAddCompany,
  busyActionId,
}) => {
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

  const allSelected =
    businesses.length > 0 && businesses.every((b) => selectedIds.has(b.id));

  const toggleAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(businesses.map((b) => b.id)));
    }
  };

  const toggleRow = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleExportCsv = () => {
    const subset =
      selectedIds.size > 0
        ? businesses.filter((b) => selectedIds.has(b.id))
        : businesses;
    const csv = exportBusinessesToCsv(subset);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'leadhunter-leads-export.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleDeleteSelected = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    await onBulkDelete(ids);
    setSelectedIds(new Set());
  };

  const renderSortHeader = (col: string, label: string) => (
    <button
      type="button"
      onClick={() => onSortChange(col)}
      className={`inline-flex items-center gap-1 hover:text-[#E4E4E7] transition-colors ${
        sortBy === col ? 'text-[#FF7A45]' : ''
      }`}
    >
      <span>{label}</span>
      <ArrowUpDown className="w-3 h-3" />
    </button>
  );

  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    categoryFilter !== 'All' ||
    statusFilter !== 'All' ||
    priorityFilter !== 'All';

  return (
    <section
      aria-label={title}
      className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5"
    >
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-display text-base font-semibold text-[#F4F4F5]">{title}</h2>
          <span className="text-xs text-[#8E929B] tabular-nums">
            {businesses.length} {businesses.length === 1 ? 'record' : 'records'}
          </span>

          {selectedIds.size > 0 && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#F4F4F5]"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export ({selectedIds.size})</span>
              </button>
              <button
                type="button"
                onClick={handleDeleteSelected}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#EF4444]/15 hover:bg-[#EF4444]/25 border border-[#EF4444]/40 text-xs font-medium text-[#EF4444]"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete ({selectedIds.size})</span>
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#737782]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Filter name, city..."
              aria-label="Filter leads table"
              className="h-8 w-44 rounded-lg bg-[#141518] border border-[#282A31] pl-8 pr-2.5 text-xs text-[#F4F4F5] placeholder:text-[#737782] focus:outline-none focus:border-[#FF7A45]"
            />
          </div>

          <div className="relative">
            <label htmlFor="leads-category-filter" className="sr-only">
              Filter by category
            </label>
            <select
              id="leads-category-filter"
              value={categoryFilter}
              onChange={(e) => onCategoryChange(e.target.value)}
              className="appearance-none h-8 rounded-lg bg-[#1C1D22] border border-[#282A31] pl-3 pr-7 text-xs font-medium text-[#E4E4E7] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF7A45]"
            >
              <option value="All" className="bg-[#1A1B1F]">
                Categories
              </option>
              {categories.map((cat) => (
                <option key={cat} value={cat} className="bg-[#1A1B1F]">
                  {cat}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#8E929B]" />
          </div>

          <div className="relative">
            <label htmlFor="leads-status-filter" className="sr-only">
              Filter by website status
            </label>
            <Filter className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#8E929B]" />
            <select
              id="leads-status-filter"
              value={statusFilter}
              onChange={(e) => onStatusChange(e.target.value)}
              className={`appearance-none h-8 rounded-lg bg-[#1C1D22] border pl-8 pr-7 text-xs font-medium text-[#E4E4E7] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF7A45] ${
                statusFilter !== 'All' ? 'border-[#FF7A45]/70 text-white' : 'border-[#282A31]'
              }`}
            >
              {WEBSITE_STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value} className="bg-[#1A1B1F]">
                  {opt.label}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#8E929B]" />
          </div>

          {onPriorityChange && (
            <div className="relative">
              <label htmlFor="leads-priority-filter" className="sr-only">
                Filter by priority tier
              </label>
              <select
                id="leads-priority-filter"
                value={priorityFilter}
                onChange={(e) => onPriorityChange(e.target.value)}
                className="appearance-none h-8 rounded-lg bg-[#1C1D22] border border-[#282A31] pl-3 pr-7 text-xs font-medium text-[#E4E4E7] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF7A45]"
              >
                <option value="All" className="bg-[#1A1B1F]">All Tiers</option>
                <option value="A" className="bg-[#1A1B1F]">Priority A</option>
                <option value="B" className="bg-[#1A1B1F]">Priority B</option>
                <option value="C" className="bg-[#1A1B1F]">Priority C</option>
              </select>
              <ChevronDown className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#8E929B]" />
            </div>
          )}

          {businesses.length > 0 && (
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleExportCsv}
                aria-label="Export visible leads to CSV"
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-[#1C1D22] border border-[#282A31] hover:border-[#363842] text-xs font-medium text-[#E4E4E7]"
              >
                <Download className="w-3.5 h-3.5 text-[#A1A5B0]" />
                <span>CSV</span>
              </button>
              <a
                href={`/api/export/xlsx?search=${encodeURIComponent(searchQuery)}&category=${encodeURIComponent(categoryFilter)}&websiteStatus=${encodeURIComponent(statusFilter)}&priorityTier=${encodeURIComponent(priorityFilter)}`}
                className="inline-flex items-center h-8 px-2.5 rounded-lg bg-[#1C1D22] border border-[#282A31] hover:border-[#363842] text-xs font-medium text-[#E4E4E7]"
              >
                XLSX
              </a>
              <a
                href={`/api/export/pdf?search=${encodeURIComponent(searchQuery)}&category=${encodeURIComponent(categoryFilter)}&websiteStatus=${encodeURIComponent(statusFilter)}&priorityTier=${encodeURIComponent(priorityFilter)}`}
                className="inline-flex items-center h-8 px-2.5 rounded-lg bg-[#1C1D22] border border-[#282A31] hover:border-[#363842] text-xs font-medium text-[#E4E4E7]"
              >
                PDF
              </a>
            </div>
          )}
        </div>
      </div>

      {/* Empty State vs Data Grid */}
      {businesses.length === 0 ? (
        <div className="rounded-xl bg-[#15161A] border border-[#23252C] p-8 text-center">
          {hasActiveFilters ? (
            <>
              <p className="text-sm font-medium text-[#E4E4E7] mb-1">
                По вашему запросу компании не найдены
              </p>
              <p className="text-xs text-[#8E929B] mb-4">
                Попробуйте изменить поисковый запрос или сбросить фильтры.
              </p>
              <button
                type="button"
                onClick={() => {
                  onSearchChange('');
                  onCategoryChange('All');
                  onStatusChange('All');
                  onPriorityChange?.('All');
                }}
                className="px-3.5 py-2 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#F4F4F5]"
              >
                Сбросить фильтры
              </button>
            </>
          ) : (
            <>
              <p className="text-sm font-medium text-[#E4E4E7] mb-1">
                База компаний пуста. Загрузите CSV, XLSX или JSON из GeoLeadScraper.
              </p>
              <p className="text-xs text-[#8E929B] mb-4">
                После импорта записи сохранятся в SQLite и станут доступны для аудита сайтов и AI-анализа.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={onOpenImport}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Import CSV / XLSX / JSON</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenAddCompany}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-[#F4F4F5] text-xs font-medium"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Manually</span>
                </button>
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#25272D] text-[11px] font-medium text-[#737782]">
                <th className="py-2.5 pr-3 w-8">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleAll}
                    aria-label="Select all visible companies"
                    className="w-3.5 h-3.5 rounded border-[#3B3E47] bg-[#141518] accent-[#FF7A45] cursor-pointer"
                  />
                </th>
                <th className="py-2.5 pr-4">{renderSortHeader('name', 'Company')}</th>
                <th className="py-2.5 pr-4">{renderSortHeader('category', 'Category')}</th>
                <th className="py-2.5 pr-4">{renderSortHeader('city', 'City')}</th>
                <th className="py-2.5 pr-4">Website Status</th>
                <th className="py-2.5 pr-4">{renderSortHeader('audit_score', 'Audit')}</th>
                <th className="py-2.5 pr-4">{renderSortHeader('lead_score', 'Lead Score')}</th>
                <th className="py-2.5 pr-4">{renderSortHeader('priority_tier', 'Tier')}</th>
                <th className="py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#22242A] text-xs">
              {businesses.map((row) => {
                const isChecked = selectedIds.has(row.id);
                const isAuditing = busyActionId === `audit-${row.id}`;
                const isAnalyzing = busyActionId === `analyze-${row.id}`;
                return (
                  <tr
                    key={row.id}
                    className={`transition-colors hover:bg-[#202227]/70 ${
                      isChecked ? 'bg-[#202227]/50' : ''
                    }`}
                  >
                    <td className="py-3 pr-3">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleRow(row.id)}
                        aria-label={`Select ${row.name}`}
                        className="w-3.5 h-3.5 rounded border-[#3B3E47] bg-[#141518] accent-[#FF7A45] cursor-pointer"
                      />
                    </td>
                    <td className="py-3 pr-4">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-[#E4E4E7]">{row.name}</span>
                        {typeof row.sources_count === 'number' && row.sources_count > 1 && (
                          <span
                            title={`Confirmed in: ${row.sources_list || row.source}`}
                            className="px-1.5 py-0.5 rounded bg-[#22C55E]/15 text-[#22C55E] text-[10px] font-semibold"
                          >
                            {row.sources_count} src
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#737782] truncate max-w-[240px]">
                        {row.website || row.phone || row.address}
                        {row.sources_list ? ` · [${row.sources_list}]` : ''}
                      </div>
                    </td>
                    <td className="py-3 pr-4 text-[#A1A5B0] whitespace-nowrap">{row.category}</td>
                    <td className="py-3 pr-4 text-[#A1A5B0] whitespace-nowrap">{row.city}</td>
                    <td className="py-3 pr-4 whitespace-nowrap">
                      <span className={`font-medium ${websiteStatusTone(row.website_status as WebsiteStatus)}`}>
                        {formatWebsiteStatusLabel(row.website_status as WebsiteStatus)}
                      </span>
                    </td>
                    <td className="py-3 pr-4 tabular-nums text-[#E4E4E7] whitespace-nowrap">
                      {row.audit_score !== null ? `${row.audit_score}/100` : '—'}
                    </td>
                    <td className="py-3 pr-4 tabular-nums text-[#E4E4E7] whitespace-nowrap">
                      {row.lead_score !== null ? `${row.lead_score}/100` : '—'}
                    </td>
                    <td className="py-3 pr-4 tabular-nums whitespace-nowrap font-semibold">
                      {row.priority_tier ? (
                        <span
                          className={
                            row.priority_tier === 'A'
                              ? 'text-[#22C55E]'
                              : row.priority_tier === 'B'
                                ? 'text-[#FF7A45]'
                                : 'text-[#A1A5B0]'
                          }
                        >
                          {row.priority_tier}
                        </span>
                      ) : (
                        <span className="text-[#737782]">—</span>
                      )}
                    </td>
                    <td className="py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {row.website && (
                          <button
                            type="button"
                            disabled={isAuditing}
                            onClick={() => onAudit(row.id)}
                            aria-label={`Audit website of ${row.name}`}
                            title="Run real HTTP website audit"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#23252B] hover:bg-[#2D3038] text-[#D4D6DC] hover:text-white text-[11px] disabled:opacity-50"
                          >
                            <Globe className="w-3 h-3" />
                            <span>{isAuditing ? '...' : 'Audit'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isAnalyzing}
                          onClick={() => onAnalyze(row.id)}
                          aria-label={`Analyze ${row.name} with AI`}
                          title="Run real AI analysis"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#23252B] hover:bg-[#2D3038] text-[#FF7A45] text-[11px] disabled:opacity-50"
                        >
                          <Sparkles className="w-3 h-3" />
                          <span>{isAnalyzing ? '...' : 'Analyze'}</span>
                        </button>
                        {!row.crm_id && (
                          <button
                            type="button"
                            onClick={() => onAddToCrm(row.id)}
                            aria-label={`Add ${row.name} to CRM`}
                            className="px-2 py-1 rounded bg-[#23252B] hover:bg-[#2D3038] text-[#A1A5B0] hover:text-white text-[11px]"
                          >
                            + CRM
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onInspect(row)}
                          aria-label={`View ${row.name}`}
                          className="p-1.5 rounded text-[#A1A5B0] hover:text-white hover:bg-[#26282E]"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDelete(row.id)}
                          aria-label={`Delete ${row.name}`}
                          className="p-1.5 rounded text-[#8E929B] hover:text-[#EF4444] hover:bg-[#EF4444]/10"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
