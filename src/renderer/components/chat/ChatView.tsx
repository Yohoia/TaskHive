import { useSetup } from '../setup/SetupProvider';
import { ensureSetupReady, SetupRequiredError } from '../../lib/setup';
import { DocumentCard } from '../todo/DocumentCard';
import { parseDocMarkers, stripDocMarkers } from '../../lib/builds';
// The Chief conversation, after the original's ChiefConversation (entry module 1457). Header:
// the leading slot (drawer button on narrow windows), the Chief agent's avatar (opens Chief
// settings), the topic title, and the "…" menu (Chief settings, rename, copy link, delete).
// Body: the message stream in the reading column — user turns in the bubble, Chief turns as
// plain text, scrolled to the end — or, for a new or empty topic, the landing (goal cards /
// suggested prompts). The first send from "New topic" creates (or reuses) the thread, posts the
// step, then selects it. Replies stream from the conversation stream (lib/conversation) and run
// on the local executor with the Chief agent's model; errors are toasted via localizeApiError.
// Chief replies render their todo/project/doc markers as chips from the list's ChipRefs, and the
// turn's tool calls (the team tools of src/server/chiefTools.ts) in the trailer (TurnTrailer).
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { AgentAvatar } from '../team/AgentAvatar';
import type { AvatarActor } from '../../../../packages/core/src/avatar';
import { restoreConversation } from '../../lib/builds';
import { useStore } from '../../lib/store';
import {
  chiefStore, currentThreadIdOf, ensureThread, fetchChief, membersStore, projectsStore,
  selectThread, sessionStore, teamsStore, threadsStore, type ChatMessage, type ChiefResponse,
} from '../../lib/stores';
import { useConversation, type LiveTurn } from '../../lib/conversation';
import { SpecMarkdown } from '../todo/SpecMarkdown';
import { ChipsContext } from '../todo/RefChip';
import { LiveTrailer, TurnStatus } from './TurnTrailer';
import { useT } from '../../lib/i18n';
import { localizeApiError } from '../../lib/apiErrors';
import { threadLabel } from '../../lib/shell';
import { markThreadRead } from '../../lib/shell';
import { subscribeTeamEvents } from '../../lib/stores';
import { toast } from '../../lib/toast';
import { Button, ConfirmDialog } from '../ui';
import { Icon } from '../icons';
import { anchorBelow, openActionMenu } from '../ContextMenu';
import { ChiefEmptyState } from './ChiefEmptyState';
import { SteerQueue } from './SteerQueue';
import { MemoryNoticeLine, memoryNoticeOf } from '../memory/MemoryChangedNotice';
import { copyTopicLink, deleteTopic, renameTopic } from './topicActions';
import { useComposerAttachments, useModelImageSupport } from '../../lib/attachments';
import { AttachButton, ComposerAttachments, ModelImageNotice, UserBubbleBody } from '../attachments/Attachments';

const CHAT_COLUMN_MAX = 896;

export function useChiefData(): ChiefResponse | null {
  const { teamId } = useStore(teamsStore);
  const [data, setData] = useState<ChiefResponse | null>(null);
  // Chief settings live on another page; pick up changes when the workspace regains focus.
  useFocusEffect(useCallback(() => {
    if (!teamId) return;
    let live = true;
    void fetchChief(teamId).then(next => { if (live) setData(next); });
    return () => { live = false; };
  }, [teamId]));
  return data;
}

function useCurrentThread() {
  const threads = useStore(threadsStore);
  const { selected, threadsLoaded } = useStore(chiefStore);
  const id = currentThreadIdOf(threads, selected, threadsLoaded);
  return { id, thread: threads.find(thread => thread.id === id) ?? null, drafting: id === null };
}

function Face({ name, user, actor }: { name: string | null; user?: boolean; actor?: AvatarActor | null }) {
  return <AgentAvatar actor={actor ?? (name ? { displayName: name, type: user ? 'user' : 'agent' } : null)} size="md" />;
}

