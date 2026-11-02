import { QueueNotice } from './QueueNotice';
import { DocumentCard } from './DocumentCard';
import { MachinePickList } from '../chief/ChiefAgentCard';
import { useMachines } from '../../lib/machines';
// A Build's conversation, after the original's BuildConversation (entry module 1614) and
// PastRunConversation (module 1617): the turns of conversation `buildId` read through
// lib/conversation (the in-flight turn streams in), assistant turns with their `[plan](doc:…)`
// markers drawn as document cards (module 1397 DocumentCard), system notes as centred lines, the
// retry link on a failed last turn, and the composer — "Request changes…" posts a revision on
// the gate's side (plan at confirm, implement at review/failed), the stop button asks with the
// discard option, and the AI review trigger (module 1616) sits on the left at a gate with a
// document. A past run renders read-only with the history note.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import Svg, { Circle, G, Path } from 'react-native-svg';
import { BUSY_PHASES, type Todo } from '../../../../packages/types/src/todo';
import { api, ApiError } from '../../lib/api';
import { localizeApiError } from '../../lib/apiErrors';
import {
  agentPhaseForTodo, cancelBuildStep, gateForPhase, isBuildSuperseded, parseDocMarkers, postBuildStep,
  refreshBuild, restoreConversation, revisionSideForPhase, stripDocMarkers, useLiveBuild,
} from '../../lib/builds';
import { canRestoreInPhase, restoreAnchors } from '../../../../packages/types/src/restore';
import { useConversation, type LiveTurn } from '../../lib/conversation';
import { useT, type TKey, type Translate } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { membersStore, teamsStore, sessionStore, type Actor, type ChatMessage, type MessagesResponse } from '../../lib/stores';
import { toast } from '../../lib/toast';
import { assignedAgentId, findActor } from '../../lib/todos';
import { Button, ConfirmDialog, Modal } from '../ui';
import { Icon } from '../icons';
import { ActorAvatar } from './ActorAvatar';
import { PickList } from './Assignment';
import { StopConfirm } from './RunDialogs';
import { SpecMarkdown } from './SpecMarkdown';
import { SteerQueue } from '../chat/SteerQueue';
import { useComposerAttachments, useModelImageSupport } from '../../lib/attachments';
import { AttachButton, ComposerAttachments, ModelImageNotice, UserBubbleBody } from '../attachments/Attachments';
import { MemoryNoticeLine, memoryNoticeOf } from '../memory/MemoryChangedNotice';

const COLUMN = { width: '100%' as const, maxWidth: 768, alignSelf: 'center' as const };

// System notes carry JSON `{kind, …}` (module 687 parseSystemMessage); the line reads like the
// original's SystemRow (module 1465).
function systemLine(t: Translate, content: string): string | null {
  let note: { kind?: string; name?: string; agent?: string; agentId?: string; error?: string } | null = null;
  try { note = JSON.parse(content); } catch { return null; }
  if (!note?.kind) return null;
  const name = note.name ?? '';
  const agent = note.agent ?? '';
  switch (note.kind) {
    case 'plan_confirmed': return t(note.agent && note.agentId ? 'chat.plan_confirmed_by_agent' : 'chat.plan_confirmed', { name, agent });
    case 'merge_started': return t(note.agent && note.agentId ? 'chat.merge_started_by_agent' : 'chat.merge_started', { name, agent });
    case 'review_requested': {
      const reviewer = (note as { reviewer?: string }).reviewer;
      return reviewer ? t('chat.review_invited', { name, reviewer }) : t('chat.review_requested', { name });
    }
    case 'review_request_failed': return `${t('chat.review_request_failed')}${note.error ? ` · ${note.error}` : ''}`;
    case 'todo_completed': return name ? t(note.agent && note.agentId ? 'chat.todo_completed_by_agent' : 'chat.todo_completed_by', { name, agent }) : t('chat.todo_completed');
    case 'todo_closed': return name ? t(note.agent && note.agentId ? 'chat.todo_closed_by_agent' : 'chat.todo_closed_by', { name, agent }) : t('chat.todo_closed');
    case 'turn_retried': return t(note.error ? 'chat.turn_retried_failed' : 'chat.turn_retried');
    case 'checkpoint_failed': return t('chat.checkpoint_failed');
    case 'push_failed': return t('chat.push_failed');
    default: {
      const key = `chat.${note.kind}` as TKey;
      const text = t(key);
      return text === key ? null : text;
    }
  }
}

