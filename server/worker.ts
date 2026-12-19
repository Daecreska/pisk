import type { DatabaseSync } from 'node:sqlite';
import {
  AiServiceError,
  getProviderAvailability,
  runRealAiAnalysis,
  type AiProvider,
} from './aiAnalyzer.ts';
import { runRealWebsiteAudit, validatePublicHttpUrl } from './auditor.ts';
import { logActivity } from './db.ts';
import { enrichBusinessContacts } from './enricher.ts';
import { getSetting, setSetting } from './queries.ts';
import { recalculateBusinessScore } from './scoring.ts';
import { getSecret } from './secrets.ts';

export type TaskType =
  | 'audit_website'
  | 'enrich_contacts'
  | 'recalculate_score'
  | 'ai_analyze'
  | 'auto_pipeline_on_new_business'
  | 'notify_hot_lead';

export interface TaskQueueRow {
  id: number;
  task_type: TaskType;
  business_id: number | null;
  payload_json: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  attempts: number;
  max_attempts: number;
  run_after: string;
  last_error: string | null;
  result_json: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
}

let workerTimer: NodeJS.Timeout | null = null;
let lastAiRunAt = 0;
let activeGeneralCount = 0;
let activeAiCount = 0;

export function isWorkerEnabled(db: DatabaseSync): boolean {
  return getSetting(db, 'automation_worker_enabled', '1') === '1';
}

export function setWorkerEnabled(db: DatabaseSync, enabled: boolean): void {
  setSetting(db, 'automation_worker_enabled', enabled ? '1' : '0');
  logActivity(
    db,
    'info',
    'worker',
    enabled ? 'Background automation worker resumed' : 'Background automation worker paused',
  );
}

export function enqueueTask(
  db: DatabaseSync,
  taskType: TaskType,
  businessId: number | null,
  payload: Record<string, unknown> = {},
  runAfter?: string,
): number {
  const now = new Date().toISOString();
  const info = db
    .prepare(`
      INSERT INTO task_queue (
        task_type, business_id, payload_json, status, attempts, max_attempts,
        run_after, created_at, updated_at
      ) VALUES (?, ?, ?, 'pending', 0, 3, ?, ?, ?)
    `)
    .run(taskType, businessId, JSON.stringify(payload), runAfter || now, now, now);
  return Number(info.lastInsertRowid);
}

export function enqueuePipelineForBusinesses(db: DatabaseSync, businessIds: number[]): number {
  if (!isWorkerEnabled(db) || businessIds.length === 0) {
    return 0;
  }
  const autoPipeline = getSetting(db, 'auto_pipeline_on_import', '1') === '1';
  if (!autoPipeline) return 0;

  let queued = 0;
  db.exec('BEGIN');
  try {
    for (const id of businessIds) {
      enqueueTask(db, 'auto_pipeline_on_new_business', id);
      queued++;
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return queued;
}

export async function sendTelegramAlert(
  db: DatabaseSync,
  message: string,
): Promise<{ sent: boolean; detail: string }> {
  const token = getSecret(db, 'TELEGRAM_BOT_TOKEN');
  const chatId = getSecret(db, 'TELEGRAM_CHAT_ID');
  if (!token || !chatId) {
    throw new Error('TELEGRAM_BOT_TOKEN или TELEGRAM_CHAT_ID не настроены.');
  }

  const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
    method: 'POST',
    signal: AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: message.slice(0, 3800),
      disable_web_page_preview: true,
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Telegram API HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
  return { sent: true, detail: 'Сообщение отправлено в Telegram.' };
}

export async function sendWebhookEvent(
  db: DatabaseSync,
  event: string,
  payload: Record<string, unknown>,
): Promise<{ sent: boolean; status: number }> {
  const webhookUrl = getSecret(db, 'OUTBOUND_WEBHOOK_URL');
  if (!webhookUrl) {
    throw new Error('OUTBOUND_WEBHOOK_URL не настроен.');
  }
  await validatePublicHttpUrl(webhookUrl);

  const res = await fetch(webhookUrl, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      event,
      timestamp: new Date().toISOString(),
      data: payload,
    }),
  });
  if (res.status >= 300 && res.status < 400) {
    throw new Error(`Webhook redirect blocked for security (HTTP ${res.status}). Use the final direct endpoint URL.`);
  }
  if (!res.ok) {
    throw new Error(`Webhook returned HTTP ${res.status}`);
  }
  return { sent: true, status: res.status };
}

