import React, { useState } from 'react';
import { History, RotateCcw, Search } from 'lucide-react';
import type { GeoPlatform, SearchJobRecord } from '../types/dashboard';
import { JOB_STATUS_LABELS, type SearchPrefill } from './SearchCompaniesView';

interface SearchHistoryViewProps {
  jobs: SearchJobRecord[];
  onRepeatSearch: (prefill: SearchPrefill) => void;
  onNavigateToSearch: () => void;
}

export const SearchHistoryView: React.FC<SearchHistoryViewProps> = ({
  jobs,
  onRepeatSearch,
  onNavigateToSearch,
}) => {
  const [selectedJobId, setSelectedJobId] = useState<number | null>(null);
  const selectedJob = jobs.find((j) => j.id === selectedJobId) ?? null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#F4F4F5]">Search History</h1>
          <p className="text-xs text-[#8E929B] mt-1">
            Реальная история запусков GeoLeadScraper из SQLite. Повтор заполняет форму без автозапуска.
          </p>
        </div>

        <button
          type="button"
          onClick={onNavigateToSearch}
          className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold"
        >
          <Search className="w-3.5 h-3.5" />
          <span>New Search</span>
        </button>
      </div>

      {jobs.length === 0 ? (
        <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-8 text-center">
          <History className="w-6 h-6 text-[#8E929B] mx-auto mb-3" />
          <p className="text-sm font-medium text-[#E4E4E7] mb-1">История поисков пуста</p>
          <p className="text-xs text-[#8E929B] mb-4">
            Запустите первый сбор компаний в разделе Search Companies, чтобы видеть статусы и результаты.
          </p>
          <button
            type="button"
            onClick={onNavigateToSearch}
            className="px-4 py-2 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold"
          >
            Открыть Search Companies
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#25272D] text-[11px] text-[#737782]">
                  <th className="py-3 px-4">City / Category</th>
                  <th className="py-3 px-4">Source</th>
                  <th className="py-3 px-4">Started</th>
                  <th className="py-3 px-4">Found</th>
                  <th className="py-3 px-4">Imported</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#22242A]">
                {jobs.map((job) => (
                  <tr
                    key={job.id}
                    onClick={() => setSelectedJobId(job.id)}
                    className={`cursor-pointer hover:bg-[#202227]/60 ${
                      selectedJobId === job.id ? 'bg-[#22242B]' : ''
                    }`}
                  >
                    <td className="py-3 px-4">
                      <div className="font-medium text-[#E4E4E7]">{job.category}</div>
                      <div className="text-[11px] text-[#8E929B]">{job.city}</div>
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-[#A1A5B0]">{job.platform}</td>
                    <td className="py-3 px-4 tabular-nums text-[#8E929B]">
                      {job.started_at.slice(0, 16).replace('T', ' ')}
                    </td>
                    <td className="py-3 px-4 tabular-nums text-[#E4E4E7]">{job.found_count}</td>
                    <td className="py-3 px-4 tabular-nums text-[#22C55E] font-medium">
                      {job.imported_count}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`font-medium ${
                          job.status === 'completed'
                            ? 'text-[#22C55E]'
                            : job.status === 'partially_completed'
                              ? 'text-[#F59E0B]'
                              : job.status === 'failed' || job.status === 'cancelled_waiting'
                                ? 'text-[#EF4444]'
                                : 'text-[#FF7A45]'
                        }`}
                      >
                        {JOB_STATUS_LABELS[job.status]}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() =>
                          onRepeatSearch({
                            engine: 'geoleadscraper',
                            city: job.city,
                            categories: [job.category],
                            platform: job.platform as GeoPlatform,
                            limit: job.requested_limit || 50,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#23252B] hover:bg-[#2E313A] text-[#E4E4E7]"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Repeat</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {selectedJob && (
            <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <div className="font-semibold text-[#F4F4F5]">
                  Job #{selectedJob.id} — {selectedJob.query}
                </div>
                <div className="text-[#8E929B] font-mono">
                  {selectedJob.external_job_id || 'Local pre-flight'}
                </div>
              </div>
              <div className="text-[#A1A5B0] tabular-nums">
                Found: {selectedJob.found_count} · Processed: {selectedJob.processed_count} · Imported:{' '}
                {selectedJob.imported_count} · Duplicates: {selectedJob.duplicate_count} · Errors:{' '}
                {selectedJob.error_count}
              </div>
              {selectedJob.post_process_summary && (
                <div className="text-[#22C55E]">{selectedJob.post_process_summary}</div>
              )}
              {selectedJob.error_message && (
                <div className="text-[#EF4444]">{selectedJob.error_message}</div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
