import type { ChildProcess } from 'node:child_process';
import type {
  AdapterAvailability,
  AdapterProgress,
  AdapterSearchContext,
  LeadRecord,
  SourceAdapter,
  SourceId,
} from '../types.ts';

// Track active worker child processes so hung/cancelled jobs and server shutdown clean them up reliably
const activeChildProcesses = new Map<number, Set<ChildProcess>>();

export function registerChildProcess(jobId: number, child: ChildProcess): void {
  let set = activeChildProcesses.get(jobId);
  if (!set) {
    set = new Set();
    activeChildProcesses.set(jobId, set);
  }
  set.add(child);
  child.once('exit', () => {
    set?.delete(child);
    if (set && set.size === 0) {
      activeChildProcesses.delete(jobId);
    }
  });
}

export function terminateJobProcesses(jobId: number): void {
  const set = activeChildProcesses.get(jobId);
  if (!set) return;
  for (const child of set) {
    try {
      child.kill('SIGTERM');
      setTimeout(() => {
        if (!child.killed) {
          child.kill('SIGKILL');
        }
      }, 2500).unref();
    } catch {
      // ignore already exited
    }
  }
  activeChildProcesses.delete(jobId);
}

export function terminateAllWorkerProcesses(): void {
  for (const jobId of Array.from(activeChildProcesses.keys())) {
    terminateJobProcesses(jobId);
  }
}

export abstract class BaseSourceAdapter implements SourceAdapter {
  abstract readonly sourceId: SourceId;
  abstract readonly displayName: string;
  abstract readonly license: string;
  abstract readonly supportsProgress: boolean;
  abstract readonly supportsCancel: boolean;

  protected progressByJob = new Map<number, AdapterProgress>();
  protected resultsByJob = new Map<number, LeadRecord[]>();
  protected errorsByJob = new Map<number, string[]>();
  protected controllersByJob = new Map<number, AbortController>();

  async initialize(): Promise<void> {
    // Subclasses can override if warm-up is required
  }

  abstract checkAvailability(): Promise<AdapterAvailability>;

  protected abstract executeSearch(
    ctx: AdapterSearchContext,
    combinedSignal: AbortSignal,
  ): Promise<LeadRecord[]>;

  async startSearch(ctx: AdapterSearchContext): Promise<LeadRecord[]> {
    const localController = new AbortController();
    this.controllersByJob.set(ctx.jobId, localController);
    this.resultsByJob.set(ctx.jobId, []);
    this.errorsByJob.set(ctx.jobId, []);
    this.progressByJob.set(ctx.jobId, {
      phase: 'connecting',
      current: null,
      total: null,
      indeterminate: true,
    });

    const onExternalAbort = () => localController.abort();
    ctx.signal.addEventListener('abort', onExternalAbort, { once: true });

    const wrappedCtx: AdapterSearchContext = {
      ...ctx,
      signal: localController.signal,
      onProgress: (p) => {
        this.progressByJob.set(ctx.jobId, p);
        ctx.onProgress(p);
      },
      onLog: (msg) => {
        ctx.onLog(msg);
      },
    };

    try {
      const results = await this.executeSearch(wrappedCtx, localController.signal);
      this.resultsByJob.set(ctx.jobId, results);
      return results;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const errs = this.errorsByJob.get(ctx.jobId) ?? [];
      errs.push(msg);
      this.errorsByJob.set(ctx.jobId, errs);
      throw err;
    } finally {
      ctx.signal.removeEventListener('abort', onExternalAbort);
      this.controllersByJob.delete(ctx.jobId);
      terminateJobProcesses(ctx.jobId);
    }
  }

  getProgress(jobId: number): AdapterProgress | null {
    return this.progressByJob.get(jobId) ?? null;
  }

  getResults(jobId: number): LeadRecord[] {
    return this.resultsByJob.get(jobId) ?? [];
  }

  async cancelSearch(jobId: number): Promise<boolean> {
    const ctrl = this.controllersByJob.get(jobId);
    terminateJobProcesses(jobId);
    if (ctrl) {
      ctrl.abort();
      return true;
    }
    return false;
  }

  getErrors(jobId: number): string[] {
    return this.errorsByJob.get(jobId) ?? [];
  }
}

export function buildUnifiedQuery(category: string, city: string, country?: string): string {
  const parts = [category.trim(), city.trim(), country?.trim()].filter(Boolean);
  return parts.join(', ');
}