// The last non-system turn, when it is a failed assistant turn (module 703 failedTurn).
function failedTurnId(messages: ChatMessage[]): string | null {
  const last = [...messages].reverse().find(row => row.role !== 'system');
  return last && last.role === 'assistant' && last.isError && last.stopReason !== 'cancelled' ? last.id : null;
}


type RestoreControl = { onPress: () => void; loading: boolean; blocked?: string };
function RestoreButton({ control }: { control: RestoreControl }) {
  const { t } = useT();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={control.blocked ?? t('chat.restore_here')} disabled={control.loading}
      onPress={() => (control.blocked ? toast.info(control.blocked) : control.onPress())}
      className={`h-6 w-6 items-center justify-center rounded-md hover:bg-surface-hover ${control.blocked || control.loading ? 'opacity-50' : ''}`}>
      <Icon name="restore" size={13} className="text-content-tertiary" />
    </Pressable>
  );
}

function MessageRow({ message, actorOf, onDocOpen, retry, conversationId, turnBusy, restore }: {
  conversationId: string; turnBusy?: boolean; restore?: RestoreControl;
  message: ChatMessage; actorOf: (message: ChatMessage) => Actor | null; onDocOpen?: (docId: string) => void;
  retry?: { loading: boolean; onRetry: () => void };
}) {
  const { t } = useT();
  const text = String(message.content ?? '');
  const [showNote, setShowNote] = useState(false);
  if (message.role === 'system') {
    // memory_changed (types:3559): counts and a link to the agent's memory tab.
    const memoryNotice = memoryNoticeOf(text);
    if (memoryNotice) return <View className="items-center"><MemoryNoticeLine notice={memoryNotice} /></View>;
    const line = systemLine(t, text);
    let note: string | undefined;
    try { const payload = JSON.parse(text); if (payload.kind === 'review_requested' && typeof payload.note === 'string') note = payload.note; } catch {}
    return line ? <View className="items-center gap-1">
      <View className="flex-row items-center gap-1"><Text className="text-center text-[11px] text-content-dim">{line}</Text>{restore ? <RestoreButton control={restore} /> : null}</View>
      {note ? <Pressable accessibilityRole="button" onPress={() => setShowNote(value => !value)}><Text className="text-[11px] text-indigo-500">{t(showNote ? 'chat.review_note_hide' : 'chat.review_note_show')}</Text></Pressable> : null}
      {showNote && note ? <Text selectable className="text-xs text-content-secondary">{note}</Text> : null}
    </View> : null;
  }
  const user = message.role === 'user';
  const docs = user ? [] : parseDocMarkers(text);
  const body = docs.length ? stripDocMarkers(text) : text;
  const cut = message.stopReason === 'cancelled' ? t('chat.turn_stopped')
    : message.stopReason === 'length' ? t('chat.turn_cut_length')
    : message.stopReason === 'error' ? (message.stopError ? t('chat.turn_cut_error_why', { why: message.stopError }) : t('chat.turn_cut_error'))
    : null;
  return (
    <View className="flex-row items-start gap-2.5">
      <View className="h-6 w-6 items-center justify-center"><ActorAvatar actor={actorOf(message)} size="sm" /></View>
      <View className="min-w-0 flex-1">
        {message.phase === 'plan_review' || message.phase === 'implement_review' ? <Text className="mb-1 text-[11px] font-medium text-content-secondary">{t('build.call_ai_review')} · {actorOf(message)?.displayName ?? message.agent?.agentId}</Text> : null}
        {user ? (
          <View className="max-w-full self-start rounded-lg rounded-tl-sm bg-surface-secondary px-3 py-2">
            {message.origin === 'steer' ? <Text className="mb-1 text-[10px] font-medium text-content-tertiary">{t('chat.steer_bubble')}</Text> : null}
            <UserBubbleBody text={text} />
          </View>
        ) : null}
        {user && restore ? <View className="mt-0.5 flex-row"><RestoreButton control={restore} /></View> : null}
        {user ? null : message.isError ? (
          <View className="flex-row flex-wrap items-center gap-1 self-start rounded-lg border border-danger/30 bg-danger/5 px-3 py-2">
            <Text selectable className="text-sm leading-6 text-danger">{body || t('common.failed')}</Text>
            {docs.map(id => <DocumentCard key={id} id={id} onOpen={onDocOpen} conversationId={conversationId} turnBusy={turnBusy} />)}
            {retry ? (
              <Pressable accessibilityRole="button" disabled={retry.loading} onPress={retry.onRetry} className={`ml-0.5 rounded-md px-1.5 py-0.5 hover:bg-surface-secondary ${retry.loading ? 'opacity-50' : ''}`}>
                <Text className="text-[11px] font-medium text-indigo-500 dark:text-indigo-400">{t('common.retry')}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          <View className="gap-1 pt-0.5">
            {body ? <SpecMarkdown content={body} /> : null}
            {message.phase === 'merge' && message.mergeStatus === 'resolved' ? <Text className="text-xs text-indigo-500">{t('merge_resolution_ready')}</Text> : null}
            {docs.map(id => <DocumentCard key={id} id={id} onOpen={onDocOpen} conversationId={conversationId} turnBusy={turnBusy} />)}
            {cut ? <Text className="text-xs text-content-tertiary">{cut}</Text> : null}
          </View>
        )}
      </View>
    </View>
  );
}

function LiveRow({ turn, actor }: { turn: LiveTurn; actor: Actor | null }) {
  const { t } = useT();
  const status = turn.retry ? t('chat.retrying')
    : turn.tool ? `${t('chat.trace_tool')} ${turn.tool.toolName}${turn.tool.detail ? ` · ${turn.tool.detail}` : ''}`
    : turn.stage === 'prepare' ? t('chat.stage_prepare')
    : !turn.text ? t('chat.stage_model')
    : null;
  const docs = parseDocMarkers(turn.text);
  const body = docs.length ? stripDocMarkers(turn.text) : turn.text;
  return (
    <View className="flex-row items-start gap-2.5">
      <View className="h-6 w-6 items-center justify-center"><ActorAvatar actor={actor} size="sm" /></View>
      <View className="min-w-0 flex-1 pt-0.5">
        {turn.phase === 'merge' ? <Text className="mb-1 text-xs text-content-secondary">{t('merge_resolving')}</Text> : null}
        {turn.phase === 'plan_review' || turn.phase === 'implement_review' ? <Text className="mb-1 text-[11px] text-content-secondary">{t('build.review_in_progress')} · {actor?.displayName}</Text> : null}
        {body ? <SpecMarkdown content={body} /> : null}
        {status ? <Text accessibilityLiveRegion="polite" className="mt-1 animate-pulse text-xs text-content-tertiary" numberOfLines={1}>{status}</Text> : null}
      </View>
    </View>
  );
}

function StreamSkeleton() {
  return (
    <View className="gap-5 p-4" style={COLUMN}>
      {['w-2/3', 'w-1/2', 'w-3/4'].map(size => (
        <View key={size} className="flex-row items-start gap-2.5">
          <View className="h-6 w-6 animate-pulse rounded-full bg-surface-tertiary" />
          <View className={`h-4 animate-pulse rounded bg-surface-tertiary ${size}`} />
        </View>
      ))}
    </View>
  );
}

function useActorOf(todo: Todo) {
  const members = useStore(membersStore);
  const { session } = useStore(sessionStore);
  const fallbackAgent = findActor(members, assignedAgentId(todo.assignment, agentPhaseForTodo(todo.phase)));
  return useCallback((message: ChatMessage): Actor | null => (message.role === 'user'
    ? findActor(members, session?.esUserId)
    : findActor(members, message.agent?.agentId) ?? fallbackAgent), [members, session?.esUserId, fallbackAgent]);
}

// Module 1616 AiReviewIcon: a magnifier with a sparkle inside.
function AiReviewIcon({ size = 15 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="text-content-tertiary">
      <Circle cx="11" cy="11" r="7.5" />
      <Path d="M16.3 16.3 21 21" />
      <G transform="translate(4.4, 6.05) scale(0.55)">
        <Path d="M12 2l1.9 5.1L19 9l-5.1 1.9L12 16l-1.9-5.1L5 9l5.1-1.9z" fill="currentColor" stroke="none" />
      </G>
    </Svg>
  );
}

// The AI review request (module 1616): pick the reviewing agent, add an optional note, send
// {action:'review'}, pinned to the document visible when the dialog opens.
function AiReviewTrigger({ buildId, disabled, planDocId, changesDocId }: { buildId: string; disabled: boolean; planDocId?: string | null; changesDocId?: string | null }) {
  const { t } = useT();
  const members = useStore(membersStore);
  const agents = members.filter(row => row.memberType === 'agent' && row.actor).map(row => row.actor!);
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [agentId, setAgentId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const { teamId } = useStore(teamsStore); const { machines } = useMachines(teamId);
  const [machineId, setMachineId] = useState<string | null>(null);
  const [target, setTarget] = useState<{ planDocId?: string; changesDocId?: string }>({});
  const agent = agents.find(row => row.id === agentId) ?? null;
  const submit = async () => {
    if (!agentId) return;
    setOpen(false);
    try {
      await postBuildStep(buildId, { action: 'review', agentId, ...(machineId ? { machineId } : {}), note: note.trim() || undefined, ...target });
      setNote('');
    } catch (error) {
      toast.error(localizeApiError(t, error));
    }
  };
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={t('build.call_ai_review')} disabled={disabled} onPress={() => { setTarget({ ...(planDocId ? { planDocId } : {}), ...(changesDocId ? { changesDocId } : {}) }); setOpen(true); }} className={`h-8 w-8 items-center justify-center rounded-lg hover:bg-surface-hover ${disabled ? 'opacity-40' : ''}`}>
        <AiReviewIcon size={18} />
      </Pressable>
      {open ? (
        <Modal title={t(picking ? 'build.ai_review_pick_agent' : 'build.call_ai_review')} onClose={() => { setOpen(false); setPicking(false); }}>
          {picking ? (
            <PickList
              options={agents.map(row => ({ value: row.id, label: row.displayName, actor: row }))}
              selected={agentId}
              empty={t('todos.no_agents_in_team')}
              onSelect={value => { setAgentId(value); setPicking(false); }}
            />
          ) : (
            <View className="gap-3">
              <Pressable accessibilityRole="button" onPress={() => setPicking(true)} className="flex-row items-center gap-2.5 rounded-lg border border-line px-3 py-2.5 hover:bg-surface-hover">
                <ActorAvatar actor={agent} size="sm" />
                <Text className={`min-w-0 flex-1 text-sm ${agent ? 'text-content' : 'text-content-tertiary'}`} numberOfLines={1}>{agent?.displayName ?? t('build.ai_review_pick_agent')}</Text>
                <View className="text-content-dim"><Icon name="chevronRight" size={12} /></View>
              </Pressable>
              {machines?.length ? <View><Text className="text-xs text-content-tertiary">{t('todos.select_machine')}</Text><MachinePickList machines={machines} selectedMachineId={machineId} onSelect={setMachineId} /></View> : null}
              <View className="flex-row items-end gap-2 rounded-xl border border-line bg-surface-inset px-3 py-2">
                <TextInput
                  multiline
                  value={note}
                  onChangeText={setNote}
                  maxLength={800}
                  placeholder={t('build.ai_review_note_placeholder')}
                  accessibilityLabel={t('build.ai_review_note_placeholder')}
                  placeholderTextColor="rgb(var(--text-dim) / 1)"
                  className="max-h-48 min-h-[24px] min-w-0 flex-1 py-0.5 text-sm leading-5 text-content"
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('build.start_review')}
                  disabled={!agentId}
                  onPress={() => void submit()}
                  className={`ml-1.5 h-8 w-8 items-center justify-center rounded-lg ${agentId ? 'bg-indigo-500 active:bg-indigo-600' : 'bg-surface-tertiary'}`}
                >
                  <Icon name="arrowUp" size={14} className={agentId ? 'text-white' : 'text-content-dim'} />
                </Pressable>
              </View>
            </View>
          )}
        </Modal>
      ) : null}
    </>
  );
}

export function BuildConversation({ buildId, todo, onDocOpen }: { buildId: string; todo: Todo; onDocOpen?: (docId: string) => void }) {
  const { t } = useT();
  const build = useLiveBuild(buildId);
  const actorOf = useActorOf(todo);
  const onTurnEnd = useCallback(() => { void refreshBuild(buildId).catch(() => {}); }, [buildId]);
  const { messages, live, steerPending, sendSteer, retractSteer, submit, reload } = useConversation(null, buildId, { onTurnEnd });
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [stopAsk, setStopAsk] = useState(false);
  const [stopping, setStopping] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  // Feedback and steers carry attachments like a Chief message (paperclip, paste, drop).
  const inputRef = useRef<TextInput>(null);
  const { teamId: currentTeamId } = useStore(teamsStore);
  const teamId = (todo as { teamId?: string }).teamId ?? currentTeamId;
  const files = useComposerAttachments(teamId, inputRef);
  const members = useStore(membersStore);
  const turnAgent = findActor(members, assignedAgentId(todo.assignment, agentPhaseForTodo(todo.phase)));
  const imageSupport = useModelImageSupport(teamId, turnAgent as never);
  const phase = todo.phase;
  const busy = !!live || sending || phase === 'queued' || BUSY_PHASES.includes(phase);
  const side = revisionSideForPhase(phase);
  const showComposer = phase !== 'queued' && (busy || !!side);
  const gate = gateForPhase(phase);
  const canReview = (gate === 'confirm' && !!build?.planDocId) || (gate === 'review' && !!build?.changesDocId);
  const failedId = useMemo(() => (messages ? failedTurnId(messages) : null), [messages]);
  const failedMessage = messages?.find(message => message.id === failedId);
  const failedReview = failedMessage?.phase === 'plan_review' || failedMessage?.phase === 'implement_review';
  const retryEnabled = (phase === 'failed' || (failedReview && !!gate && !busy)) && !isBuildSuperseded(todo, buildId);
  const canSend = (!!draft.trim() || files.markers.length > 0) && !files.pending && !sending && (live ? true : !busy);
  const steerMode = !!live;
  // Checkpoint rewind (restore.ts; web entry:210325): owner-only in the original — the local user
  // owns every todo — at confirm/review/failed, never while a turn runs or once merged.
  const anchors = useMemo(() => restoreAnchors(buildId, build?.runs ?? []), [buildId, build?.runs]);
  const restorable = canRestoreInPhase(phase) && !busy && !build?.merged && !isBuildSuperseded(todo, buildId);
  const [restoreAsk, setRestoreAsk] = useState<ChatMessage | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const restoreTo = async (message: ChatMessage) => {
    setRestoreAsk(null); setRestoringId(message.id);
    const id = toast.loading(t('chat.restoring_toast'));
    try {
      const result = await restoreConversation(buildId, message.id);
      await Promise.all([reload(), refreshBuild(buildId).catch(() => {})]);
      if (result.restored) toast.success(t('chat.restored_toast'), { id }); else toast.error(t('chat.restore_failed'), { id });
      // The message sent there goes back into the composer (module 703 restorePrefill).
      if (message.role === 'user') { setDraft(String(message.content ?? '')); requestAnimationFrame(() => inputRef.current?.focus()); }
    } catch (error) { toast.error(localizeApiError(t, error), { id }); }
    finally { setRestoringId(null); }
  };
  const restoreControl = (message: ChatMessage): RestoreControl | undefined => {
    if (!anchors.has(message.id) || isBuildSuperseded(todo, buildId) || (!restorable && !busy)) return undefined;
    return { loading: restoringId === message.id, onPress: () => setRestoreAsk(message), blocked: build?.merged ? t('chat.restore_submitted') : busy ? t('chat.restore_blocked_busy') : undefined };
  };
  // Another window's rewind bumps historyEpoch: refetch the shortened history.
  const epoch = useRef(build?.historyEpoch);
  useEffect(() => { if (build?.historyEpoch !== undefined && epoch.current !== undefined && build.historyEpoch !== epoch.current) void reload(); epoch.current = build?.historyEpoch; }, [build?.historyEpoch, reload]);

  const send = async (interrupt = false) => {
    const content = files.compose(draft);
    if (!content || sending || files.pending || (!steerMode && busy)) return;
    setSending(true);
    scrollRef.current?.scrollToEnd({ animated: false });
    try {
      if (steerMode) {
        await sendSteer(content, interrupt);
      } else {
        const revision = side ?? 'implement';
        await submit(buildId, content, clientMessageId => postBuildStep(buildId, { action: 'revision', side: revision, feedback: content, clientMessageId }), {
          phase: revision === 'plan' ? 'plan_revision' : 'implement_revision',
        });
      }
      setDraft(''); files.clear();
    } catch (error) {
      toast.error(localizeApiError(t, error));
    } finally {
      setSending(false);
    }
  };

  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    try {
      await postBuildStep(buildId, { action: 'retry' });
    } catch (error) {
      toast.error(localizeApiError(t, error));
    } finally {
      setRetrying(false);
    }
  };

  const stop = (discard: boolean) => {
    setStopAsk(false);
    setStopping(true);
    const id = toast.loading(t('chat.stopping'));
    cancelBuildStep(buildId, { discard })
      .then(() => toast.success(t('chat.stopped_toast'), { id }))
      .catch(() => toast.error(t('chat.stop_failed'), { id }))
      .finally(() => setStopping(false));
  };

  if (messages === null) return <StreamSkeleton />;
  return (
    <View className="min-w-0 flex-1">
      {build?.queue ? <QueueNotice buildId={buildId} queue={build.queue} /> : null}
      {phase === 'failed' && !build?.runs?.length && build?.errorMessage ? <Text selectable className="mx-4 my-3 text-sm text-danger">{localizeApiError(t, new ApiError(409, build.errorMessage, {}))}</Text> : null}
      <ScrollView
        ref={scrollRef}
        className="flex-1"
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 16 }}
        onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
      >
        <View className="gap-5" style={COLUMN}>
          {messages.filter(message => message.id !== live?.id).map(message => (
            <MessageRow
              conversationId={buildId} turnBusy={busy}
              key={message.id}
              message={message}
              actorOf={actorOf}
              onDocOpen={onDocOpen}
              retry={retryEnabled && message.id === failedId ? { loading: retrying, onRetry: () => void retry() } : undefined}
              restore={restoreControl(message)}
            />
          ))}
          {live ? <LiveRow turn={live} actor={actorOf({ id: live.id, role: 'assistant', content: '', createdAt: live.createdAt, agent: live.agent, phase: live.phase })} /> : null}
        </View>
      </ScrollView>
      {showComposer ? (
        <View className="px-3 pb-3 pt-1" style={COLUMN}>
          <SteerQueue rows={steerPending} onRetract={messageId => void retractSteer(messageId).catch(error => toast.error(localizeApiError(t, error)))} />
          {files.hasImage && imageSupport.takes === false ? <ModelImageNotice model={imageSupport.label} agentId={turnAgent?.id} /> : null}
          <ComposerAttachments markers={files.markers} onRemove={files.remove} />
          <View className="flex-row items-end gap-2 rounded-xl border border-line bg-surface-inset px-3 py-2">
            {canReview && !steerMode ? <AiReviewTrigger buildId={buildId} disabled={busy} planDocId={build?.planDocId} changesDocId={build?.changesDocId} /> : null}
            <AttachButton onPress={files.pick} disabled={sending || (!steerMode && busy)} />
            <TextInput
              ref={inputRef}
              accessibilityLabel={t('build.request_changes')}
              multiline
              editable={!sending && (steerMode || !busy)}
              value={draft}
              onChangeText={setDraft}
              placeholder={t(steerMode ? 'chat.steer_placeholder' : 'build.request_changes')}
              placeholderTextColor="rgb(var(--text-dim) / 1)"
              className="max-h-48 min-h-[24px] min-w-0 flex-1 py-0.5 text-sm leading-5 text-content"
              onKeyPress={event => {
                const native = event.nativeEvent as unknown as { key: string; shiftKey?: boolean; isComposing?: boolean };
                if (native.key === 'Enter' && !native.shiftKey && !native.isComposing) {
                  event.preventDefault();
                  void send();
                }
              }}
            />
            {steerMode && live?.tool && canSend ? (
              <Pressable accessibilityRole="button" accessibilityLabel={t('chat.tool_interrupt')} onPress={() => void send(true)} className="mr-1.5 h-8 flex-row items-center gap-1 rounded-lg px-1.5 active:bg-surface-hover">
                <Icon name="stop" size={14} className="text-red-500" />
                <Text className="text-[11px] text-red-500">{t('chat.tool_interrupt')}</Text>
              </Pressable>
            ) : null}
            {busy && !sending ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('chat.stop')}
                disabled={stopping}
                onPress={() => setStopAsk(true)}
                className="mr-1.5 h-8 w-8 items-center justify-center rounded-lg active:bg-surface-hover"
              >
                <Icon name="stop" size={20} className="text-red-500" />
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('chat.send')}
              disabled={!canSend}
              onPress={() => void send()}
              className={`ml-1.5 h-8 w-8 items-center justify-center rounded-lg ${canSend ? 'bg-indigo-500 active:bg-indigo-600' : 'bg-surface-tertiary'}`}
            >
              <Icon name="arrowUp" size={14} className={canSend ? 'text-white' : 'text-content-dim'} />
            </Pressable>
          </View>
        </View>
      ) : null}
      {restoreAsk ? <ConfirmDialog danger title={t('chat.restore_here')} message={t('chat.restore_confirm_hint')} confirmText={t('chat.restore_confirm')} cancelText={t('common.cancel')} onConfirm={() => void restoreTo(restoreAsk)} onClose={() => setRestoreAsk(null)} /> : null}
      {stopAsk ? <StopConfirm title={t('chat.stop_confirm_title')} confirmText={t('chat.stop')} onConfirm={stop} onClose={() => setStopAsk(false)} allowDiscard={phase !== 'plan_reviewing' && phase !== 'implement_reviewing'} /> : null}
    </View>
  );
}

