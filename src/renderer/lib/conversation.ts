// One conversation's live state, after the original's conversation stream reader (web-beautified
// entry module 1458 with module 726's activeRun/message shapes): persisted messages from
// /api/conversations/:id/messages, the in-flight turn seeded from `activeRun` and driven by the
// /stream events (step_start → delta/thinking/tool_start/stage/retry → state | failed), an
// optimistic user bubble under `${threadId}:${clientMessageId}`, and a stop action. A Build's
// conversation (conversationId = buildId, module 1614) reads the same way; its turns are posted
// through `submit` with the build step endpoint, and `onTurnEnd` refetches the Build. The turn's
// thinking and tool calls collect as `blocks` the way the original's live message does (module
// 726: `tool_start` pushes {type:'tool'}, thinking deltas extend a thinking block); persisted
// messages carry none (toLocalMsg, `blocks: []`). The list's `chips` (ChipRefs) resolve markers.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { openReconnectingSource, createTeamStreamReader } from './sse';
import type { ChatMessage, ChipRefs, MessagesResponse, SteerMessage } from './stores';

export type TurnBlock = { type: 'thinking'; text: string } | { type: 'tool'; toolName: string; detail: string; startedAt: number };
export interface LiveTurn {
  id: string;
  text: string;
  blocks: TurnBlock[];
  tool: { toolName: string; detail: string } | null;
  stage: string | null;
  retry: { attempt: number; maxAttempts: number } | null;
  createdAt: number;
  phase?: string;
  agent?: ChatMessage['agent'];
}

interface ActiveRunWire { id: string; text: string; tool?: { toolName: string; detail: string; startedAt?: number }; createdAt: number; phase?: string; agent?: ChatMessage['agent'] }
export interface SteerPending extends SteerMessage { status: 'queued' | 'held' }
const EMPTY_CHIPS: ChipRefs = { todos: {}, projects: {}, skills: {}, machines: {}, docs: {} };
const STREAM_STALE_MS = 10000;

const newClientMessageId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `m${Date.now()}`);