async function executeTaskPayload(db: DatabaseSync, row: TaskQueueRow): Promise<Record<string, unknown>> {
  const payload = JSON.parse(row.payload_json || '{}') as Record<string, unknown>;
  const threshold = Number(getSetting(db, 'weak_website_threshold', '60')) || 60;
  const minAutoAiScore = Number(getSetting(db, 'min_auto_ai_score', '65')) || 65;

  switch (row.task_type) {
    case 'audit_website': {
      if (!row.business_id) throw new Error('business_id required for audit_website');
      const audit = await runRealWebsiteAudit(db, row.business_id, threshold);
      return { reachable: audit.reachable, auditScore: audit.auditScore };
    }

    case 'enrich_contacts': {
      if (!row.business_id) throw new Error('business_id required for enrich_contacts');
      return await enrichBusinessContacts(db, row.business_id);
    }

    case 'recalculate_score': {
      if (!row.business_id) throw new Error('business_id required for recalculate_score');
      const breakdown = recalculateBusinessScore(db, row.business_id);
      return { totalScore: breakdown.totalScore, priorityTier: breakdown.priorityTier };
    }

    case 'ai_analyze': {
      if (!row.business_id) throw new Error('business_id required for ai_analyze');
      const provider = (payload.provider as AiProvider | undefined) ?? undefined;
      const result = await runRealAiAnalysis(db, row.business_id, provider);
      return { analysisId: result.id, provider: result.provider, model: result.model };
    }

    case 'notify_hot_lead': {
      if (!row.business_id) throw new Error('business_id required for notify_hot_lead');
      const biz = db.prepare('SELECT * FROM businesses WHERE id = ?').get(row.business_id) as
        | Record<string, unknown>
        | undefined;
      if (!biz) throw new Error('Business not found');

      const results: Record<string, unknown> = {};
      if (getSecret(db, 'TELEGRAM_BOT_TOKEN') && getSecret(db, 'TELEGRAM_CHAT_ID')) {
        const msg = [
          `🔥 Hot Lead (Priority ${biz.priority_tier ?? 'A'} · Score ${biz.lead_score ?? 0}/100)`,
          `Компания: ${biz.name}`,
          `Категория: ${biz.category} | Город: ${biz.city}`,
          `Сайт: ${biz.website || 'Отсутствует'} (${biz.website_status})`,
          `Телефон: ${biz.phone || '—'} | Email: ${biz.email || '—'}`,
        ].join('\n');
        results.telegram = await sendTelegramAlert(db, msg);
      }
      if (getSecret(db, 'OUTBOUND_WEBHOOK_URL')) {
        results.webhook = await sendWebhookEvent(db, 'hot_lead_detected', {
          id: biz.id,
          name: biz.name,
          category: biz.category,
          city: biz.city,
          lead_score: biz.lead_score,
          priority_tier: biz.priority_tier,
          website: biz.website,
          website_status: biz.website_status,
          phone: biz.phone,
          email: biz.email,
        });
      }
      return results;
    }

    case 'auto_pipeline_on_new_business': {
      if (!row.business_id) throw new Error('business_id required');
      const biz = db.prepare('SELECT * FROM businesses WHERE id = ?').get(row.business_id) as
        | Record<string, unknown>
        | undefined;
      if (!biz) throw new Error('Business not found');

      await enrichBusinessContacts(db, row.business_id);
      const refreshed = db.prepare('SELECT website, audit_score FROM businesses WHERE id = ?').get(row.business_id) as {
        website: string | null;
        audit_score: number | null;
      };
      if (refreshed.website && refreshed.audit_score === null) {
        try {
          await validatePublicHttpUrl(refreshed.website);
          await runRealWebsiteAudit(db, row.business_id, threshold);
        } catch {
          // Non-fatal invalid/private/unreachable URL
        }
      }
      const score = recalculateBusinessScore(db, row.business_id);

      const autoAiEnabled = getSetting(db, 'auto_ai_on_import', '0') === '1';
      const maxAutoAiPerDay = Math.max(0, Number(getSetting(db, 'max_auto_ai_per_day', '15')) || 0);
      const avail = getProviderAvailability(db);
      const hasAi =
        avail.geminiConfigured ||
        avail.groqConfigured ||
        avail.openrouterConfigured ||
        avail.ollamaConfigured;
      if (autoAiEnabled && maxAutoAiPerDay > 0 && score.totalScore >= minAutoAiScore && hasAi) {
        const dayStart = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
        const todayCountRow = db
          .prepare(
            "SELECT COUNT(*) AS cnt FROM task_queue WHERE task_type = 'ai_analyze' AND created_at >= ?",
          )
          .get(dayStart) as { cnt: number };
        if ((todayCountRow?.cnt ?? 0) < maxAutoAiPerDay) {
          enqueueTask(db, 'ai_analyze', row.business_id, { trigger: 'auto' });
        } else {
          logActivity(
            db,
            'info',
            'worker',
            `Skipped auto AI analysis for business #${row.business_id}: daily cap (${maxAutoAiPerDay}) reached`,
          );
        }
      }
      if (
        score.priorityTier === 'A' &&
        ((getSecret(db, 'TELEGRAM_BOT_TOKEN') && getSecret(db, 'TELEGRAM_CHAT_ID')) ||
          getSecret(db, 'OUTBOUND_WEBHOOK_URL'))
      ) {
        enqueueTask(db, 'notify_hot_lead', row.business_id);
      }
      return { totalScore: score.totalScore, priorityTier: score.priorityTier };
    }
  }
}

