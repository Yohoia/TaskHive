// Local reconstruction of enrollment, presence and selection. Reference: types/index.ts:403,
// 4670 and web entry modules 1077/1556. Uses the existing fork, not the remote tds daemon.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { hostname, cpus, totalmem, freemem, loadavg } from 'node:os';
import { join } from 'node:path';
import { statfsSync } from 'node:fs';
import { getStore } from './store';
import { pendingJobs, queueSettings } from './taskQueue';
import { ensureExecutorReady, executorSnapshot, RunError, subscribeExecutor } from './runs';
import { runtimeMachineFields, refreshRuntimes, runtimeDiscoveryChanged } from './runtimes';
import { EXTERNAL_RUNTIMES } from '../../packages/core/src/runtime';
import type { DesktopMachineEnroll, DesktopMachineState } from '../../packages/types/src/desktop';
import type { MachinePublic, MachineActivity } from '../../packages/types/src/machine';
type Row = { id: string; [key: string]: any };
type Publish = (teamId: string, type: string, doc: Row) => void;
interface Service { dataDir: string; publish: Publish; unsubscribe: () => void; probeTimer?: ReturnType<typeof setInterval> }
declare global { var __taskhiveMachineService: Service | undefined }
const store = () => getStore();
const registration = () => store().list<Row>('machines').find(row => row.deviceId === localIdentity().deviceId);
export function localIdentity() {
  let identity = store().get<Row>('local-runtime', 'identity');
  if (!identity) identity = store().put('local-runtime', { id: 'identity', deviceId: crypto.randomUUID() });
  return { deviceId: identity.deviceId as string, name: hostname(), platform: process.platform, arch: process.arch };
}
export function machineView(row: Row): MachinePublic {
  const runtime = executorSnapshot(); const online = row.activated === true && runtime.status === 'running';
  let disk: { diskTotalBytes: number | null; diskFreeBytes: number | null } = { diskTotalBytes: null, diskFreeBytes: null };
  if (online) try { const fs = statfsSync(store().dataDir); disk = { diskTotalBytes: fs.blocks * fs.bsize, diskFreeBytes: fs.bavail * fs.bsize }; } catch { /* unknown stays null */ }
  return { id: row.id, name: row.name, teamId: row.teamId, deviceId: row.deviceId, buildEnabled: row.buildEnabled, shellEnabled: false, computerUseEnabled: false,
    ...runtimeMachineFields(row.teamId), disabledRuntimes: row.disabledRuntimes ?? [],
    maxConcurrentTasks: row.maxConcurrentTasks, cliVersion: 'TaskHive 0.1.0 / pi 1.0.0', platform: process.platform, arch: process.arch,
    hardware: { cpuModel: cpus()[0]?.model ?? null, cpuCores: cpus().length, memTotalBytes: totalmem() }, workspacesDir: join(store().dataDir, 'worktrees'),
    runner: process.versions.electron ? 'desktop' : 'cli', kind: 'byo', enrolledBy: row.enrolledBy, createdAt: row.createdAt, updatedAt: row.updatedAt, v: row.v,
    isOnline: online, running: runtime.runs.filter(r => r.machineId === row.id).length, runtimeStatus: runtime.status, ...(runtime.error ? { error: runtime.error } : {}),
    perf: online ? { loadAvg: process.platform === 'win32' ? null : loadavg() as [number, number, number], memAvailableBytes: freemem(), ...disk, sampledAt: Date.now() } : null };
}
function notify(row?: Row): void {
  const service = globalThis.__taskhiveMachineService;
  if (!service || service.dataDir !== store().dataDir) return;
  let current = row ?? registration(); if (!current) return;
  if (!row) current = store().transaction(() => store().put('machines', { ...current!, updatedAt: Date.now(), v: current!.v + 1 }));
  service.publish(current.teamId, 'machine', machineView(current));
}
export async function initializeMachines(publish: Publish): Promise<void> {
  const previous = globalThis.__taskhiveMachineService;
  if (previous?.dataDir === store().dataDir) { previous.publish = publish; return; }
  previous?.unsubscribe(); if (previous?.probeTimer) clearInterval(previous.probeTimer);
  const dataDir = store().dataDir;
  const unsubscribe = subscribeExecutor(() => { if (globalThis.__taskhiveStore?.dataDir === dataDir) notify(); });
  // The original daemon re-probes every external runtime about every five minutes.
  const probeTimer = setInterval(() => { if (runtimeDiscoveryChanged()) warmRuntimes(true); }, 20000); probeTimer.unref?.();
  globalThis.__taskhiveMachineService = { dataDir, publish, unsubscribe, probeTimer };
  const current = registration();
  if (current?.activated) await ensureExecutorReady().catch(() => {}); // failure is shown as offline/error
  // Probing launches up to four CLIs (25 s budget), so it runs in the background: requests that
  // need a reading await runtimesReady() instead of every request waiting here.
  warmRuntimes();
}
// Background (re)probe for the enrolled machine; readers are told through the machine event.
export function warmRuntimes(force = false): void {
  const current = registration(); if (!current) return;
  void refreshRuntimes(current.teamId, () => notify(), force).catch(() => {});
}
export function closeMachines(): void { const service = globalThis.__taskhiveMachineService; service?.unsubscribe(); if (service?.probeTimer) clearInterval(service.probeTimer); globalThis.__taskhiveMachineService = undefined; }
export function listMachines(teamId: string): MachinePublic[] { return store().list<Row>('machines').filter(row => row.teamId === teamId && row.deviceId === localIdentity().deviceId).map(machineView); }
export function getMachine(teamId: string, id: string): Row {
  const row = registration(); if (!row || row.id !== id || row.teamId !== teamId) throw new RunError(404, 'machine_not_found'); return row;
}
const busyPhases = ['queued', 'planning', 'building', 'plan_reviewing', 'implement_reviewing'];
export function machineActivity(): MachineActivity {
  const builds = store().list<Row>('builds');
  return { tasks: [...store().list<Row>('todos').filter(t => busyPhases.includes(t.phase)).map(t => ({ kind: 'build' as const, phase: t.phase,
    todo: { id: t.id, title: t.title, phase: t.phase, seqNum: t.seqNum }, buildId: builds.find(b => b.id === t.latestBuildId)?.id })),
    ...store().list<Row>('threads').filter(t => t.activeRun).map(t => ({ kind: 'chief' as const, phase: 'chief', threadId: t.id, title: t.title ?? '' }))] };
}
function requireIdle(): void { if (machineActivity().tasks.length || executorSnapshot().runs.length) throw new RunError(409, 'machine_busy'); }
export function enrollMachine(body: Record<string, any>): DesktopMachineEnroll {
  if (!store().get('teams', body.teamId)) throw new RunError(404, 'team_not_found');
  if (body.deviceId !== localIdentity().deviceId) throw new RunError(400, 'invalid_device');
  const current = registration();
  if (current && current.teamId !== body.teamId) throw new RunError(409, 'machine_other_team');
  if (!current) requireIdle();
  const name = typeof body.name === 'string' ? body.name.trim() : hostname();
  if (!name || name.length > 100) throw new RunError(400, 'invalid_machine_name');
  const token = current ? store().decrypt(current.encryptedToken) : randomBytes(32).toString('hex');
  const row = current ?? store().transaction(() => store().put('machines', { id: `machine-${crypto.randomUUID()}`, teamId: body.teamId, deviceId: localIdentity().deviceId,
    name, buildEnabled: true, maxConcurrentTasks: null, activated: false, encryptedToken: store().encrypt(token), enrolledBy: 'local-user', createdAt: Date.now(), updatedAt: Date.now(), v: 1 }));
  notify(row); if (!current) warmRuntimes(true); return { machineId: row.id, teamId: row.teamId, token };
}
export async function activateMachine(body?: Record<string, any>): Promise<void> {
  const row = registration(); if (!row) throw new RunError(404, 'machine_not_found');
  if (body) {
    const token = typeof body.token === 'string' ? Buffer.from(body.token) : Buffer.alloc(0); const expected = Buffer.from(store().decrypt(row.encryptedToken));
    if (body.machineId !== row.id || body.teamId !== row.teamId || token.length !== expected.length || !timingSafeEqual(token, expected)) throw new RunError(403, 'invalid_machine_registration');
  }
  // Start is a real IPC ready handshake. Failed starts leave a visible error and can be retried.
  await ensureExecutorReady();
  const current = getMachine(row.teamId, row.id);
  notify(store().transaction(() => store().put('machines', { ...current, activated: true, updatedAt: Date.now(), v: current.v + 1 })));
}
export function updateMachine(teamId: string, id: string, patch: Record<string, any>): MachinePublic {
  const row = getMachine(teamId, id); const value: Row = { ...row, updatedAt: Date.now(), v: row.v + 1 };
  if (patch.name !== undefined) { if (typeof patch.name !== 'string' || !patch.name.trim() || patch.name.trim().length > 100) throw new RunError(400, 'invalid_machine_name'); value.name = patch.name.trim(); }
  if (patch.buildEnabled !== undefined) { if (typeof patch.buildEnabled !== 'boolean') throw new RunError(400, 'invalid_buildEnabled'); value.buildEnabled = patch.buildEnabled; }
  if (patch.maxConcurrentTasks !== undefined) { if (patch.maxConcurrentTasks !== null && (!Number.isInteger(patch.maxConcurrentTasks) || patch.maxConcurrentTasks < 1 || patch.maxConcurrentTasks > 100)) throw new RunError(400, 'invalid_concurrency'); value.maxConcurrentTasks = patch.maxConcurrentTasks; }
  if (patch.disabledRuntimes !== undefined) { if (!Array.isArray(patch.disabledRuntimes) || patch.disabledRuntimes.some((r: any) => !EXTERNAL_RUNTIMES.includes(r))) throw new RunError(400, 'invalid_runtime'); value.disabledRuntimes = [...new Set(patch.disabledRuntimes)]; }
  if (Object.keys(patch).some(key => !['name', 'buildEnabled', 'maxConcurrentTasks', 'disabledRuntimes'].includes(key))) throw new RunError(400, 'unsupported_machine_setting');
  store().transaction(() => store().put('machines', value)); notify(value); return machineView(value);
}
export function removeMachine(teamId: string, id: string): void {
  const row = getMachine(teamId, id); requireIdle();
  store().transaction(() => {
    store().delete('machines', id);
    for (const chief of store().list<Row>('chiefs').filter(c => c.machineId === id)) store().put('chiefs', { ...chief, machineId: null });
  });
  globalThis.__taskhiveMachineService?.publish(row.teamId, 'machine_delete', { id: row.id, machineId: row.id, v: row.v + 1 });
}
export function forgetMachine(): void { const row = registration(); if (row) removeMachine(row.teamId, row.id); }
export function desktopMachineState(): Omit<DesktopMachineState, 'logPath'> {
  const row = registration(); const runtime = executorSnapshot();
  return { deviceId: localIdentity().deviceId, status: !row ? 'idle' : runtime.status === 'running' && row.activated ? 'running' : runtime.status === 'error' ? 'error' : runtime.status === 'starting' ? 'starting' : runtime.status === 'stopping' ? 'stopping' : 'stopped',
    ...(row ? { machineId: row.id, teamId: row.teamId, teamName: store().get<Row>('teams', row.teamId)?.name } : {}),
    running: row ? runtime.runs.filter(r => r.machineId === row.id).length : 0, version: 'TaskHive 0.1.0 / pi 1.0.0', ...(runtime.error ? { error: runtime.error } : {}) };
}
// No registry preserves the pre-enrollment local workflow. Once registered, all new turns use
// the local machine's team, consent, readiness and capacity gates. Existing turns may finish.
export function selectMachine(teamId: string, requested?: unknown, excludeBuild?: string, slots = 1, waitForCapacity = false): string | null {
  const row = registration();
  const occupied = new Set(executorSnapshot().runs.map(run => run.conversationId).filter(id => id !== excludeBuild));
  for (const job of pendingJobs()) if (job.status === 'claimed' && job.buildId !== excludeBuild) occupied.add(job.buildId);
  for (const id of globalThis.__taskhiveMerging ?? []) if (id !== excludeBuild) occupied.add(id);
  const capacity = Math.min(queueSettings().maxConcurrentTasks, row?.maxConcurrentTasks ?? Infinity);
  const admitted = !!excludeBuild && pendingJobs().some(job => job.buildId === excludeBuild && job.status === 'claimed');
  if (!row) {
    if (requested != null) throw new RunError(404, 'machine_not_found');
    if (!waitForCapacity && !admitted && occupied.size + slots > capacity) throw new RunError(409, 'machine_at_capacity');
    return null;
  }
  if (row.teamId !== teamId || (requested != null && requested !== row.id)) throw new RunError(404, 'machine_not_found');
  if (!row.buildEnabled) throw new RunError(409, 'machine_build_disabled');
  if (!machineView(row).isOnline) throw new RunError(409, 'machine_offline');
  if (!waitForCapacity && !admitted && occupied.size + slots > capacity) throw new RunError(409, 'machine_at_capacity');
  return row.id;
}
