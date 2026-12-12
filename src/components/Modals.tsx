import React, { useEffect, useState } from 'react';
import { Globe, Sparkles, X } from 'lucide-react';
import type { BusinessRecord, WebsiteStatus } from '../types/dashboard';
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
  onAddToCrm: (businessId: number) => Promise<void>;
  busyAction?: string | null;
}

export const BusinessDetailModal: React.FC<BusinessDetailModalProps> = ({
  business,
  onClose,
  onEdit,
  onAudit,
  onAnalyze,
  onAddToCrm,
  busyAction,
}) => {
  const [sources, setSources] = useState<
    Array<{
      id: number;
      source: string;
      source_url: string | null;
      seller_type: string | null;
      listing_type: string | null;
      verification_status: string;
      last_seen_at: string;
    }>
  >([]);

  useEffect(() => {
    if (!business) {
      setSources([]);
      return;
    }
    let active = true;
    fetch(`/api/businesses/${business.id}/sources`)
      .then((r) => (r.ok ? r.json() : { sources: [] }))
      .then((d) => {
        if (active) setSources(d.sources ?? []);
      })
      .catch(() => {
        if (active) setSources([]);
      });
    return () => {
      active = false;
    };
  }, [business]);

  if (!business) return null;

  let provenance: Record<string, string> = {};
  if (business.field_provenance_json) {
    try {
      provenance = JSON.parse(business.field_provenance_json) as Record<string, string>;
    } catch {
      provenance = {};
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="biz-detail-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs"
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl bg-[#1A1B1F] border border-[#2C2E36] shadow-2xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="text-[11px] font-medium text-[#FF7A45]">
              {business.category} · {business.city}
              {business.country ? `, ${business.country}` : ''}
            </span>
            <h2 id="biz-detail-title" className="font-display text-lg font-semibold text-[#F4F4F5]">
              {business.name}
            </h2>
            {(business.seller_type || business.verification_status) && (
              <div className="text-[11px] text-[#8E929B] mt-0.5">
                {business.seller_type || 'Business'} · Verification: {business.verification_status || 'not_verified'}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="p-1.5 rounded-lg text-[#8E929B] hover:text-white hover:bg-[#26282E]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="rounded-lg bg-[#151619] border border-[#24262C] p-3">
            <div className="text-[#737782]">Address</div>
            <div className="text-[#E4E4E7] mt-0.5">{business.address}</div>
          </div>
          <div className="rounded-lg bg-[#151619] border border-[#24262C] p-3">
            <div className="text-[#737782]">Phone / Email</div>
            <div className="text-[#E4E4E7] mt-0.5">
              {business.phone || 'Unknown / Not Verified'}
            </div>
            <div className="text-[#A1A5B0] truncate">
              {business.email || 'Email: Unknown / Not Verified'}
            </div>
          </div>
          <div className="rounded-lg bg-[#151619] border border-[#24262C] p-3">
            <div className="text-[#737782]">Website</div>
            <div className="text-[#E4E4E7] truncate mt-0.5">
              {business.website || 'Not Verified / Absent'}
            </div>
            <div className={`text-[11px] font-medium mt-0.5 ${websiteStatusTone(business.website_status)}`}>
              {formatWebsiteStatusLabel(business.website_status)}
            </div>
          </div>
          <div className="rounded-lg bg-[#151619] border border-[#24262C] p-3">
            <div className="text-[#737782]">Provenance & Scores</div>
            <div className="text-[#E4E4E7] mt-0.5 tabular-nums">
              Audit: {business.audit_score !== null ? `${business.audit_score}/100` : 'Not audited'} · Lead:{' '}
              {business.lead_score !== null ? `${business.lead_score}/100` : 'Not analyzed'}
            </div>
            <div className="text-[11px] text-[#8E929B] mt-0.5">
              Primary source: {business.source} ({business.source_date.slice(0, 10)})
            </div>
          </div>

          {sources.length > 0 && (
            <div className="sm:col-span-2 rounded-lg bg-[#151619] border border-[#24262C] p-3 space-y-2">
              <div className="text-[#737782]">Confirmed Sources ({sources.length})</div>
              <div className="flex flex-wrap gap-2">
                {sources.map((src) => (
                  <div
                    key={src.id}
                    className="rounded-lg bg-[#1A1B1F] border border-[#282A33] px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="font-mono text-[#FF7A45]">{src.source}</span>
                    {src.listing_type && (
                      <span className="text-[#8E929B]"> · {src.listing_type}</span>
                    )}
                    {src.source_url && (
                      <a
                        href={src.source_url}
                        target="_blank"
                        rel="noreferrer"
                        className="ml-2 text-[#60A5FA] hover:underline"
                      >
                        Open
                      </a>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {Object.keys(provenance).length > 0 && (
            <div className="sm:col-span-2 rounded-lg bg-[#151619] border border-[#24262C] p-3 space-y-1.5">
              <div className="text-[#737782]">Field Provenance</div>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(provenance).map(([field, src]) => (
                  <span
                    key={field}
                    className="px-2 py-0.5 rounded bg-[#1F2128] border border-[#2C2F3A] text-[10px] text-[#A1A5B0] font-mono"
                  >
                    {field} ← {src}
                  </span>
                ))}
              </div>
            </div>
          )}

          {(business.description ||
            business.opening_hours ||
            business.socials ||
            (business.latitude != null && business.longitude != null) ||
            business.maps_url) && (
            <div className="sm:col-span-2 rounded-lg bg-[#151619] border border-[#24262C] p-3 space-y-1">
              <div className="text-[#737782]">Scraped Metadata</div>
              {business.description && (
                <div className="text-[#A1A5B0]">{business.description}</div>
              )}
              {business.opening_hours && (
                <div className="text-[#A1A5B0]">Hours: {business.opening_hours}</div>
              )}
              {business.socials && (
                <div className="text-[#A1A5B0] break-all">Socials: {business.socials}</div>
              )}
              {business.latitude != null && business.longitude != null && (
                <div className="text-[#A1A5B0] tabular-nums">
                  Coordinates: {business.latitude}, {business.longitude}
                </div>
              )}
              {business.maps_url && (
                <div className="text-[#8E929B] truncate">Source URL: {business.maps_url}</div>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#25272D]">
          <div className="flex flex-wrap items-center gap-2">
            {business.website && (
              <button
                type="button"
                disabled={busyAction === `audit-${business.id}`}
                onClick={() => onAudit(business.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#26282E] hover:bg-[#31343C] text-xs font-medium text-[#F4F4F5]"
              >
                <Globe className="w-3.5 h-3.5" />
                <span>{busyAction === `audit-${business.id}` ? 'Auditing...' : 'Audit Website'}</span>
              </button>
            )}
            <button
              type="button"
              disabled={busyAction === `analyze-${business.id}`}
              onClick={() => onAnalyze(business.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-xs font-semibold text-[#141518]"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{busyAction === `analyze-${business.id}` ? 'Analyzing...' : 'Run AI Analysis'}</span>
            </button>
            {!business.crm_id && (
              <button
                type="button"
                onClick={() => onAddToCrm(business.id)}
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
                onEdit(business);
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
