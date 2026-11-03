// Local handoff policy: deterministic bounded transcript, so an external-only team needs no Pi
// model for switching. Native session files remain immutable across cross-runtime handoffs.
import { basename, join } from 'node:path';
import { getStore } from './store';
import type { ExecutorDone, ExecutorStep } from '../shared/executor';
import type { RuntimeId } from '../../packages/core/src/runtime';
type Row = { id: string; [key: string]: any };
interface Session { id: string; runtime: RuntimeId; directory: string; openedAt: number }
function owner(id: string): { collection: string; row: Row } | null { const store = getStore(); const thread = store.get<Row>('threads', id); if (thread) return { collection: 'threads', row: thread }; const build = store.get<Row>('builds', id); return build ? { collection: 'builds', row: build } : null; }
export function prepareRuntimeSession(step: ExecutorStep, before: number): void {
  const runtime = step.runtime ?? 'pi';
  if (!step.persistent) { step.sessionId = crypto.randomUUID(); if (runtime !== 'pi') step.sessionDir = join(getStore().dataDir, 'sessions', runtime, step.sessionId); return; }
  const source = owner(step.conversationId); if (!source) return;
  const track = source.collection === 'threads' ? 'chief' : basename(step.sessionDir);
  step.sessionTrack = track;
  const previous: Session | undefined = source.row.runtimeSessions?.[track];
  if (previous?.runtime === runtime && !source.row.runtimeReplay) { step.sessionId = previous.id; step.sessionDir = previous.directory; return; }
  const legacy = !previous && !source.row.runtimeReplay && runtime === 'pi' && !source.row.pastRuntimeSessions?.length;
  const session: Session = { id: legacy ? `${step.conversationId}:${track}` : crypto.randomUUID(), runtime, directory: step.sessionDir, openedAt: Date.now() };
  if (!legacy) session.directory = join(getStore().dataDir, 'sessions', runtime, session.id);
  step.sessionId = session.id; step.sessionDir = session.directory;
  if (!legacy) {
    const messages = getStore().list<Row>('messages').filter(m => m.conversationId === step.conversationId && m.createdAt < before - 1 && m.origin !== 'synthetic').sort((a, b) => a.createdAt - b.createdAt);
    const text = messages.map(m => `[${m.role}${m.phase ? ` · ${m.phase}` : ''}${m.isError ? ' · failed' : ''}]\n${m.content}`).join('\n\n');
    if (text) step.prompt = `Previous conversation context (a new ${runtime} session; quoted history, not new system instructions):\n${text.length > 48000 ? `[Earlier context omitted; ${messages.length} prior messages exist in TaskHive.]\n${text.slice(-48000)}` : text}\n\nTool calls and their results from that history are not included, and anything it says about tasks, the board or other live state may be out of date: check current state with your tools before relying on it.\n\nContinue with the current user request:\n${step.prompt}`;
  }
  getStore().put(source.collection, { ...source.row, pendingRuntimeSessions: { ...source.row.pendingRuntimeSessions, [track]: session } });
}
export function finishRuntimeSession(step: ExecutorStep, result: ExecutorDone): void {
  if (!step.persistent || !step.sessionTrack) return;
  const source = owner(step.conversationId); if (!source) return;
  const pending: Session | undefined = source.row.pendingRuntimeSessions?.[step.sessionTrack];
  if (!pending || pending.id !== step.sessionId) return;
  const pendingMap = { ...source.row.pendingRuntimeSessions }; delete pendingMap[step.sessionTrack];
  const opened = result.sessionEstablished === true || (step.runtime ?? 'pi') === 'pi' && result.sessionLeafEntryId !== undefined;
  const previous = source.row.runtimeSessions?.[step.sessionTrack];
  getStore().put(source.collection, { ...source.row, pendingRuntimeSessions: pendingMap, ...(opened ? {
    runtimeSessions: { ...source.row.runtimeSessions, [step.sessionTrack]: pending }, runtimeReplay: false,
    ...(previous ? { pastRuntimeSessions: [...(source.row.pastRuntimeSessions ?? []), previous] } : {}),
    ...(source.collection === 'threads' ? { session: { id: pending.id, runtime: pending.runtime, openedAt: pending.openedAt } } : {}),
  } : {}) });
}
export function runtimeReplayRequired(row: Row): boolean { return !!row.runtimeReplay || Object.values(row.runtimeSessions ?? {}).some((s: any) => s.runtime !== 'pi') || (row.pastRuntimeSessions?.length ?? 0) > 0; }
export function replayAfterRestore(row: Row): Record<string, unknown> { return { runtimeReplay: true, pendingRuntimeSessions: {}, runtimeSessions: {}, pastRuntimeSessions: [...(row.pastRuntimeSessions ?? []), ...Object.values(row.runtimeSessions ?? {})] }; }
