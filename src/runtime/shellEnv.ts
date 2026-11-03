import { spawn } from 'node:child_process';
import { delimiter } from 'node:path';
import { globalBinDirs, killProcess } from './process';

const MARKER = '__TASKHIVE_ENV__';
const STRIP = ['ELECTRON_RUN_AS_NODE', 'TDS_API_KEY', 'TDS_SERVER', 'TDS_TEAM'];
export function parseShellEnv(output: string): Record<string, string> | null {
  const index = output.lastIndexOf(MARKER); if (index < 0) return null;
  const result: Record<string, string> = {};
  for (const entry of output.slice(index + MARKER.length).split('\0')) {
    const eq = entry.indexOf('='); if (eq > 0) result[entry.slice(0, eq)] = entry.slice(eq + 1);
  }
  return result;
}
export function mergeRuntimeEnv(base: NodeJS.ProcessEnv, shell: Record<string, string> | null): NodeJS.ProcessEnv {
  const env = { ...base, ...shell };
  // An npm CLI's /usr/bin/env node and its own children need this PATH too.
  env.PATH = [...new Set([...(env.PATH ?? '').split(delimiter), ...globalBinDirs(env)])].filter(Boolean).join(delimiter);
  for (const key of STRIP) delete env[key];
  return env;
}
export function loginShellEnv(base = process.env, timeoutMs = 10000): Promise<Record<string, string> | null> {
  if (process.platform === 'win32') return Promise.resolve(null);
  return new Promise(resolve => {
    const child = spawn(base.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/sh'), ['-ilc', `printf ${MARKER}; env -0`], {
      env: base, detached: true, stdio: ['pipe', 'pipe', 'pipe'],
    });
    let output = ''; child.stdin.end(); child.stderr.resume();
    const timer = setTimeout(() => killProcess(child, 'SIGKILL'), timeoutMs);
    child.stdout.on('data', data => { output += data.toString(); if (output.length > 4 * 1024 * 1024) killProcess(child, 'SIGKILL'); });
    child.once('error', () => { clearTimeout(timer); resolve(null); });
    child.once('close', code => { clearTimeout(timer); resolve(code === 0 ? parseShellEnv(output) : null); });
  });
}
export async function initializeRuntimeEnvironment(): Promise<void> {
  // Automated fixtures must never source a developer's shell or credentials.
  if (process.env.TASKHIVE_RUNTIME_DISCOVERY === 'override') return;
  const env = mergeRuntimeEnv(process.env, await loginShellEnv());
  for (const key of STRIP) delete process.env[key];
  Object.assign(process.env, env);
}