export async function processSingleQueuedTask(db: DatabaseSync, taskId: number): Promise<TaskQueueRow> {
  const row = db.prepare('SELECT * FROM task_queue WHERE id = ?').get(taskId) as
    | TaskQueueRow
    | undefined;
  if (!row) {
    throw new Error(`Task #${taskId} not found.`);
  }
  const startedAt = new Date().toISOString();
  db.prepare(`
    UPDATE task_queue
    SET status = 'running', attempts = attempts + 1, started_at = ?, updated_at = ?
    WHERE id = ?
  `).run(startedAt, startedAt, taskId);

  try {
    const result = await executeTaskPayload(db, row);
    const finishedAt = new Date().toISOString();
    db.prepare(`
      UPDATE task_queue
      SET status = 'completed', result_json = ?, last_error = NULL, finished_at = ?, updated_at = ?
      WHERE id = ?
    `).run(JSON.stringify(result), finishedAt, finishedAt, taskId);
  } catch (err) {
    const now = new Date().toISOString();
    const message = err instanceof Error ? err.message : 'Task failed';
    const currentAttempts = row.attempts + 1;
    const isRateLimit = err instanceof AiServiceError && err.code === 'RATE_LIMIT';

    if (currentAttempts < row.max_attempts && (isRateLimit || !message.includes('not found'))) {
      const backoffSec = isRateLimit ? 45 * currentAttempts : 15 * currentAttempts;
      const retryAt = new Date(Date.now() + backoffSec * 1000).toISOString();
      db.prepare(`
        UPDATE task_queue
        SET status = 'pending', run_after = ?, last_error = ?, updated_at = ?
        WHERE id = ?
      `).run(retryAt, message, now, taskId);
    } else {
      db.prepare(`
        UPDATE task_queue
        SET status = 'failed', last_error = ?, finished_at = ?, updated_at = ?
        WHERE id = ?
      `).run(message, now, now, taskId);
      logActivity(db, 'error', 'worker', `Task ${row.task_type} (#${row.id}) failed: ${message}`);
    }
  }

  return db.prepare('SELECT * FROM task_queue WHERE id = ?').get(taskId) as unknown as TaskQueueRow;
}

async function pollWorkerTick(db: DatabaseSync): Promise<void> {
  if (!isWorkerEnabled(db)) return;
  const now = new Date().toISOString();

  // General tasks (concurrency max 2)
  if (activeGeneralCount < 2) {
    const nextGeneral = db
      .prepare(`
        SELECT id FROM task_queue
        WHERE status = 'pending' AND task_type != 'ai_analyze' AND run_after <= ?
        ORDER BY id ASC
        LIMIT 1
      `)
      .get(now) as { id: number } | undefined;

    if (nextGeneral) {
      activeGeneralCount++;
      void processSingleQueuedTask(db, nextGeneral.id).finally(() => {
        activeGeneralCount = Math.max(0, activeGeneralCount - 1);
      });
    }
  }

  // AI tasks (concurrency max 1 + RPM spacing)
  const rpmDelay = Math.max(500, Number(getSetting(db, 'ai_rpm_delay_ms', '3500')) || 3500);
  if (activeAiCount === 0 && Date.now() - lastAiRunAt >= rpmDelay) {
    const nextAi = db
      .prepare(`
        SELECT id FROM task_queue
        WHERE status = 'pending' AND task_type = 'ai_analyze' AND run_after <= ?
        ORDER BY id ASC
        LIMIT 1
      `)
      .get(now) as { id: number } | undefined;

    if (nextAi) {
      activeAiCount++;
      lastAiRunAt = Date.now();
      void processSingleQueuedTask(db, nextAi.id).finally(() => {
        activeAiCount = 0;
        lastAiRunAt = Date.now();
      });
    }
  }
}

export function startWorker(db: DatabaseSync): void {
  if (workerTimer) return;
  // Recover interrupted running tasks after restart
  const now = new Date().toISOString();
  db.prepare(`UPDATE task_queue SET status = 'pending', updated_at = ? WHERE status = 'running'`).run(now);
  workerTimer = setInterval(() => {
    void pollWorkerTick(db);
  }, 2500);
}

export function stopWorker(): void {
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
}

export function getAutomationStatus(db: DatabaseSync) {
  const counts = db
    .prepare(`
      SELECT
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
        SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END) AS running,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed
      FROM task_queue
    `)
    .get() as {
    pending: number | null;
    running: number | null;
    completed: number | null;
    failed: number | null;
  };

  const tasks = db
    .prepare(`
      SELECT t.*, b.name AS business_name
      FROM task_queue t
      LEFT JOIN businesses b ON b.id = t.business_id
      ORDER BY t.id DESC
      LIMIT 60
    `)
    .all();

  const schedules = db.prepare('SELECT * FROM scheduled_jobs ORDER BY id DESC').all();
  const logs = db.prepare('SELECT * FROM activity_logs ORDER BY id DESC LIMIT 60').all();

  return {
    workerEnabled: isWorkerEnabled(db),
    counts: {
      pending: counts.pending ?? 0,
      running: counts.running ?? 0,
      completed: counts.completed ?? 0,
      failed: counts.failed ?? 0,
    },
    tasks,
    schedules,
    logs,
  };
}