export function ChatHeader({ leading, toggleRoom, chief }: { leading?: ReactNode; toggleRoom?: boolean; chief: ChiefResponse | null }) {
  const { t } = useT();
  const router = useRouter();
  const { thread, drafting } = useCurrentThread();
  const agent = chief?.agentActor ?? null;
  const title = drafting ? t('chief.new_conversation') : threadLabel(t, thread);
  const openSettings = () => router.push({ pathname: '/chief/settings', params: { tab: 'agent' } });
  return (
    <View className="h-11 flex-row items-center gap-1.5 border-b border-line px-3">
      {leading}
      <Pressable accessibilityRole="button" accessibilityLabel={t('chief.settings')} onPress={openSettings} className="h-7 w-7 items-center justify-center rounded-md active:bg-surface-hover">
        <AgentAvatar actor={agent} size="sm" />
      </Pressable>
      <View className="min-w-0 shrink">
        <Text className={`shrink text-sm font-medium ${!drafting && !thread?.title ? 'text-content-tertiary' : 'text-content'}`} numberOfLines={1}>{title}</Text>
      </View>
      <View className="flex-1" />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('common.more')}
        onPress={event => openActionMenu({
          ...anchorBelow(event),
          title,
          items: [
            { label: t('chief.settings'), icon: 'settings', onPress: openSettings },
            ...(thread ? [
              { label: t('chief.rename_conversation'), icon: 'pencil' as const, onPress: () => renameTopic(thread) },
              { label: t('todos.copy_link'), icon: 'copy' as const, onPress: () => void copyTopicLink(thread) },
              { label: t('chief.delete_conversation'), icon: 'trash' as const, danger: true, onPress: () => void deleteTopic(thread) },
            ] : []),
          ],
        })}
        className="h-7 w-7 items-center justify-center rounded-md active:bg-surface-hover"
      >
        <Icon name="more" size={14} className="text-content-tertiary" />
      </Pressable>
      <View style={{ width: toggleRoom ? 28 : 0, marginLeft: toggleRoom ? 0 : thread ? -12 : -6 }} />
    </View>
  );
}

function MessageRow({ message, userName, agentName, conversationId, turnBusy, superseded, onRestore, actor }: { onRestore?: () => void; actor?: AvatarActor | null; message: ChatMessage; userName: string; agentName: string | null; conversationId: string; turnBusy?: boolean; superseded?: boolean }) {
  const { t } = useT();
  const text = String(message.content ?? '');
  // A chief turn that touched memory ends with the memory_changed notice (memory.ts).
  const memoryNotice = message.role === 'system' ? memoryNoticeOf(text) : null;
  if (message.automatic) return null;
  if (message.watchNotice) return <View className="gap-1 rounded-lg border border-line bg-surface-secondary p-3"><Text className="text-xs text-content-tertiary">{t('followup_notice')}</Text><SpecMarkdown content={text} /></View>;
  if (memoryNotice) return <View className="items-center"><MemoryNoticeLine notice={memoryNotice} /></View>;
  const user = message.role === 'user';
  const docs = user ? [] : parseDocMarkers(text);
  const body = docs.length ? stripDocMarkers(text) : text;
  return (
    <View className="flex-row items-start gap-2.5">
      <View className="h-6 w-6 items-center justify-center">
        <Face name={user ? userName : agentName} user={user} actor={actor} />
      </View>
      <View className="min-w-0 flex-1">
        {user ? (
          <View className="max-w-full self-start rounded-lg rounded-tl-sm bg-surface-secondary px-3 py-2">
            {message.origin === 'steer' ? <Text className="mb-1 text-[10px] font-medium text-content-tertiary">{t('chat.steer_bubble')}</Text> : null}
            <UserBubbleBody text={text} />
          </View>
        ) : message.isError ? (
          <View className="self-start rounded-lg border border-danger/30 bg-danger/5 px-3 py-2">
            <Text selectable className="text-sm leading-6 text-danger">{body || t('common.failed')}</Text>
          </View>
        ) : (
          <View className="pt-0.5">
            {body ? <SpecMarkdown content={body} /> : null}
            <View className="mt-1 flex-row items-center"><TurnStatus end={message as never} /></View>
          </View>
        )}
        {user && onRestore ? <Pressable accessibilityRole="button" accessibilityLabel={t('chat.restore_here')} disabled={turnBusy}
          onPress={onRestore} className={`mt-1 h-6 w-6 items-center justify-center rounded hover:bg-surface-hover ${turnBusy ? 'opacity-40' : ''}`}>
          <Icon name="restore" size={13} className="text-content-tertiary" />
        </Pressable> : null}
        {docs.map(id => <DocumentCard key={id} id={id} conversationId={conversationId} turnBusy={turnBusy} superseded={superseded} />)}
      </View>
    </View>
  );
}

