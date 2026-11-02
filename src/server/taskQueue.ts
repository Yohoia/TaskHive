// Durable local dispatch queue. This is a local extension: the original machine's retry.ts
// supplies the 2/4/8s backoff convention, but its remote queue/server implementation is absent.
import { getStore } from './store';
import { RunError, runsStopping, subscribeExecutor } from './runs';
export interface QueueJob { id: string; buildId: string; teamId: string; kind: 'prepare' | 'step' | 'retry'; status: 'waiting' | 'claimed' | 'done' | 'cancelled' | 'failed'; createdAt: number; availableAt: number; expectedRuns: number; restPhase: string; payload: Record<string, any>; reason?: string }
export interface QueueSettings { maxConcurrentTasks: number; maxRetries: number; paused: boolean }
type Options = { admit: (job: QueueJob) => void; execute: (job: QueueJob) => Promise<void>; changed: (job: QueueJob) => void; failed: (job: QueueJob, error: string) => void; canRun: () => boolean; now?: () => number; timers?: boolean };
interface Service extends Options { dataDir: string; stopped: boolean; pumping: Promise<void> | null; timer?: ReturnType<typeof setInterval>; unsubscribe: () => void }
declare global { var __taskhiveTaskQueue: Service | undefined }
const store = () => getStore();
export const queueSettings = (): QueueSettings => {
  const row = store().get<QueueSettings>('local-runtime', 'queue-settings');
  return { maxConcurrentTasks: row?.maxConcurrentTasks ?? 4, maxRetries: row?.maxRetries ?? 0, paused: row?.paused ?? false };
};
export function saveQueueSettings(body: Record<string, unknown>): QueueSettings {
  if (Object.keys(body).some(key => !['maxConcurrentTasks', 'maxRetries', 'paused'].includes(key))
    || ('maxConcurrentTasks' in body && (!Number.isInteger(body.maxConcurrentTasks) || Number(body.maxConcurrentTasks) < 1 || Number(body.maxConcurrentTasks) > 100))
    || ('maxRetries' in body && (!Number.isInteger(body.maxRetries) || Number(body.maxRetries) < 0 || Number(body.maxRetries) > 3))
    || ('paused' in body && typeof body.paused !== 'boolean')) throw new RunError(400, 'invalid_queue_settings');
  const value = { ...queueSettings(), ...body } as QueueSettings;
  store().put('local-runtime', { ...value, id: 'queue-settings' });
  for (const job of pendingJobs()) globalThis.__taskhiveTaskQueue?.changed(job);
  kickQueue(); return value;
}
export const pendingJobs = () => store().list<QueueJob>('task-queue').filter(job => ['waiting', 'claimed'].includes(job.status)).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
export const queuedForBuild = (buildId: string) => pendingJobs().find(job => job.buildId === buildId);
export function queueView(buildId: string) {
  const jobs = pendingJobs(); const job = jobs.find(row => row.buildId === buildId);
  return job ? { id: job.id, kind: job.kind, status: job.status, position: jobs.filter(row => row.teamId === job.teamId && row.status === 'waiting').findIndex(row => row.id === job.id) + 1,
    availableAt: job.availableAt, reason: queueSettings().paused ? 'queue_paused' : job.reason ?? null, attempt: job.payload.attempt ?? 0 } : null;
}
export function enqueueJob(input: Omit<QueueJob, 'id' | 'status' | 'createdAt'>): QueueJob {
  if (queuedForBuild(input.buildId)) throw new RunError(409, 'run_active');
  if (pendingJobs().length >= 1000) throw new RunError(409, 'queue_limit');
  const createdAt = Math.max(Date.now(), ...store().list<QueueJob>('task-queue').map(job => job.createdAt + 1));
  const job: QueueJob = { ...input, id: `queue-${crypto.randomUUID()}`, status: 'waiting', createdAt };
  store().put('task-queue', job); return job;
}
function change(job: QueueJob, patch: Partial<QueueJob>, service = globalThis.__taskhiveTaskQueue): QueueJob {
  const next = store().put('task-queue', { ...job, ...patch }); service?.changed(next); return next;
}
export function cancelQueued(buildId: string): QueueJob | undefined {
  const job = queuedForBuild(buildId); if (!job) return undefined;
  return change(job, { status: 'cancelled', reason: 'queue_cancelled' });
}
export function startQueue(options: Options): void {
  const old = globalThis.__taskhiveTaskQueue;
  if (old?.dataDir === store().dataDir && !old.stopped) { Object.assign(old, options); return; }
  if (old?.timer) clearInterval(old.timer); old?.unsubscribe();
  const service: Service = { ...options, dataDir: store().dataDir, stopped: false, pumping: null, unsubscribe: () => {} };
  globalThis.__taskhiveTaskQueue = service;
  // Claiming is durable, but only unstarted work resumes after a restart. A started/interrupted
  // model turn remains failed and requires a new explicit request; it is never auto-approved.
  for (const job of pendingJobs()) if (job.status === 'claimed') {
    const build = store().get<any>('builds', job.buildId); const todo = build && store().get<any>('todos', build.todoId);
    change(job, { status: build && todo?.phase === 'queued' && build.runs.length === job.expectedRuns ? 'waiting' : 'done' }, service);
  }
  service.unsubscribe = subscribeExecutor(() => kickQueue());
  if (options.timers !== false) { service.timer = setInterval(() => kickQueue(), 250); service.timer.unref?.(); kickQueue(); }
}
export function kickQueue(): void {
  const service = globalThis.__taskhiveTaskQueue;
  if (!service || service.stopped || service.timers === false) return;
  void pumpQueue().catch(error => console.error('[TaskHive queue]', error instanceof Error ? error.message : 'dispatch_failed'));
}
export function queueNow(): number { return globalThis.__taskhiveTaskQueue?.now?.() ?? Date.now(); }
export function pumpQueue(): Promise<void> {
  const service = globalThis.__taskhiveTaskQueue;
  if (!service || service.stopped || service.dataDir !== store().dataDir) return Promise.resolve();
  if (service.pumping) return service.pumping;
  service.pumping = Promise.resolve().then(async () => {
    for (const waiting of pendingJobs()) {
      if (service.stopped || runsStopping() || queueSettings().paused || !service.canRun()) break;
      if (waiting.status !== 'waiting' || waiting.availableAt > queueNow()) continue;
      const build = store().get<any>('builds', waiting.buildId); const todo = build && store().get<any>('todos', build.todoId);
      if (!build || todo?.latestBuildId !== build.id || todo.phase !== 'queued') { change(waiting, { status: 'cancelled', reason: 'queue_superseded' }, service); continue; }
      try { service.admit(waiting); }
      catch (error) {
        const reason = error instanceof Error ? error.message : 'queue_dispatch_failed';
        if (['machine_at_capacity', 'machine_offline', 'machine_build_disabled', 'executor_unavailable'].includes(reason)) {
          if (waiting.reason !== reason) change(waiting, { reason }, service);
        } else { change(waiting, { status: 'failed', reason }, service); service.failed(waiting, reason); }
        continue;
      }
      const job = change(waiting, { status: 'claimed', reason: undefined }, service);
      try {
        await service.execute(job);
        const current = store().get<QueueJob>('task-queue', job.id);
        if (current?.status === 'claimed') {
          const latest = store().get<any>('builds', current.buildId);
          const todo = latest && store().get<any>('todos', latest.todoId);
          change(current, { status: service.stopped && todo?.phase === 'queued' && latest.runs.length === current.expectedRuns ? 'waiting' : 'done' }, service);
        }
      } catch (error) {
        const current = store().get<QueueJob>('task-queue', job.id);
        if (current?.status !== 'claimed') continue;
        const reason = error instanceof Error ? error.message : 'queue_dispatch_failed';
        if (['machine_at_capacity', 'machine_offline', 'machine_build_disabled', 'executor_unavailable'].includes(reason)) {
          change(current, { status: 'waiting', reason }, service);
        } else { change(current, { status: 'failed', reason }, service); service.failed(current, reason); }
      }
    }
  }).finally(() => { service.pumping = null; });
  return service.pumping;
}
export async function stopQueue(): Promise<void> {
  const service = globalThis.__taskhiveTaskQueue; if (!service) return;
  service.stopped = true; if (service.timer) clearInterval(service.timer); service.unsubscribe(); await service.pumping;
}
// Strictly bounded, opt-in retries, only before any tool/partial output or file change. Unknown,
// authentication, quota and interrupted-worker errors remain failures for human inspection.
export function transientModelError(error: string): boolean {
  if (/quota|insufficient|billing|401|403|invalid.?key|unauthori[sz]|executor_|workspace|git_/i.test(error)) return false;
  return /\b(?:429|500|502|503|504)\b|rate.?limit|too many requests|service unavailable|overloaded|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|connection reset|network error|timed? out/i.test(error);
}
export const RETRY_DELAYS_MS = [2000, 4000, 8000] as const;