export function useConversation(teamId: string | null, threadId: string | null, options: { onTurnEnd?: () => void } = {}) {
  const [messages, setMessages] = useState<ChatMessage[] | null>(threadId ? null : []);
  const onTurnEnd = useRef(options.onTurnEnd);
  onTurnEnd.current = options.onTurnEnd;
  const [live, setLive] = useState<LiveTurn | null>(null);
  const [chips, setChips] = useState<ChipRefs>(EMPTY_CHIPS);
  const [restoreMessageIds, setRestoreMessageIds] = useState<string[]>([]);
  const [steerPending, setSteerPending] = useState<SteerPending[]>([]);
  const liveRef = useRef<LiveTurn | null>(null);
  const update = (next: LiveTurn | null) => { liveRef.current = next; setLive(next); };

  const reload = useCallback(async (id: string) => {
    const data = await api<MessagesResponse & { activeRun: ActiveRunWire | null }>(`/api/conversations/${encodeURIComponent(id)}/messages`).catch(() => null);
    if (!data) return;
    setMessages(data.messages);
    setRestoreMessageIds(data.restoreMessageIds ?? []);
    setChips(data.chips ?? EMPTY_CHIPS);
    setSteerPending((data.steerPending ?? []).filter((row): row is SteerPending => row.status === 'queued' || row.status === 'held'));
    const run = data.activeRun;
    // A reload mid-turn (module 726 entry:70992) seeds the blocks with the tool in flight.
    update(run ? { id: run.id, text: run.text, blocks: run.tool ? [{ type: 'tool', ...run.tool, startedAt: run.tool.startedAt ?? Date.now() }] : [], tool: run.tool ?? null, stage: null, retry: null, createdAt: run.createdAt, phase: run.phase, agent: run.agent } : null);
  }, []);

  useEffect(() => {
    setMessages(threadId ? null : []);
    setChips(EMPTY_CHIPS);
    setSteerPending([]);
    update(null);
    if (!threadId) return;
    // The stream carries no seq; the reader only reports reopen, which refetches.
    const reader = createTeamStreamReader(raw => {
      const event = raw as Record<string, unknown> & { type: string };
      if (event.type === 'reconnect') { void reload(threadId); return; }
      const current = liveRef.current;
      switch (event.type) {
        case 'resync': { void reload(threadId); break; }
        case 'step_start': {
          const userId = event.userMessageId as string | undefined;
          if (userId && typeof event.userText === 'string') {
            setMessages(rows => (rows && !rows.some(row => row.id === userId)
              ? [...rows, { id: userId, role: 'user', content: event.userText as string, automatic: event.automatic === true, createdAt: Number(event.userCreatedAt ?? Date.now()) }]
              : rows));
          }
          update({ id: String(event.assistantMessageId), text: '', blocks: [], tool: null, stage: null, retry: null, createdAt: Number(event.assistantCreatedAt ?? Date.now()), phase: event.messagePhase as string | undefined, agent: event.agent as ChatMessage['agent'] });
          break;
        }
        case 'delta': {
          if (!current) break;
          const text = String(event.text ?? '');
          const at = event.at as number | undefined;
          // `at` omitted or equal to the current length appends, 0 replaces; anything else is a gap.
          if (at === undefined || at === current.text.length) update({ ...current, text: current.text + text, tool: null, retry: null });
          else if (at === 0) update({ ...current, text, tool: null, retry: null });
          else void reload(threadId);
          break;
        }
        case 'thinking': {
          if (!current) break;
          const last = current.blocks.at(-1);
          const text = String(event.text ?? '');
          update({ ...current, blocks: last?.type === 'thinking' ? [...current.blocks.slice(0, -1), { type: 'thinking', text: last.text + text }] : [...current.blocks, { type: 'thinking', text }] });
          break;
        }
        case 'tool_start': {
          if (!current) break;
          const tool = { toolName: String(event.toolName ?? ''), detail: String(event.detail ?? '') };
          update({ ...current, tool, blocks: [...current.blocks, { type: 'tool', ...tool, startedAt: Number(event.startedAt ?? Date.now()) }] });
          break;
        }
        case 'stage':
          if (current) update({ ...current, stage: event.state === 'start' ? String(event.stage) : null });
          break;
        case 'retry':
          if (current) update({ ...current, retry: Number(event.maxAttempts) ? { attempt: Number(event.attempt), maxAttempts: Number(event.maxAttempts) } : null });
          break;
        case 'steer_pending': {
          const row = event as unknown as SteerMessage;
          if (!row.messageId) break;
          if (row.status === 'retracted' || row.status === 'delivered') setSteerPending(rows => rows.filter(item => item.messageId !== row.messageId));
          else setSteerPending(rows => rows.some(item => item.messageId === row.messageId) ? rows.map(item => item.messageId === row.messageId ? { ...item, ...row, status: row.status === 'held' ? 'held' : 'queued' } : item) : [...rows, { ...row, status: row.status === 'held' ? 'held' : 'queued' }]);
          break;
        }
        case 'steer': {
          const messageId = String(event.messageId ?? '');
          setSteerPending(rows => rows.filter(item => item.messageId !== messageId));
          if (messageId && typeof event.content === 'string') setMessages(rows => rows ? (rows.some(item => item.id === messageId) ? rows : [...rows, { id: messageId, role: 'user', content: event.content as string, createdAt: Number(event.createdAt ?? Date.now()), origin: 'steer' }]) : rows);
          break;
        }
        case 'steer_retract':
          setSteerPending(rows => rows.filter(item => item.messageId !== String(event.messageId ?? '')));
          break;
        case 'state':
        case 'history_restored':
          void reload(threadId);
          break;
        case 'failed':
          void reload(threadId);
          onTurnEnd.current?.();
          break;
        default:
          break;
      }
    });
    // Like the original, every (re)open refetches: events sent before the stream attached are
    // covered by the snapshot's activeRun.
    const attach = (reconnect: boolean) => {
      const handlers = reader(reconnect);
      return { ...handlers, onOpen: () => { handlers.onOpen(); if (!reconnect) void reload(threadId); } };
    };
    return openReconnectingSource(`/api/conversations/${encodeURIComponent(threadId)}/stream`, attach, { staleMs: STREAM_STALE_MS });
  }, [threadId, reload]);

  // Shows the user's turn at once under `${conversationId}:${clientMessageId}`; `post` sends it.
  // Throws the server's error after rolling the optimistic bubble back.
  const submit = useCallback(async <T,>(conversationId: string, content: string, post: (clientMessageId: string) => Promise<T>, extra: Partial<ChatMessage> = {}): Promise<T> => {
    const clientMessageId = newClientMessageId();
    const optimisticId = `${conversationId}:${clientMessageId}`;
    setMessages(rows => [...(rows ?? []), { id: optimisticId, role: 'user', content, createdAt: Date.now(), ...extra }]);
    try {
      return await post(clientMessageId);
    } catch (error) {
      setMessages(rows => rows?.filter(row => row.id !== optimisticId) ?? rows);
      throw error;
    }
  }, []);

  const send = useCallback(async (targetThreadId: string, content: string) => {
    if (!teamId) return;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
    await submit(targetThreadId, content, clientMessageId => api(`/api/teams/${encodeURIComponent(teamId)}/chief/threads/${encodeURIComponent(targetThreadId)}/steps`, {
      method: 'POST',
      body: { content, clientMessageId, tz },
    }));
  }, [teamId, submit]);

  const stop = useCallback(async () => {
    if (!teamId || !threadId) return;
    await api(`/api/teams/${encodeURIComponent(teamId)}/chief/threads/${encodeURIComponent(threadId)}/steps`, { method: 'DELETE' });
  }, [teamId, threadId]);

  const sendSteer = useCallback(async (content: string, interrupt = false) => {
    if (!threadId || !content.trim()) return null;
    const clientMessageId = newClientMessageId();
    const response = await api<{ messageId?: string; createdAt?: number; runId?: string }>(`/api/conversations/${encodeURIComponent(threadId)}/steer`, { method: 'POST', body: { content: content.trim(), interrupt, runId: liveRef.current?.id, clientMessageId } });
    if (response.messageId) setSteerPending(rows => rows.some(row => row.messageId === response.messageId) ? rows : [...rows, { messageId: response.messageId!, content: content.trim(), createdAt: response.createdAt ?? Date.now(), status: 'queued' }]);
    return response;
  }, [threadId]);
  const retractSteer = useCallback(async (messageId: string) => {
    if (!threadId) return;
    await api(`/api/conversations/${encodeURIComponent(threadId)}/steer`, { method: 'DELETE', body: { messageId } });
    setSteerPending(rows => rows.filter(row => row.messageId !== messageId));
  }, [threadId]);
  const refetch = useCallback(async () => { if (threadId) await reload(threadId); }, [threadId, reload]);

  return { messages, chips, live, steerPending, restoreMessageIds, send, sendSteer, retractSteer, stop, submit, setMessages, reload: refetch };
}