export function PastRunConversation({ buildId, runNumber, todo, onDocOpen }: { buildId: string; runNumber: number | null; todo: Todo; onDocOpen?: (docId: string) => void }) {
  const { t } = useT();
  const actorOf = useActorOf(todo);
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  useEffect(() => {
    let live = true;
    setMessages(null);
    api<MessagesResponse>(`/api/conversations/${encodeURIComponent(buildId)}/messages`)
      .then(data => { if (live) setMessages(data.messages); })
      .catch(() => { if (live) setMessages([]); });
    return () => { live = false; };
  }, [buildId]);
  if (messages === null) return <StreamSkeleton />;
  return (
    <View className="min-w-0 flex-1">
      <ScrollView className="flex-1" contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 16 }}>
        <View className="gap-5" style={COLUMN}>
          {messages.map(message => <MessageRow conversationId={buildId} key={message.id} message={message} actorOf={actorOf} onDocOpen={onDocOpen} />)}
        </View>
      </ScrollView>
      <View className="px-3 pb-3" style={COLUMN}>
        <View className="flex-row items-center justify-center gap-1.5 rounded-lg border border-line bg-surface-secondary px-3 py-2.5">
          <Icon name="history" size={13} className="text-content-tertiary" />
          <Text className="text-xs text-content-tertiary">{t('build.history_readonly', { n: runNumber ?? '…' })}</Text>
        </View>
      </View>
    </View>
  );
}