// The in-flight Chief turn: streamed text, then the trailer (stage / retry status or the trace
// preview, with the turn's tool calls behind the chevron).
function LiveRow({ turn, agentName, actor }: { turn: LiveTurn; agentName: string | null; actor?: AvatarActor | null }) {
  const { t } = useT();
  const status = turn.retry ? t('chat.retrying')
    : turn.stage === 'prepare' ? t('chat.stage_prepare')
    : !turn.text && !turn.blocks.length ? t('chat.stage_model')
    : null;
  return (
    <View className="flex-row items-start gap-2.5">
      <View className="h-6 w-6 items-center justify-center"><Face name={agentName} actor={actor} /></View>
      <View className="min-w-0 flex-1 pt-0.5">
        {turn.text ? <SpecMarkdown content={turn.text} /> : null}
        <View className="mt-1"><LiveTrailer blocks={turn.blocks} startedAt={turn.createdAt} statusLabel={status} /></View>
      </View>
    </View>
  );
}

export function ChatView({ leading, toggleRoom, headerless }: { leading?: ReactNode; toggleRoom?: boolean; headerless?: boolean }) {
  const { t } = useT();
  const setup = useSetup();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const readingColumn = width >= 768;
  const { teamId } = useStore(teamsStore);
  const members = useStore(membersStore);
  const projects = useStore(projectsStore);
  const { session } = useStore(sessionStore);
  const chief = useChiefData();
  const { id: threadId, drafting } = useCurrentThread();
  useFocusEffect(useCallback(() => {
    if (!teamId || !threadId) return;
    const read = () => { if (document.visibilityState === 'visible') void markThreadRead(teamId, threadId).catch(() => undefined); };
    read(); window.addEventListener('focus', read);
    const unsubscribe = subscribeTeamEvents(event => { if (event.type === 'notification' && document.hasFocus()) read(); });
    return () => { window.removeEventListener('focus', read); unsubscribe(); };
  }, [teamId, threadId]));
  const { messages, chips, live, steerPending, restoreMessageIds, reload, send: sendTurn, sendSteer, retractSteer, stop } = useConversation(teamId, threadId);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [restoreAsk, setRestoreAsk] = useState<ChatMessage | null>(null);
  const [restoring, setRestoring] = useState(false);
  const inputRef = useRef<TextInput>(null);
  const scrollRef = useRef<ScrollView>(null);
  // Attachments (paperclip, paste, drop) ride with the typed text; markers join it on send.
  const files = useComposerAttachments(teamId, inputRef);
  const imageSupport = useModelImageSupport(teamId, chief?.agentActor ?? null);
  // The thread the first send just created keeps the composer's text.
  const adopted = useRef<string | null>(null);

  useEffect(() => {
    if (threadId && threadId === adopted.current) {
      adopted.current = null;
    } else {
      setDraft(''); files.clear();
    }
  }, [threadId]);

  const send = async (interrupt = false) => {
    const content = files.compose(draft);
    if (!teamId || !content || sending || restoring || files.pending) return;
    setSending(true);
    try {
      if (live && threadId) {
        await sendSteer(content, interrupt);
      } else {
        await ensureSetupReady('chief_send', teamId);
        const target = threadId ?? await ensureThread(teamId);
        await sendTurn(target, content);
        if (!threadId) {
          adopted.current = target;
          selectThread(target);
        }
      }
      setDraft(''); files.clear();
    } catch (error) {
      if (!(error instanceof SetupRequiredError)) toast.error(localizeApiError(t, error));
    } finally {
      setSending(false);
    }
  };

  const restoreTo = async (message: ChatMessage) => {
    if (!threadId || live || restoring) return;
    setRestoreAsk(null); setRestoring(true);
    const id = toast.loading(t('chat.restoring_toast'));
    try {
      const result = await restoreConversation(threadId, message.id);
      await reload();
      if (result.restored) toast.success(t('chat.restored_toast'), { id }); else toast.error(t('chat.restore_failed'), { id });
      setDraft(message.content); requestAnimationFrame(() => inputRef.current?.focus());
    } catch (error) { toast.error(localizeApiError(t, error), { id }); }
    finally { setRestoring(false); }
  };

  const userName = members.find(member => member.actorId === session?.esUserId)?.actor?.displayName ?? session?.user?.name ?? '';
  const agentName = chief?.agentActor?.displayName ?? null;
  const column = readingColumn ? { width: '100%' as const, maxWidth: CHAT_COLUMN_MAX, alignSelf: 'center' as const } : { width: '100%' as const };
  const running = !!live;
  const canSend = (!!draft.trim() || files.markers.length > 0) && !files.pending && !sending && !restoring;

  return (
    <View className="flex-1 bg-surface">
      {headerless ? <View className="h-11" /> : <ChatHeader leading={leading} toggleRoom={toggleRoom} chief={chief} />}
      <ScrollView
        ref={scrollRef}
        className="flex-1"
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 16 }}
        onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
      >
        <View style={column}>
          {!setup.status.loading && !setup.status.isComplete ? (
            <View className="mb-3 flex-row items-center gap-3 rounded-xl border border-line bg-surface-secondary p-3">
              <Text className="flex-1 text-xs leading-5 text-content-secondary">{t('setup.chief_hint')}</Text>
              <Button small onPress={() => setup.open('chief_hint')}>{t('setup.chief_hint_cta')}</Button>
            </View>
          ) : chief && !chief.chief.agent ? (
            // Second tier of the original's header (entry:178644): set up, but no agent bound.
            <View className="mb-3 flex-row items-center gap-3 rounded-xl border border-line bg-surface-secondary p-3">
              <Text className="flex-1 text-xs text-content-secondary">{t('chief.no_agent')}</Text>
              <Button small onPress={() => router.push({ pathname: '/chief/settings', params: { tab: 'agent' } })}>{t('app.settings_title')}</Button>
            </View>
          ) : null}
          {messages === null ? (
            <View className="gap-5 pt-2">
              {['w-2/3', 'w-1/2', 'w-3/4'].map(size => (
                <View key={size} className="flex-row items-start gap-2.5">
                  <View className="h-6 w-6 animate-pulse rounded-full bg-surface-tertiary" />
                  <View className={`h-4 animate-pulse rounded bg-surface-tertiary ${size}`} />
                </View>
              ))}
            </View>
          ) : messages.length === 0 && !live ? (
            <ChiefEmptyState
              projects={projects}
              members={members}
              onPick={text => { setDraft(text); inputRef.current?.focus(); }}
            />
          ) : (
            <ChipsContext.Provider value={chips}>
              <View className="gap-5">
                {messages.filter(message => message.id !== live?.id).map((message, index, shown) => <MessageRow conversationId={threadId!} turnBusy={!!live} key={message.id} message={message} actor={message.role === 'user' ? members.find(row => row.actorId === session?.esUserId)?.actor : members.find(row => row.actorId === message.agent?.agentId)?.actor ?? chief?.agentActor} onRestore={restoreMessageIds.includes(message.id) && !restoring ? () => setRestoreAsk(message) : undefined} userName={userName} agentName={agentName} superseded={shown.slice(index + 1).some(row => row.role === 'user')} />)}
                {live ? <LiveRow turn={live} agentName={agentName} actor={chief?.agentActor} /> : null}
              </View>
            </ChipsContext.Provider>
          )}
        </View>
      </ScrollView>

      <View className="px-3 pb-3 pt-1" style={column}>
        <SteerQueue rows={steerPending} onRetract={messageId => void retractSteer(messageId).catch(error => toast.error(localizeApiError(t, error)))} />
        {files.hasImage && imageSupport.takes === false ? <ModelImageNotice model={imageSupport.label} agentId={chief?.agentActor?.id} /> : null}
        <ComposerAttachments markers={files.markers} onRemove={files.remove} />
        <View className="flex-row items-end gap-2 rounded-xl border border-line bg-surface-inset px-3 py-2">
          <AttachButton onPress={files.pick} disabled={!teamId || sending} />
          <TextInput
            ref={inputRef}
            autoFocus={readingColumn && drafting}
            multiline
            value={draft}
            onChangeText={setDraft}
            placeholder={t(running ? 'chat.steer_placeholder' : 'chief.placeholder')}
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
          {running && live?.tool && canSend ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t('chat.tool_interrupt')} onPress={() => void send(true)} className="mr-1.5 h-8 flex-row items-center gap-1 rounded-lg px-1.5 active:bg-surface-hover">
              <Icon name="stop" size={14} className="text-red-500" />
              <Text className="text-[11px] text-red-500">{t('chat.tool_interrupt')}</Text>
            </Pressable>
          ) : null}
          {running ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('chat.stop')}
              onPress={() => void stop().catch(() => toast.error(t('chat.stop_failed')))}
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
      {restoreAsk ? <ConfirmDialog danger title={t('chat.restore_here')} message={t('chief_restore_hint')} confirmText={t('chat.restore_confirm')} cancelText={t('common.cancel')} onConfirm={() => void restoreTo(restoreAsk)} onClose={() => setRestoreAsk(null)} /> : null}
    </View>
  );
}
