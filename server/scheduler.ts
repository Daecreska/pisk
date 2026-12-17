import type { DatabaseSync } from 'node:sqlite';
import { logActivity } from './db.ts';
import { startSearchBatch, type GeoPlatform } from './geoleadscraper.ts';
import { runHeadlessCollectorJob, type SearchEngine } from './leadCollectors.ts';
import { enqueuePipelineForBusinesses } from './worker.ts';

export interface ScheduledJobRow {
  id: number;
  name: string;
  engine: SearchEngine;
  city: string;
  categories_json: string;
  platform: GeoPlatform;
  limit_count: number;
  interval_minutes: number;
  options_json: string;
  enabled: number;
  last_run_at: string | null;
  next_run_at: string;
  created_at: string;
  updated_at: string;
}

let schedulerTimer: NodeJS.Timeout | null = null;
const runningScheduleIds = new Set<number>();

export async function runScheduledJobNow(
  db: DatabaseSync,
  scheduleId: number,
): Promise<{ ok: boolean; detail: string }> {
  const row = db.prepare('SELECT * FROM scheduled_jobs WHERE id = ?').get(scheduleId) as
    | ScheduledJobRow
    | undefined;
  if (!row) {
    throw new Error('Scheduled job not found.');
  }
  if (runningScheduleIds.has(scheduleId)) {
    return { ok: false, detail: 'Schedule is already running.' };
  }

  runningScheduleIds.add(scheduleId);
  try {
    const categories = JSON.parse(row.categories_json || '[]') as string[];
    const options = JSON.parse(row.options_json || '{}') as Record<string, boolean>;
    const now = new Date();
    const nextRun = new Date(now.getTime() + Math.max(5, row.interval_minutes) * 60_000).toISOString();

    db.prepare('UPDATE scheduled_jobs SET last_run_at = ?, next_run_at = ?, updated_at = ? WHERE id = ?').run(
      now.toISOString(),
      nextRun,
      now.toISOString(),
      scheduleId,
    );

    if (row.engine === 'geoleadscraper') {
      const batch = startSearchBatch(db, {
        city: row.city,
        categories,
        platform: row.platform,
        limit: row.limit_count,
        options: {
          enrichMissingContacts: Boolean(options.enrichMissingContacts ?? true),
          runWebsiteAudit: Boolean(options.runWebsiteAudit ?? true),
          runAiAnalysis: Boolean(options.runAiAnalysis),
          updateLeadScores: Boolean(options.updateLeadScores ?? true),
        },
      });
      logActivity(db, 'info', 'scheduler', `Executed GeoLeadScraper schedule "${row.name}"`, {
        batchId: batch.batchId,
      });
      return { ok: true, detail: `Started GeoLeadScraper batch ${batch.batchId}` };
    }

    const headless = await runHeadlessCollectorJob(db, {
      engine: row.engine,
      city: row.city,
      categories,
      limit: row.limit_count,
    });
    const importedIds = headless.results.flatMap((r) => r.commit.importedBusinessIds);
    enqueuePipelineForBusinesses(db, importedIds);

    logActivity(
      db,
      'success',
      'scheduler',
      `Schedule "${row.name}" (${row.engine}) imported ${importedIds.length} new leads`,
      { batchId: headless.batchId },
    );
    return {
      ok: true,
      detail: `Collected via ${row.engine}: +${importedIds.length} new businesses queued`,
    };
  } finally {
    runningScheduleIds.delete(scheduleId);
  }
}

async function pollSchedulerTick(db: DatabaseSync): Promise<void> {
  const now = new Date().toISOString();
  const due = db
    .prepare('SELECT id FROM scheduled_jobs WHERE enabled = 1 AND next_run_at <= ? ORDER BY id ASC')
    .all(now) as Array<{ id: number }>;

  for (const job of due) {
    try {
      await runScheduledJobNow(db, job.id);
    } catch (err) {
      logActivity(
        db,
        'error',
        'scheduler',
        `Scheduled job #${job.id} error: ${err instanceof Error ? err.message : 'failed'}`,
      );
    }
  }
}

export function startScheduler(db: DatabaseSync): void {
  if (schedulerTimer) return;
  schedulerTimer = setInterval(() => {
    void pollSchedulerTick(db);
  }, 60_000);
}

export function stopScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}
