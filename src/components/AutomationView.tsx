import React, { useState } from 'react';
import {
  CalendarClock,
  Cpu,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type {
  AutomationStatusPayload,
  GeoPlatform,
  SearchEngine,
} from '../types/dashboard';

interface AutomationViewProps {
  status: AutomationStatusPayload | null;
  onRefresh: () => Promise<void>;
  onToggleWorker: (enabled: boolean) => Promise<void>;
  onRetryFailed: () => Promise<void>;
  onEnqueueBatch: (taskType: 'audit_website' | 'enrich_contacts' | 'recalculate_score' | 'ai_analyze') => Promise<void>;
  onCreateSchedule: (payload: {
    name: string;
    engine: SearchEngine;
    city: string;
    categories: string[];
    platform: GeoPlatform;
    limit_count: number;
    interval_minutes: number;
  }) => Promise<void>;
  onToggleSchedule: (id: number, enabled: boolean) => Promise<void>;
  onRunScheduleNow: (id: number) => Promise<void>;
  onDeleteSchedule: (id: number) => Promise<void>;
}

export const AutomationView: React.FC<AutomationViewProps> = ({
  status,
  onRefresh,
  onToggleWorker,
  onRetryFailed,
  onEnqueueBatch,
  onCreateSchedule,
  onToggleSchedule,
  onRunScheduleNow,
  onDeleteSchedule,
}) => {
  const [name, setName] = useState('');
  const [engine, setEngine] = useState<SearchEngine>('overpass_osm');
  const [city, setCity] = useState('');
  const [categoryText, setCategoryText] = useState('Барбершопы');
  const [platform, setPlatform] = useState<GeoPlatform>('google_maps');
  const [limitCount, setLimitCount] = useState(40);
  const [intervalMinutes, setIntervalMinutes] = useState(1440);
  const [creating, setCreating] = useState(false);

  const handleAddSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    const cats = categoryText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!name.trim() || !city.trim() || cats.length === 0) return;
    setCreating(true);
    try {
      await onCreateSchedule({
        name: name.trim(),
        engine,
        city: city.trim(),
        categories: cats,
        platform,
        limit_count: limitCount,
        interval_minutes: intervalMinutes,
      });
      setName('');
    } finally {
      setCreating(false);
    }
  };

  const workerEnabled = status?.workerEnabled ?? true;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#F4F4F5]">Automation &amp; Queue</h1>
          <p className="text-xs text-[#8E929B] mt-1">
            Фоновая очередь задач (аудит, обогащение, скоринг, AI, алерты) и расписание автосбора.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void onToggleWorker(!workerEnabled)}
            className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-xs font-semibold ${
              workerEnabled
                ? 'bg-[#22C55E]/15 border border-[#22C55E]/40 text-[#22C55E]'
                : 'bg-[#F59E0B]/15 border border-[#F59E0B]/40 text-[#F59E0B]'
            }`}
          >
            {workerEnabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{workerEnabled ? 'Worker Active (Pause)' : 'Worker Paused (Resume)'}</span>
          </button>

          <button
            type="button"
            onClick={() => void onRefresh()}
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-[#1A1B1F] border border-[#272930] hover:border-[#363842] text-xs font-medium text-[#E4E4E7]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Queue Counters */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
        <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-4">
          <div className="text-[11px] text-[#737782]">Pending</div>
          <div className="font-display text-xl font-semibold text-[#F4F4F5] mt-1">
            {status?.counts.pending ?? 0}
          </div>
        </div>
        <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-4">
          <div className="text-[11px] text-[#737782]">Running</div>
          <div className="font-display text-xl font-semibold text-[#FF7A45] mt-1">
            {status?.counts.running ?? 0}
          </div>
        </div>
        <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-4">
          <div className="text-[11px] text-[#737782]">Completed</div>
          <div className="font-display text-xl font-semibold text-[#22C55E] mt-1">
            {status?.counts.completed ?? 0}
          </div>
        </div>
        <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-4">
          <div className="text-[11px] text-[#737782]">Failed</div>
          <div className="font-display text-xl font-semibold text-[#EF4444] mt-1">
            {status?.counts.failed ?? 0}
          </div>
        </div>
      </div>

      {/* Quick Batch Enqueue */}
      <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs font-medium text-[#E4E4E7] flex items-center gap-2">
          <Cpu className="w-4 h-4 text-[#FF7A45]" />
          <span>Поставить пакетные задачи в очередь:</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void onEnqueueBatch('audit_website')}
            className="h-8 px-3 rounded-lg bg-[#23252B] hover:bg-[#2F323B] text-xs font-medium text-[#E4E4E7]"
          >
            Audit Pending Websites
          </button>
          <button
            type="button"
            onClick={() => void onEnqueueBatch('enrich_contacts')}
            className="h-8 px-3 rounded-lg bg-[#23252B] hover:bg-[#2F323B] text-xs font-medium text-[#E4E4E7]"
          >
            Enrich Contacts
          </button>
          <button
            type="button"
            onClick={() => void onEnqueueBatch('recalculate_score')}
            className="h-8 px-3 rounded-lg bg-[#23252B] hover:bg-[#2F323B] text-xs font-medium text-[#E4E4E7]"
          >
            Recalculate Scores
          </button>
          <button
            type="button"
            onClick={() => void onEnqueueBatch('ai_analyze')}
            className="h-8 px-3 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-xs font-semibold text-[#141518]"
          >
            AI Analyze Top Leads
          </button>
          {(status?.counts.failed ?? 0) > 0 && (
            <button
              type="button"
              onClick={() => void onRetryFailed()}
              className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-[#EF4444]/15 border border-[#EF4444]/35 text-xs font-medium text-[#EF4444]"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Retry Failed</span>
            </button>
          )}
        </div>
      </section>

      {/* Scheduled Auto-Collection */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <form
          onSubmit={handleAddSchedule}
          className="xl:col-span-5 rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-3"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F4F4F5]">
            <CalendarClock className="w-4 h-4 text-[#FF7A45]" />
            <span>Новое расписание автосбора</span>
          </div>

          <div>
            <label htmlFor="sched-name" className="block text-[11px] text-[#8E929B] mb-1">
              Название задания *
            </label>
            <input
              id="sched-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Например: Ежедневный мониторинг Гомеля"
              className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="sched-engine" className="block text-[11px] text-[#8E929B] mb-1">
                Engine
              </label>
              <select
                id="sched-engine"
                value={engine}
                onChange={(e) => setEngine(e.target.value as SearchEngine)}
                className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-2.5 text-xs text-[#F4F4F5]"
              >
                <option value="overpass_osm">OpenStreetMap Overpass</option>
                <option value="serper_maps">Serper.dev Google Maps</option>
                <option value="foursquare">Foursquare Places</option>
                <option value="geoleadscraper">GeoLeadScraper (Extension)</option>
              </select>
            </div>
            <div>
              <label htmlFor="sched-city" className="block text-[11px] text-[#8E929B] mb-1">
                Город / Регион *
              </label>
              <input
                id="sched-city"
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Gomel, Belarus"
                className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5]"
              />
            </div>
          </div>

          <div>
            <label htmlFor="sched-cats" className="block text-[11px] text-[#8E929B] mb-1">
              Категории (через запятую) *
            </label>
            <input
              id="sched-cats"
              type="text"
              value={categoryText}
              onChange={(e) => setCategoryText(e.target.value)}
              placeholder="Барбершопы, Стоматологии"
              className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-3 text-xs text-[#F4F4F5]"
            />
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label htmlFor="sched-platform" className="block text-[11px] text-[#8E929B] mb-1">
                Platform
              </label>
              <select
                id="sched-platform"
                value={platform}
                onChange={(e) => setPlatform(e.target.value as GeoPlatform)}
                className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-2 text-xs text-[#F4F4F5]"
              >
                <option value="google_maps">google_maps</option>
                <option value="yandex_maps">yandex_maps</option>
                <option value="gis">gis</option>
              </select>
            </div>
            <div>
              <label htmlFor="sched-limit" className="block text-[11px] text-[#8E929B] mb-1">
                Limit
              </label>
              <input
                id="sched-limit"
                type="number"
                min={5}
                max={200}
                value={limitCount}
                onChange={(e) => setLimitCount(Number(e.target.value) || 40)}
                className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-2.5 text-xs text-[#F4F4F5] tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="sched-interval" className="block text-[11px] text-[#8E929B] mb-1">
                Interval (min)
              </label>
              <input
                id="sched-interval"
                type="number"
                min={5}
                max={43200}
                value={intervalMinutes}
                onChange={(e) => setIntervalMinutes(Number(e.target.value) || 1440)}
                className="w-full h-9 rounded-lg bg-[#141518] border border-[#2B2D35] px-2.5 text-xs text-[#F4F4F5] tabular-nums"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={creating || !name.trim() || !city.trim()}
            className="w-full inline-flex items-center justify-center gap-1.5 h-9 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{creating ? 'Creating...' : 'Create Schedule'}</span>
          </button>
        </form>

        <div className="xl:col-span-7 rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-3">
          <h2 className="text-sm font-semibold text-[#F4F4F5]">Активные расписания</h2>
          {!status || status.schedules.length === 0 ? (
            <p className="text-xs text-[#8E929B] py-4">
              Расписаний пока нет. Создайте регулярный сбор лидов слева.
            </p>
          ) : (
            <div className="space-y-2.5">
              {status.schedules.map((sch) => (
                <div
                  key={sch.id}
                  className="rounded-lg bg-[#141518] border border-[#262830] p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <div className="font-semibold text-[#F4F4F5]">
                      {sch.name}{' '}
                      <span className="text-[11px] font-mono text-[#FF7A45]">[{sch.engine}]</span>
                    </div>
                    <div className="text-[11px] text-[#8E929B] mt-0.5">
                      {sch.city} · {JSON.parse(sch.categories_json || '[]').join(', ')} · каждые{' '}
                      {sch.interval_minutes} мин
                    </div>
                    <div className="text-[10px] text-[#737782] mt-0.5">
                      Следующий запуск: {sch.next_run_at.slice(0, 16).replace('T', ' ')}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void onToggleSchedule(sch.id, sch.enabled !== 1)}
                      className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                        sch.enabled === 1
                          ? 'bg-[#22C55E]/15 text-[#22C55E]'
                          : 'bg-[#23252B] text-[#8E929B]'
                      }`}
                    >
                      {sch.enabled === 1 ? 'Enabled' : 'Paused'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onRunScheduleNow(sch.id)}
                      className="px-2.5 py-1 rounded bg-[#23252B] hover:bg-[#31343C] text-[11px] text-[#F4F4F5]"
                    >
                      Run Now
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeleteSchedule(sch.id)}
                      aria-label={`Delete schedule ${sch.name}`}
                      className="p-1 text-[#8E929B] hover:text-[#EF4444]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Task Queue + Activity Logs */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-7 rounded-xl bg-[#1A1B1F] border border-[#25272D] overflow-x-auto">
          <div className="p-4 border-b border-[#25272D] text-sm font-semibold text-[#F4F4F5]">
            Очередь фоновых задач (task_queue)
          </div>
          {!status || status.tasks.length === 0 ? (
            <div className="p-5 text-xs text-[#8E929B]">Очередь задач пуста.</div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#25272D] text-[11px] text-[#737782]">
                  <th className="py-2.5 px-4">Task</th>
                  <th className="py-2.5 px-4">Company</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Info</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#22242A]">
                {status.tasks.slice(0, 25).map((t) => (
                  <tr key={t.id} className="hover:bg-[#202227]/60">
                    <td className="py-2.5 px-4 font-mono text-[11px] text-[#E4E4E7]">{t.task_type}</td>
                    <td className="py-2.5 px-4 text-[#A1A5B0]">
                      {t.business_name || (t.business_id ? `#${t.business_id}` : 'System')}
                    </td>
                    <td className="py-2.5 px-4">
                      <span
                        className={
                          t.status === 'completed'
                            ? 'text-[#22C55E]'
                            : t.status === 'failed'
                              ? 'text-[#EF4444]'
                              : t.status === 'running'
                                ? 'text-[#FF7A45]'
                                : 'text-[#A1A5B0]'
                        }
                      >
                        {t.status} ({t.attempts}/{t.max_attempts})
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-[11px] text-[#8E929B] max-w-[240px] truncate">
                      {t.last_error || t.result_json || t.created_at.slice(11, 19)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="xl:col-span-5 rounded-xl bg-[#1A1B1F] border border-[#25272D] p-4 space-y-2.5">
          <h2 className="text-sm font-semibold text-[#F4F4F5]">Журнал событий (activity_logs)</h2>
          {!status || status.logs.length === 0 ? (
            <p className="text-xs text-[#8E929B]">Событий пока нет.</p>
          ) : (
            <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1 text-xs">
              {status.logs.slice(0, 30).map((log) => (
                <div
                  key={log.id}
                  className="rounded-lg bg-[#141518] border border-[#23252B] px-3 py-2 space-y-0.5"
                >
                  <div className="flex items-center justify-between text-[10px]">
                    <span
                      className={`font-mono uppercase ${
                        log.level === 'error'
                          ? 'text-[#EF4444]'
                          : log.level === 'success'
                            ? 'text-[#22C55E]'
                            : 'text-[#FF7A45]'
                      }`}
                    >
                      [{log.module}]
                    </span>
                    <span className="text-[#737782] tabular-nums">
                      {log.created_at.slice(11, 19)}
                    </span>
                  </div>
                  <div className="text-[#D4D6DC]">{log.message}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
