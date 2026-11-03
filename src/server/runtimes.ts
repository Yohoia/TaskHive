import { join } from 'node:path';
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { EXTERNAL_RUNTIMES, runtimeModels, runtimeOf, type ExternalRuntime, type RuntimeReading } from '../../packages/core/src/runtime';
import { probeRuntime } from '../runtime/probe';
import { runtimeExecutable } from '../runtime/process';
import { ownerCodexHome, ownerDshHome, ownerZcodeDir, ownerZcodeProviderFile } from '../runtime/homes';
import { getStore } from './store';
type Row = { id: string; [key: string]: any };
interface Discovery { dataDir: string; rows: RuntimeReading[]; fingerprint?: string; pending?: Promise<RuntimeReading[]>; abort?: AbortController }
declare global { var __taskhiveRuntimeDiscovery: Discovery | undefined }
export class RuntimeError extends Error { readonly status = 409; }
function state(): Discovery {
  const dataDir = getStore().dataDir;
  if (globalThis.__taskhiveRuntimeDiscovery?.dataDir !== dataDir) { globalThis.__taskhiveRuntimeDiscovery?.abort?.abort(); globalThis.__taskhiveRuntimeDiscovery = { dataDir, rows: [] }; }
  return globalThis.__taskhiveRuntimeDiscovery!;
}
export function runtimeSnapshot(teamId: string): RuntimeReading[] {
  const machine = getStore().list<Row>('machines').find(m => m.teamId === teamId);
  if (!machine) return [];
  return state().rows.map(row => ({ ...row, enabled: !machine.disabledRuntimes?.includes(row.runtime) }));
}
export function runtimeMachineFields(teamId: string) {
  const rows = runtimeSnapshot(teamId);
  return { runtimes: rows.filter(r => r.installed).map(r => r.runtime), runtimeUsage: Object.fromEntries(rows.map(r => [r.runtime, { status: r.status, models: r.models, error: r.error, checkedAt: r.checkedAt, version: r.version, account: r.account, windows: r.windows }])) };
}
export function runtimeDiscoveryChanged(): boolean {
  const current = state();
  const claudeHome = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
  const files = [...EXTERNAL_RUNTIMES.map(runtime => runtimeExecutable(runtime)), join(ownerCodexHome(), 'auth.json'), join(ownerCodexHome(), 'config.toml'), join(claudeHome, '.credentials.json'), join(claudeHome, 'settings.json'), join(ownerDshHome(), '.credentials.yaml'), join(ownerDshHome(), '.env'), ...['profiles/headless', 'profiles/desktop', 'profiles/web', ''].map(layer => join(ownerDshHome(), layer, 'cordis.patch.yml')), join(ownerZcodeDir(), 'credentials.json'), ownerZcodeProviderFile()];
  const fingerprint = JSON.stringify(files.map(file => { try { const stat = statSync(file!); return [file, stat.mtimeMs, stat.size]; } catch { return [file, null]; } }));
  const changed = fingerprint !== current.fingerprint; current.fingerprint = fingerprint;
  return changed || !current.rows.length || Date.now() - Math.min(...current.rows.map(r => r.checkedAt)) >= 5 * 60000;
}
export function refreshRuntimes(teamId: string, publish: () => void, force = false): Promise<RuntimeReading[]> {
  const current = state();
  if (!getStore().list<Row>('machines').some(m => m.teamId === teamId)) return Promise.resolve([]);
  if (current.pending) return current.pending.then(() => runtimeSnapshot(teamId));
  if (!force && current.rows.length && Date.now() - Math.min(...current.rows.map(r => r.checkedAt)) < 60000) return Promise.resolve(runtimeSnapshot(teamId));
  const controller = new AbortController(); current.abort = controller;
  const timer = setTimeout(() => controller.abort(), 25000);
  current.pending = Promise.all(EXTERNAL_RUNTIMES.map(runtime => probeRuntime(runtime, join(current.dataDir, 'runtime-probes'), controller.signal))).then(rows => {
    if (!controller.signal.aborted && globalThis.__taskhiveRuntimeDiscovery === current) { current.rows = rows; publish(); }
    else if (globalThis.__taskhiveRuntimeDiscovery === current) current.rows = rows;
    return runtimeSnapshot(teamId);
  }).finally(() => { clearTimeout(timer); current.pending = undefined; current.abort = undefined; });
  return current.pending;
}
// A request that validates or dispatches an external runtime needs a reading. Right after
// startup (or enrolment) the background probe may still be running: wait for it then.
export async function runtimesReady(teamId: string): Promise<void> {
  const current = state();
  if (current.pending) { await current.pending.catch(() => {}); return; }
  if (!current.rows.length) await refreshRuntimes(teamId, () => {}).catch(() => {});
}
export async function closeRuntimeDiscovery(): Promise<void> { const current = globalThis.__taskhiveRuntimeDiscovery; current?.abort?.abort(); await current?.pending; globalThis.__taskhiveRuntimeDiscovery = undefined; }
export function externalModel(teamId: string, runtime: ExternalRuntime, modelId: string) {
  const row = runtimeSnapshot(teamId).find(r => r.runtime === runtime);
  if (!row?.installed) throw new RuntimeError('runtime_not_installed');
  if (!row.enabled) throw new RuntimeError('runtime_disabled');
  if (row.status === 'signed_out') throw new RuntimeError('runtime_signed_out');
  if (!['ok', 'no_limits'].includes(row.status)) throw new RuntimeError('runtime_unavailable');
  const model = row.models.find(m => m.id === modelId); if (!model) throw new RuntimeError('runtime_model_unavailable');
  return model;
}
export function validateRuntimeAgent(teamId: string, agent: Row): void {
  let runtime; try { runtime = runtimeOf({ runtime: agent.runtime }); } catch { throw new RuntimeError('runtime_not_supported'); }
  if (runtime === 'pi') return;
  if (agent.provider !== runtime || typeof agent.modelId !== 'string') throw new RuntimeError('runtime_model_unavailable');
  externalModel(teamId, runtime, agent.modelId);
}
