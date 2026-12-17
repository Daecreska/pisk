import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Globe,
  RefreshCw,
  SearchCode,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  BusinessDetailsPayload,
  BusinessRecord,
  MultiFormatOffers,
  WebsiteStatus,
} from '../types/dashboard';
import { formatWebsiteStatusLabel, websiteStatusTone } from '../utils/analytics';

interface BusinessFormModalProps {
  open: boolean;
  initial?: BusinessRecord | null;
  onClose: () => void;
  onSave: (payload: Record<string, unknown>, id?: number) => Promise<void>;
}

export const BusinessFormModal: React.FC<BusinessFormModalProps> = ({
  open,
  initial,
  onClose,
  onSave,
}) => {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState('');
  const [websiteStatus, setWebsiteStatus] = useState<WebsiteStatus>('not_verified');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setName(initial?.name ?? '');
      setCategory(initial?.category === 'Unknown' ? '' : (initial?.category ?? ''));
      setCity(initial?.city === 'Unknown' ? '' : (initial?.city ?? ''));
      setAddress(initial?.address === 'Unknown' ? '' : (initial?.address ?? ''));
      setPhone(initial?.phone ?? '');
      setEmail(initial?.email ?? '');
      setWebsite(initial?.website ?? '');
      setWebsiteStatus(initial?.website_status ?? 'not_verified');
      setError('');
    }
  }, [open, initial]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Company name is required.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave(
        {
          name: name.trim(),
          category: category.trim() || 'Unknown',
          city: city.trim() || 'Unknown',
          address: address.trim() || 'Unknown',
          phone: phone.trim() || null,
          email: email.trim() || null,
          website: website.trim() || null,
          website_status: websiteStatus,
        },
        initial?.id,
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save company.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="business-form-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs"
    >
      <div className="w-full max-w-lg rounded-xl bg-[#1A1B1F] border border-[#2C2E36] shadow-2xl p-5">
        <div className="flex items-center justify-between mb-4">
          <h2 id="business-form-title" className="font-display text-base font-semibold text-[#F4F4F5]">
            {initial ? 'Edit Company Record' : 'Add Company to SQLite'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-[#8E929B] hover:text-white hover:bg-[#26282E]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label htmlFor="biz-name" className="block text-xs text-[#A1A5B0] mb-1">
              Company Name *
            </label>
            <input
              id="biz-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Official business name"
              className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5] focus:outline-none focus:border-[#FF7A45]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="biz-category" className="block text-xs text-[#A1A5B0] mb-1">
                Category
              </label>
              <input
                id="biz-category"
                type="text"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Unknown if empty"
                className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5] focus:outline-none focus:border-[#FF7A45]"
              />
            </div>
            <div>
              <label htmlFor="biz-city" className="block text-xs text-[#A1A5B0] mb-1">
                City
              </label>
              <input
                id="biz-city"
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Unknown if empty"
                className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5] focus:outline-none focus:border-[#FF7A45]"
              />
            </div>
          </div>

          <div>
            <label htmlFor="biz-address" className="block text-xs text-[#A1A5B0] mb-1">
              Address
            </label>
            <input
              id="biz-address"
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Street address"
              className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5] focus:outline-none focus:border-[#FF7A45]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="biz-phone" className="block text-xs text-[#A1A5B0] mb-1">
                Phone
              </label>
              <input
                id="biz-phone"
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Verified phone"
                className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5] focus:outline-none focus:border-[#FF7A45]"
              />
            </div>
            <div>
              <label htmlFor="biz-email" className="block text-xs text-[#A1A5B0] mb-1">
                Email
              </label>
              <input
                id="biz-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Verified email"
                className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5] focus:outline-none focus:border-[#FF7A45]"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="biz-website" className="block text-xs text-[#A1A5B0] mb-1">
                Website URL
              </label>
              <input
                id="biz-website"
                type="text"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                placeholder="https://example.com"
                className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5] focus:outline-none focus:border-[#FF7A45]"
              />
            </div>
            <div>
              <label htmlFor="biz-web-status" className="block text-xs text-[#A1A5B0] mb-1">
                Website Verification Status
              </label>
              <select
                id="biz-web-status"
                value={websiteStatus}
                onChange={(e) => setWebsiteStatus(e.target.value as WebsiteStatus)}
                className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5] focus:outline-none focus:border-[#FF7A45]"
              >
                <option value="not_verified">Not Verified</option>
                <option value="confirmed_absent">Confirmed Absent (No Website)</option>
                <option value="verified_ok">Verified OK</option>
                <option value="weak">Weak Website</option>
                <option value="unreachable">Unreachable</option>
              </select>
            </div>
          </div>

          {error && <p className="text-xs text-[#EF4444]">{error}</p>}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#E4E4E7]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-xs font-semibold text-[#141518] disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save to SQLite'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface BusinessDetailModalProps {
  business: BusinessRecord | null;
  onClose: () => void;
  onEdit: (business: BusinessRecord) => void;
  onAudit: (businessId: number) => Promise<void>;
  onAnalyze: (businessId: number) => Promise<void>;
  onEnrich: (businessId: number) => Promise<void>;
  onRecalculateScore: (businessId: number) => Promise<void>;
  onAddToCrm: (businessId: number, offerText?: string) => Promise<void>;
  busyAction?: string | null;
}

type DetailTab = 'overview' | 'audit' | 'ai_offers' | 'concept';

export const BusinessDetailModal: React.FC<BusinessDetailModalProps> = ({
  business,
  onClose,
  onEdit,
  onAudit,
  onAnalyze,
  onEnrich,
  onRecalculateScore,
  onAddToCrm,
  busyAction,
}) => {
  const [tab, setTab] = useState<DetailTab>('overview');
  const [details, setDetails] = useState<BusinessDetailsPayload | null>(null);
  const [offers, setOffers] = useState<MultiFormatOffers | null>(null);
  const [generatingOffers, setGeneratingOffers] = useState(false);
  const [generatingConcept, setGeneratingConcept] = useState(false);
  const [modalError, setModalError] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const loadDetails = useCallback(async () => {
    if (!business) return;
    try {
      const res = await fetch(`/api/businesses/${business.id}/details`);
      if (res.ok) {
        setDetails((await res.json()) as BusinessDetailsPayload);
      }
    } catch {
      // keep existing
    }
  }, [business]);

  useEffect(() => {
    if (business) {
      setTab('overview');
      setOffers(null);
      setModalError('');
      void loadDetails();
    } else {
      setDetails(null);
    }
  }, [business, loadDetails]);

  if (!business) return null;

  const activeBiz = details?.business ?? business;
  const breakdown = details?.scoreBreakdown ?? null;
  const latestAudit = details?.audits[0] ?? null;
  const latestAi = details?.analyses[0] ?? null;
  const latestConcept = details?.websiteConcepts[0] ?? null;

  const handleGenerateOffers = async () => {
    setGeneratingOffers(true);
    setModalError('');
    try {
      const res = await fetch(`/api/ai/offers/${business.id}`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to generate offers');
      }
      setOffers(data.offers as MultiFormatOffers);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Offer generation error');
    } finally {
      setGeneratingOffers(false);
    }
  };

  const handleGenerateConcept = async () => {
    setGeneratingConcept(true);
    setModalError('');
    try {
      const res = await fetch(`/api/ai/website-concept/${business.id}`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to generate website concept');
      }
      await loadDetails();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Concept generation error');
    } finally {
      setGeneratingConcept(false);
    }
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // clipboard fallback unavailable
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="biz-detail-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
    >
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-xl bg-[#1A1B1F] border border-[#2C2E36] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="p-5 border-b border-[#25272D] flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-[#FF7A45]">
              <span>
                {activeBiz.category} · {activeBiz.city}
              </span>
              {activeBiz.priority_tier && (
                <span className="px-2 py-0.5 rounded bg-[#22C55E]/15 text-[#22C55E] tabular-nums">
                  Priority {activeBiz.priority_tier}
                </span>
              )}
              <span className="text-[#8E929B]">Activity: {activeBiz.activity_status}</span>
            </div>
            <h2 id="biz-detail-title" className="font-display text-lg font-semibold text-[#F4F4F5] mt-0.5">
              {activeBiz.name}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <a
              href={`/api/export/business/${activeBiz.id}/pdf`}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#23252B] hover:bg-[#2F323B] text-xs font-medium text-[#E4E4E7]"
            >
              <Download className="w-3.5 h-3.5" />
              <span>PDF Dossier</span>
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close details"
              className="p-1.5 rounded-lg text-[#8E929B] hover:text-white hover:bg-[#26282E]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 pt-3 border-b border-[#25272D] flex flex-wrap gap-2 bg-[#16171B]">
          {[
            { id: 'overview' as DetailTab, label: 'Overview & Score' },
            { id: 'audit' as DetailTab, label: 'Audit Evidence & Contacts' },
            { id: 'ai_offers' as DetailTab, label: 'AI & Offer Generator' },
            { id: 'concept' as DetailTab, label: 'Website Concept Preview' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors ${
                tab === item.id
                  ? 'border-[#FF7A45] text-[#F4F4F5]'
                  : 'border-transparent text-[#8E929B] hover:text-[#E4E4E7]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Scrollable Content */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {modalError && (
            <div className="rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/30 px-3 py-2 text-xs text-[#EF4444]">
              {modalError}
            </div>
          )}

          {tab === 'overview' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg bg-[#151619] border border-[#24262C] p-3">
                  <div className="text-[#737782]">Address</div>
                  <div className="text-[#E4E4E7] mt-0.5">{activeBiz.address}</div>
                </div>
                <div className="rounded-lg bg-[#151619] border border-[#24262C] p-3">
                  <div className="text-[#737782]">Phone / Email</div>
                  <div className="text-[#E4E4E7] mt-0.5">
                    {activeBiz.phone || 'Unknown / Not Verified'}
                  </div>
                  <div className="text-[#A1A5B0] truncate">
                    {activeBiz.email || 'Email: Unknown / Not Verified'}
                  </div>
                </div>
                <div className="rounded-lg bg-[#151619] border border-[#24262C] p-3">
                  <div className="text-[#737782]">Website</div>
                  <div className="text-[#E4E4E7] truncate mt-0.5">
                    {activeBiz.website || 'Not Verified / Absent'}
                  </div>
                  <div className={`text-[11px] font-medium mt-0.5 ${websiteStatusTone(activeBiz.website_status)}`}>
                    {formatWebsiteStatusLabel(activeBiz.website_status)}
                  </div>
                </div>
                <div className="rounded-lg bg-[#151619] border border-[#24262C] p-3">
                  <div className="text-[#737782]">Provenance &amp; Scores</div>
                  <div className="text-[#E4E4E7] mt-0.5 tabular-nums">
                    Audit: {activeBiz.audit_score !== null ? `${activeBiz.audit_score}/100` : 'Not audited'} · Lead:{' '}
                    {activeBiz.lead_score !== null ? `${activeBiz.lead_score}/100` : '—'}
                  </div>
                  <div className="text-[11px] text-[#8E929B] mt-0.5">
                    Source: {activeBiz.source} ({activeBiz.source_date.slice(0, 10)})
                  </div>
                </div>
              </div>

              {/* 4-Component Programmatic Score Breakdown */}
              {breakdown && (
                <div className="rounded-xl bg-[#141518] border border-[#25272D] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-[#F4F4F5]">
                      Прозрачный Lead Score ({breakdown.totalScore}/100)
                    </div>
                    <button
                      type="button"
                      onClick={() => void onRecalculateScore(activeBiz.id).then(loadDetails)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#23252B] hover:bg-[#2E313A] text-[11px] text-[#E4E4E7]"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Recalculate</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    {[
                      { title: 'Need Score', block: breakdown.need, color: '#FF7A45' },
                      { title: 'Commercial Potential', block: breakdown.commercial, color: '#22C55E' },
                      { title: `Activity (${breakdown.activity.status})`, block: breakdown.activity, color: '#38BDF8' },
                      { title: 'Contactability', block: breakdown.contactability, color: '#F59E0B' },
                    ].map(({ title, block, color }) => {
                      const pct = block.max > 0 ? Math.round((block.score / block.max) * 100) : 0;
                      return (
                        <div key={title} className="rounded-lg bg-[#1A1B1F] border border-[#25272D] p-3 space-y-2">
                          <div className="flex items-center justify-between tabular-nums">
                            <span className="font-medium text-[#E4E4E7]">{title}</span>
                            <span className="font-semibold text-[#F4F4F5]">
                              {block.score}/{block.max}
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-[#24262E] overflow-hidden">
                            <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: color }} />
                          </div>
                          <ul className="space-y-1 text-[11px] text-[#8E929B]">
                            {block.factors.map((f, idx) => (
                              <li key={idx} className="flex justify-between gap-2">
                                <span className="truncate">{f.factor}: {f.evidence}</span>
                                <span className="text-[#D4D6DC] tabular-nums shrink-0">+{f.points}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'audit' && (
            <div className="space-y-4 text-xs">
              {!latestAudit ? (
                <div className="rounded-xl bg-[#141518] border border-[#25272D] p-6 text-center text-[#8E929B]">
                  Технический аудит сайта ещё не проводился.
                </div>
              ) : (
                <div className="rounded-xl bg-[#141518] border border-[#25272D] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-[#F4F4F5]">
                      Последний аудит: {latestAudit.url_checked}
                    </div>
                    <span className="font-semibold text-[#FF7A45] tabular-nums">
                      Score: {latestAudit.audit_score}/100
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                    <div className="rounded bg-[#1A1B1F] p-2">HTTP: {latestAudit.http_status ?? '—'}</div>
                    <div className="rounded bg-[#1A1B1F] p-2">Latency: {latestAudit.response_time_ms ?? '—'}ms</div>
                    <div className="rounded bg-[#1A1B1F] p-2">HTTPS: {latestAudit.is_https ? 'Да' : 'Нет'}</div>
                    <div className="rounded bg-[#1A1B1F] p-2">Viewport: {latestAudit.has_viewport_meta ? 'Да' : 'Нет'}</div>
                    <div className="rounded bg-[#1A1B1F] p-2">Форма: {latestAudit.has_contact_form ? 'Да' : 'Нет'}</div>
                    <div className="rounded bg-[#1A1B1F] p-2">Онлайн-запись: {latestAudit.has_online_booking ? 'Да' : 'Нет'}</div>
                    <div className="rounded bg-[#1A1B1F] p-2">Мессенджеры: {latestAudit.has_messengers ? 'Да' : 'Нет'}</div>
                    <div className="rounded bg-[#1A1B1F] p-2">SPA Shell: {latestAudit.is_spa_shell ? 'Да' : 'Нет'}</div>
                  </div>
                  {latestAudit.lighthouse_performance != null && (
                    <div className="text-[#A1A5B0] tabular-nums">
                      PageSpeed Insights — Performance: {latestAudit.lighthouse_performance}/100 · SEO:{' '}
                      {latestAudit.lighthouse_seo ?? '—'}/100
                    </div>
                  )}
                  <div className="text-[#A1A5B0]">
                    <span className="text-[#737782]">Detected Issues: </span>
                    {(JSON.parse(latestAudit.issues_json || '[]') as string[]).join(' · ') || 'Нет критических проблем'}
                  </div>
                </div>
              )}

              <div className="rounded-xl bg-[#141518] border border-[#25272D] p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-[#F4F4F5]">
                    Контакты компании ({details?.contacts.length ?? 0})
                  </div>
                  <button
                    type="button"
                    disabled={busyAction === `enrich-${activeBiz.id}`}
                    onClick={() => void onEnrich(activeBiz.id).then(loadDetails)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#23252B] hover:bg-[#2F323B] text-[11px] text-[#E4E4E7]"
                  >
                    <SearchCode className="w-3 h-3" />
                    <span>{busyAction === `enrich-${activeBiz.id}` ? 'Enriching...' : 'Enrich Contacts'}</span>
                  </button>
                </div>
                {!details || details.contacts.length === 0 ? (
                  <p className="text-[#8E929B]">Дополнительные контакты пока не извлечены.</p>
                ) : (
                  <div className="divide-y divide-[#22242A]">
                    {details.contacts.map((c) => (
                      <div key={c.id} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-mono text-[#FF7A45] uppercase mr-2">{c.type}</span>
                          <span className="text-[#E4E4E7]">{c.value}</span>
                        </div>
                        <span className="text-[11px] text-[#737782]">{c.source}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'ai_offers' && (
            <div className="space-y-4 text-xs">
              {latestAi ? (
                <div className="rounded-xl bg-[#141518] border border-[#25272D] p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#F4F4F5]">
                      Последний AI-анализ ({latestAi.provider}/{latestAi.model})
                    </span>
                    <span className="text-[#737782]">{latestAi.analyzed_at.slice(0, 16).replace('T', ' ')}</span>
                  </div>
                  <p className="text-[#D4D6DC] leading-relaxed">{latestAi.summary}</p>
                  <div className="text-[#A1A5B0]">
                    <span className="text-[#737782]">Оффер: </span>
                    <span className="text-[#22C55E]">{latestAi.recommended_offer}</span>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl bg-[#141518] border border-[#25272D] p-4 text-[#8E929B]">
                  AI-анализ для этой компании ещё не выполнялся. Нажмите «Run AI Analysis» ниже.
                </div>
              )}

              <div className="rounded-xl bg-[#141518] border border-[#25272D] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-[#F4F4F5]">4-форматный генератор коммерческих предложений</div>
                    <div className="text-[11px] text-[#8E929B]">
                      Telegram, Cold Email, Tech Audit Summary и подробное КП строго по данным SQLite.
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={generatingOffers}
                    onClick={() => void handleGenerateOffers()}
                    className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] font-semibold disabled:opacity-50"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{generatingOffers ? 'Generating...' : 'Generate 4 Formats'}</span>
                  </button>
                </div>

                {offers && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {(
                      [
                        { key: 'telegram_message', label: '1. Telegram / WhatsApp' },
                        { key: 'cold_email', label: '2. Cold Email' },
                        { key: 'tech_audit_summary', label: '3. Tech Audit Summary' },
                        { key: 'detailed_proposal', label: '4. Detailed KP' },
                      ] as const
                    ).map((fmt) => (
                      <div key={fmt.key} className="rounded-lg bg-[#1A1B1F] border border-[#25272D] p-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-[#E4E4E7]">{fmt.label}</span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleCopy(fmt.key, offers[fmt.key])}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#23252B] text-[11px] text-[#E4E4E7]"
                            >
                              {copiedKey === fmt.key ? <Check className="w-3 h-3 text-[#22C55E]" /> : <Copy className="w-3 h-3" />}
                              <span>{copiedKey === fmt.key ? 'Copied' : 'Copy'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void onAddToCrm(activeBiz.id, offers[fmt.key])}
                              className="px-2 py-0.5 rounded bg-[#FF7A45]/20 text-[11px] text-[#FF7A45]"
                            >
                              Save to CRM
                            </button>
                          </div>
                        </div>
                        <textarea
                          rows={5}
                          value={offers[fmt.key]}
                          onChange={(e) =>
                            setOffers((prev) => (prev ? { ...prev, [fmt.key]: e.target.value } : prev))
                          }
                          className="w-full rounded bg-[#141518] border border-[#262830] p-2 text-xs text-[#E4E4E7]"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'concept' && (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-[#F4F4F5]">Концепт нового сайта для презентации клиенту</div>
                  <div className="text-[11px] text-[#8E929B]">
                    HTML рендерится в изолированном sandbox-контейнере без доступа к скриптам и origin.
                  </div>
                </div>
                <button
                  type="button"
                  disabled={generatingConcept}
                  onClick={() => void handleGenerateConcept()}
                  className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] font-semibold disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{generatingConcept ? 'Generating...' : 'Generate Website Concept'}</span>
                </button>
              </div>

              {!latestConcept ? (
                <div className="rounded-xl bg-[#141518] border border-[#25272D] p-8 text-center text-[#8E929B]">
                  Концепт сайта ещё не создан. Нажмите кнопку выше, чтобы сгенерировать персонализированный макет.
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="text-[11px] text-[#8E929B]">
                    Создано {latestConcept.created_at.slice(0, 16).replace('T', ' ')} ({latestConcept.provider}/
                    {latestConcept.model})
                  </div>
                  <iframe
                    title={`Website concept for ${activeBiz.name}`}
                    srcDoc={latestConcept.html_preview}
                    sandbox=""
                    className="w-full h-[380px] rounded-xl border border-[#2B2D35] bg-[#111214]"
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="p-4 border-t border-[#25272D] flex flex-wrap items-center justify-between gap-2 bg-[#16171B]">
          <div className="flex flex-wrap items-center gap-2">
            {activeBiz.website && (
              <button
                type="button"
                disabled={busyAction === `audit-${activeBiz.id}`}
                onClick={() => void onAudit(activeBiz.id).then(loadDetails)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#F4F4F5]"
              >
                <Globe className="w-3.5 h-3.5" />
                <span>{busyAction === `audit-${activeBiz.id}` ? 'Auditing...' : 'Audit Website'}</span>
              </button>
            )}
            <button
              type="button"
              disabled={busyAction === `analyze-${activeBiz.id}`}
              onClick={() => void onAnalyze(activeBiz.id).then(loadDetails)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-xs font-semibold text-[#141518]"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{busyAction === `analyze-${activeBiz.id}` ? 'Analyzing...' : 'Run AI Analysis'}</span>
            </button>
            {!activeBiz.crm_id && (
              <button
                type="button"
                onClick={() => void onAddToCrm(activeBiz.id).then(loadDetails)}
                className="px-3 py-1.5 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#F4F4F5]"
              >
                Add to CRM
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onEdit(activeBiz);
              }}
              className="px-3 py-1.5 rounded-lg bg-[#23252B] hover:bg-[#2E313A] text-xs font-medium text-[#E4E4E7]"
            >
              Edit
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg bg-[#141518] border border-[#2B2D35] text-xs font-medium text-[#A1A5B0] hover:text-white"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
