import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { accessSync, constants, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline';
import type { ExternalRuntime } from '../../packages/core/src/runtime';

export function globalBinDirs(env = process.env, home = homedir()): string[] {
  const newest = (path: string) => { try { return readdirSync(path).sort((a, b) => b.localeCompare(a, undefined, { numeric: true })).map(v => join(path, v, 'bin')); } catch { return []; } };
  return [...new Set([join(home, '.local/bin'), ...newest(join(env.NVM_DIR ?? join(home, '.nvm'), 'versions/node')),
    join(env.FNM_DIR ?? join(home, '.local/share/fnm'), 'aliases/default/bin'), join(home, 'Library/Application Support/fnm/aliases/default/bin'),
    join(env.VOLTA_HOME ?? join(home, '.volta'), 'bin'), join(home, '.npm-global/bin'), '/opt/homebrew/bin', '/usr/local/bin'])];
}
export function runtimeExecutable(runtime: ExternalRuntime, env = process.env, home = homedir(), applicationDirs = ['/Applications', join(home, 'Applications')]): string | null {
  const command = runtime === 'claude-code' ? 'claude' : runtime;
  const key = runtime.replaceAll('-', '_').toUpperCase();
  const override = env[`TASKHIVE_${key}_BIN`] ?? env[`TDS_${key}_BIN`];
  // TASKHIVE_RUNTIME_DISCOVERY=override: only the explicit *_BIN paths count (tests, packaged
  // smoke runs), so a developer's own installed CLIs and sign-ins are never launched by them.
  if (env.TASKHIVE_RUNTIME_DISCOVERY === 'override') return override && isExecutable(override) ? override : null;
  const dirs = [...(env.PATH ?? '').split(delimiter), ...(runtime === 'claude-code' ? [join(home, '.claude/local')] : []), ...globalBinDirs(env, home),
    ...(runtime === 'zcode' ? [join(home, '.zcode/bin'), join(home, '.zcode/runtime')] : [])];
  // Desktop installations need not install a PATH shim. These are CLI entry points,
  // not the GUI executable: dsh's launcher supplies its own Electron/Node host.
  const bundled: Partial<Record<ExternalRuntime, string>> = {
    codex: 'Codex.app/Contents/Resources/codex',
    dsh: 'DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh',
    zcode: 'ZCode.app/Contents/Resources/glm/zcode.cjs',
  };
  const entry = bundled[runtime];
  const candidates = [override, ...dirs.filter(Boolean).map(dir => join(dir, command)),
    ...(entry ? applicationDirs.map(dir => join(dir, entry)) : [])];
  for (const file of candidates) if (file && isExecutable(file)) return file;
  return null;
}
function isExecutable(file: string): boolean { try { accessSync(file, constants.X_OK); return statSync(file).isFile(); } catch { return false; } }
export function killProcess(child: ChildProcessWithoutNullStreams, signal: NodeJS.Signals = 'SIGTERM'): void {
  try { if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, signal); else child.kill(signal); } catch { /* already exited */ }
}
export interface RpcMessage { id?: string | number; method?: string; params?: any; result?: any; error?: { code?: number; message?: string } }
export class StdioRpc {
  readonly child: ChildProcessWithoutNullStreams;
  private sequence = 0;
  private pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; timer?: ReturnType<typeof setTimeout> }>();
  private listeners = new Set<(message: RpcMessage) => void>();
  private ended: Error | null = null;
  private exit: Promise<void>;
  private closing: Promise<void> | null = null;
  constructor(bin: string, args: string[], options: { cwd: string; env?: Record<string, string | undefined>; request?: (method: string, params: any) => unknown | Promise<unknown> }) {
    this.child = spawn(bin, args, { cwd: options.cwd, env: { ...process.env, ...options.env }, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    this.child.stderr.on('data', data => { stderr = (stderr + data.toString()).slice(-2000); });
    const fail = (error: Error) => { this.ended = error; for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(error); } this.pending.clear(); for (const listener of this.listeners) listener({ method: '$exit', params: { error: error.message } }); };
    this.exit = new Promise(resolve => { this.child.once('exit', () => { fail(new Error('runtime_process_exited')); resolve(); }); this.child.once('error', error => { fail(error); resolve(); }); });
    // Never log a CLI's raw stderr: it can contain account or gateway credentials.
    void stderr;
    this.child.stdin.on('error', () => {});
    const lines = createInterface({ input: this.child.stdout });
    lines.on('line', line => {
      if (line.length > 8 * 1024 * 1024) { killProcess(this.child); return; }
      let message: RpcMessage; try { message = JSON.parse(line); } catch { return; }
      if (message.method && message.id != null) {
        void Promise.resolve().then(() => options.request?.(message.method!, message.params)).then(result => this.write({ jsonrpc: '2.0', id: message.id, result: result ?? {} }), () => this.write({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: 'request_rejected' } }));
      } else if (message.id != null) {
        const p = this.pending.get(Number(message.id)); if (!p) return;
        this.pending.delete(Number(message.id)); clearTimeout(p.timer);
        if (message.error) p.reject(new Error(message.error.message ?? 'runtime_rpc_failed')); else p.resolve(message.result);
      } else for (const listener of this.listeners) listener(message);
    });
  }
  private write(value: unknown): void { if (!this.child.stdin.destroyed) this.child.stdin.write(JSON.stringify(value) + '\n'); }
  call(method: string, params: unknown = {}, timeout = 30000): Promise<any> {
    if (this.ended) return Promise.reject(this.ended);
    const id = ++this.sequence;
    return new Promise((resolve, reject) => { const timer = timeout ? setTimeout(() => { this.pending.delete(id); reject(new Error(`runtime_rpc_timeout: ${method}`)); }, timeout) : undefined; this.pending.set(id, { resolve, reject, timer }); this.write({ jsonrpc: '2.0', id, method, params }); });
  }
  notify(method: string, params: unknown = {}): void { this.write({ jsonrpc: '2.0', method, params }); }
  onNotification(listener: (message: RpcMessage) => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  waitFor<T>(select: (message: RpcMessage) => T | undefined): Promise<T> {
    if (this.ended) return Promise.reject(this.ended);
    return new Promise((resolve, reject) => { const off = this.onNotification(message => { if (message.method === '$exit') { off(); reject(new Error('runtime_process_exited')); return; } const value = select(message); if (value !== undefined) { off(); resolve(value); } }); });
  }
  close(): Promise<void> {
    return this.closing ??= (async () => { this.child.stdin.end(); killProcess(this.child); const timer = setTimeout(() => killProcess(this.child, 'SIGKILL'), 2000); try { await this.exit; } finally { clearTimeout(timer); } })();
  }
}
export async function runtimeVersion(bin: string, cwd: string): Promise<string | null> {
  return new Promise(resolve => {
    const child = spawn(bin, ['--version'], { cwd, env: process.env, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] }); let output = '';
    child.stdout.on('data', data => { output = (output + data).slice(0, 500); }); child.stderr.resume();
    const timer = setTimeout(() => killProcess(child, 'SIGKILL'), 3000);
    child.once('error', () => { clearTimeout(timer); resolve(null); }); child.once('exit', code => { clearTimeout(timer); resolve(code === 0 ? output.trim().split('\n')[0].slice(0, 120) : null); });
  });
}
