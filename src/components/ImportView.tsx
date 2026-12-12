import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, FileSpreadsheet, Upload } from 'lucide-react';
import type { ImportCommitPayload, ImportPreviewPayload } from '../types/dashboard';

interface ImportViewProps {
  onImportComplete: () => Promise<void>;
  onNavigateToLeads: () => void;
}

const CANONICAL_FIELDS = [
  { key: 'name', label: 'Company Name *' },
  { key: 'category', label: 'Category' },
  { key: 'city', label: 'City' },
  { key: 'address', label: 'Address' },
  { key: 'phone', label: 'Phone' },
  { key: 'email', label: 'Email' },
  { key: 'website', label: 'Website' },
  { key: 'rating', label: 'Rating' },
  { key: 'reviews_count', label: 'Reviews Count' },
] as const;

export const ImportView: React.FC<ImportViewProps> = ({
  onImportComplete,
  onNavigateToLeads,
}) => {
  const [filename, setFilename] = useState('');
  const [base64Content, setBase64Content] = useState('');
  const [sourceLabel, setSourceLabel] = useState('GeoLeadScraper');
  const [preview, setPreview] = useState<ImportPreviewPayload | null>(null);
  const [columnMapping, setColumnMapping] = useState<Record<string, string | undefined>>({});
  const [commitResult, setCommitResult] = useState<ImportCommitPayload | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const requestPreview = async (
    name: string,
    b64: string,
    mapping?: Record<string, string | undefined>,
  ) => {
    setLoading(true);
    setError('');
    setCommitResult(null);
    try {
      const res = await fetch('/api/import/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: name,
          base64Content: b64,
          columnMapping: mapping,
          source: sourceLabel,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to parse import file.');
      }
      const typed = data as ImportPreviewPayload;
      setPreview(typed);
      setColumnMapping(typed.columnMapping);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview failed');
      setPreview(null);
    } finally {
      setLoading(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFilename(file.name);

    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as ArrayBuffer;
      const bytes = new Uint8Array(result);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const b64 = btoa(binary);
      setBase64Content(b64);
      void requestPreview(file.name, b64);
    };
    reader.onerror = () => {
      setError('Failed to read selected file.');
    };
    reader.readAsArrayBuffer(file);
  };

  const handleMappingChange = (field: string, col: string) => {
    const next = { ...columnMapping, [field]: col || undefined };
    setColumnMapping(next);
    if (filename && base64Content) {
      void requestPreview(filename, base64Content, next);
    }
  };

  const handleCommitImport = async () => {
    if (!filename || !base64Content) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/import/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename,
          base64Content,
          columnMapping,
          source: sourceLabel,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'SQLite import commit failed.');
      }
      setCommitResult(data as ImportCommitPayload);
      setPreview(null);
      await onImportComplete();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-semibold text-[#F4F4F5]">
          Import Companies (CSV / XLSX / JSON)
        </h1>
        <p className="text-xs text-[#8E929B] mt-1">
          Загрузите выгрузку из GeoLeadScraper или табличный файл. Перед сохранением в SQLite выполняется проверка структуры, нормализация и поиск дубликатов.
        </p>
      </div>

      {/* File Upload Dropzone */}
      <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
          <div className="md:col-span-2">
            <label htmlFor="import-file-input" className="block text-xs text-[#A1A5B0] mb-1.5">
              Выберите файл (.csv, .xlsx, .json)
            </label>
            <label
              htmlFor="import-file-input"
              className="flex items-center justify-between gap-3 rounded-lg bg-[#141518] border border-dashed border-[#343742] hover:border-[#FF7A45] px-4 py-3 cursor-pointer transition-colors"
            >
              <span className="flex items-center gap-2.5 text-xs text-[#E4E4E7] min-w-0">
                <FileSpreadsheet className="w-4 h-4 text-[#FF7A45] shrink-0" />
                <span className="truncate">
                  {filename ? filename : 'Нажмите для выбора CSV, XLSX или JSON файла...'}
                </span>
              </span>
              <span className="px-3 py-1 rounded bg-[#26282E] text-[11px] font-medium text-[#F4F4F5] shrink-0">
                Browse
              </span>
              <input
                id="import-file-input"
                type="file"
                accept=".csv,.xlsx,.xls,.json"
                onChange={handleFileChange}
                className="sr-only"
              />
            </label>
          </div>

          <div>
            <label htmlFor="import-source-input" className="block text-xs text-[#A1A5B0] mb-1.5">
              Source Tag
            </label>
            <input
              id="import-source-input"
              type="text"
              value={sourceLabel}
              onChange={(e) => setSourceLabel(e.target.value)}
              className="w-full h-[46px] rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5] focus:outline-none focus:border-[#FF7A45]"
            />
          </div>
        </div>

        {error && (
          <div className="rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/30 px-3.5 py-2.5 flex items-center gap-2 text-xs text-[#EF4444]">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {commitResult && (
          <div className="rounded-xl bg-[#22C55E]/10 border border-[#22C55E]/30 p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#22C55E]">
              <CheckCircle2 className="w-4 h-4" />
              <span>Импорт подтверждён SQLite</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs tabular-nums">
              <div className="rounded-lg bg-[#141518] p-2.5">
                <div className="text-[#8E929B]">Обнаружено</div>
                <div className="text-base font-semibold text-[#F4F4F5] mt-0.5">{commitResult.detected}</div>
              </div>
              <div className="rounded-lg bg-[#141518] p-2.5">
                <div className="text-[#8E929B]">Импортировано</div>
                <div className="text-base font-semibold text-[#22C55E] mt-0.5">{commitResult.imported}</div>
              </div>
              <div className="rounded-lg bg-[#141518] p-2.5">
                <div className="text-[#8E929B]">Пропущено</div>
                <div className="text-base font-semibold text-[#F4F4F5] mt-0.5">{commitResult.skipped}</div>
              </div>
              <div className="rounded-lg bg-[#141518] p-2.5">
                <div className="text-[#8E929B]">Дубликаты</div>
                <div className="text-base font-semibold text-[#F59E0B] mt-0.5">{commitResult.duplicates}</div>
              </div>
              <div className="rounded-lg bg-[#141518] p-2.5">
                <div className="text-[#8E929B]">С ошибками</div>
                <div className="text-base font-semibold text-[#EF4444] mt-0.5">{commitResult.errors}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={onNavigateToLeads}
              className="px-4 py-2 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold"
            >
              Открыть Leads Database
            </button>
          </div>
        )}
      </div>

      {/* Preview & Column Mapping */}
      {preview && (
        <div className="space-y-4">
          <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-[#F4F4F5]">
                  Предварительный просмотр ({preview.fileType.toUpperCase()})
                </h2>
                <p className="text-xs text-[#8E929B] tabular-nums mt-0.5">
                  Обнаружено: {preview.stats.detected} · К импорту: {preview.stats.valid} · Дубликаты: {preview.stats.duplicates} · Ошибки: {preview.stats.errors}
                </p>
              </div>

              <button
                type="button"
                disabled={loading || preview.stats.valid === 0}
                onClick={handleCommitImport}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{loading ? 'Сохранение...' : `Сохранить в SQLite (${preview.stats.valid})`}</span>
              </button>
            </div>

            {/* Column Mapping */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 pt-2 border-t border-[#25272D]">
              {CANONICAL_FIELDS.map((field) => (
                <div key={field.key}>
                  <label htmlFor={`map-${field.key}`} className="block text-[11px] text-[#8E929B] mb-1">
                    {field.label}
                  </label>
                  <select
                    id={`map-${field.key}`}
                    value={columnMapping[field.key] ?? ''}
                    onChange={(e) => handleMappingChange(field.key, e.target.value)}
                    className="w-full h-8 rounded-lg bg-[#141518] border border-[#2B2D35] px-2 text-xs text-[#E4E4E7]"
                  >
                    <option value="">(Not mapped)</option>
                    {preview.detectedColumns.map((col) => (
                      <option key={col} value={col}>
                        {col}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#25272D] text-[11px] text-[#737782]">
                  <th className="py-2.5 px-4">#</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Company</th>
                  <th className="py-2.5 px-4">Category</th>
                  <th className="py-2.5 px-4">City</th>
                  <th className="py-2.5 px-4">Website</th>
                  <th className="py-2.5 px-4">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#22242A]">
                {preview.rows.slice(0, 50).map((row) => (
                  <tr key={row.rowIndex} className="hover:bg-[#202227]/60">
                    <td className="py-2.5 px-4 tabular-nums text-[#737782]">{row.rowIndex}</td>
                    <td className="py-2.5 px-4">
                      <span
                        className={`font-medium ${
                          row.status === 'valid'
                            ? 'text-[#22C55E]'
                            : row.status === 'duplicate'
                              ? 'text-[#F59E0B]'
                              : 'text-[#EF4444]'
                        }`}
                      >
                        {row.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-[#E4E4E7] font-medium">
                      {row.normalized.name || '—'}
                    </td>
                    <td className="py-2.5 px-4 text-[#A1A5B0]">{row.normalized.category}</td>
                    <td className="py-2.5 px-4 text-[#A1A5B0]">{row.normalized.city}</td>
                    <td className="py-2.5 px-4 text-[#A1A5B0]">
                      {row.normalized.website ||
                        (row.normalized.website_status === 'confirmed_absent'
                          ? 'No Website'
                          : 'Not Verified')}
                    </td>
                    <td className="py-2.5 px-4 text-[#8E929B]">
                      {row.errorReason || row.duplicateReason || 'Ready'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
