import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { ExternalRuntime } from '../../packages/core/src/runtime';
import { privateFile, readObject } from './homes';
import { StdioRpc, runtimeExecutable } from './process';
import { codexInitialize } from './probe';
export interface NativeSession { id: string; leaf: string; resumeAt?: string; readOnly?: boolean }
export const nativeSession = (dir: string): NativeSession | null => { const row = readObject(join(dir, 'state.json')); return typeof row.id === 'string' && typeof row.leaf === 'string' ? row : null; };
export function checkpointNative(dir: string, runtime: ExternalRuntime, state: NativeSession): void {
  if (!/^[\w.:-]{1,180}$/.test(state.leaf)) throw new Error('invalid_runtime_checkpoint');
  const checkpoint = join(dir, 'checkpoints', state.leaf); mkdirSync(checkpoint, { recursive: true, mode: 0o700 });
  // The process has exited/closed before copying. Only runtime-owned session stores are copied,
  // not credentials, global config, or another conversation's native home.
  if (runtime === 'dsh' && existsSync(join(dir, 'native/sessions'))) cpSync(join(dir, 'native/sessions'), join(checkpoint, 'sessions'), { recursive: true });
  if (runtime === 'zcode') for (const file of ['db.sqlite', 'db.sqlite-wal', 'db.sqlite-shm']) if (existsSync(join(dir, file))) cpSync(join(dir, file), join(checkpoint, file));
  privateFile(join(checkpoint, 'state.json'), state); privateFile(join(dir, 'state.json'), state);
}
export async function restoreNative(dir: string, runtime: ExternalRuntime, leaf: string | null): Promise<void> {
  if (leaf === null) { rmSync(join(dir, 'state.json'), { force: true }); return; }
  if (!/^[\w.:-]{1,180}$/.test(leaf)) throw new Error('restore_session_missing');
  const checkpoint = join(dir, 'checkpoints', leaf); const state = nativeSession(checkpoint);
  if (!state || state.leaf !== leaf) throw new Error('restore_session_missing');
  if (runtime === 'codex') {
    const bin = runtimeExecutable('codex'); if (!bin) throw new Error('runtime_not_installed');
    const rpc = new StdioRpc(bin, ['app-server'], { cwd: dir, env: { CODEX_HOME: join(dir, 'codex-home') } });
    try {
      await codexInitialize(rpc); await rpc.call('thread/resume', { threadId: state.id, excludeTurns: true });
      const turns: string[] = []; let cursor;
      do { const page: any = await rpc.call('thread/turns/list', { threadId: state.id, sortDirection: 'asc', itemsView: 'notLoaded', ...(cursor ? { cursor } : {}) }); turns.push(...page.data.map((t: any) => t.id)); cursor = page.nextCursor; } while (cursor);
      const index = turns.indexOf(leaf); if (index < 0) throw new Error('restore_session_missing');
      if (index < turns.length - 1) { try { await rpc.call('thread/revert', { threadId: state.id, beforeTurnId: turns[index + 1] }); } catch { await rpc.call('thread/rollback', { threadId: state.id, numTurns: turns.length - index - 1 }); } }
    } finally { await rpc.close(); }
  } else if (runtime === 'claude-code') state.resumeAt = leaf;
  else if (runtime === 'dsh') {
    if (!existsSync(join(checkpoint, 'sessions'))) throw new Error('restore_session_missing');
    const staged = join(dir, 'native/sessions.restore'); rmSync(staged, { recursive: true, force: true }); cpSync(join(checkpoint, 'sessions'), staged, { recursive: true });
    rmSync(join(dir, 'native/sessions'), { recursive: true, force: true }); renameSync(staged, join(dir, 'native/sessions'));
  } else if (runtime === 'zcode') {
    if (!existsSync(join(checkpoint, 'db.sqlite'))) throw new Error('restore_session_missing');
    for (const file of ['db.sqlite', 'db.sqlite-wal', 'db.sqlite-shm']) { rmSync(join(dir, file), { force: true }); if (existsSync(join(checkpoint, file))) cpSync(join(checkpoint, file), join(dir, file)); }
  }
  privateFile(join(dir, 'state.json'), state);
}
