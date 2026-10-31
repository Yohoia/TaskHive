// One todo card on the board, after the original's ProgressCard + TodoItemShell (entry modules
// 1449/1143): "project avatar + name … holder · #seq", the two-line title, then the status icon
// (the agent's face with the phase badge) and the card time. Borderless on the column; hover
// brings the border and the elevated surface. Right-click / long press opens the card menu with
// the advance actions (the card's move, Done, interrupt) above edit, duplicate, copy link,
// close and delete. The card's one button follows module 1449: Start / Retry on the backlog,
// Confirm once the plan exists (Reply when the Build has none), Done in review — outlined when
// someone else holds the gate. Start, Done and interrupt open their dialogs on the board.
import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import Svg, { Circle, Path } from 'react-native-svg';
import type { Build, Todo, TodoPhase } from '../../../../packages/types/src/todo';
import { boardCardAt, isClosable, isCompletable, isDeletable } from '../../../../packages/core/src/todoList';
import { avatarInitial } from '../../../../packages/core/src/avatar';
import type { GateHolder } from '../../../../packages/core/src/progress';
import { api } from '../../lib/api';
import { ACTIVE_BUILD_PHASES, postBuildStep, useLiveBuild } from '../../lib/builds';
import { localizeApiError } from '../../lib/apiErrors';
import { tr, useT, type TKey } from '../../lib/i18n';
import { phaseColor, phaseDotClass, PHASE_DOT } from '../../lib/phase';
import { relativeTime } from '../../lib/relTime';
import { createStore } from '../../lib/store';
import { absoluteUrl, copyText, todoHref } from '../../lib/todos';
import { toast } from '../../lib/toast';
import type { Member, Project } from '../../lib/stores';
import { openActionMenu, type ActionItem } from '../ContextMenu';
import { ProjectAvatar } from '../ProjectAvatar';
import { Button } from '../ui';

// Other pages import the dot class from here; the definition lives in lib/phase.
export { phaseDotClass };

export function PhaseDot({ phase, className = '' }: { phase: TodoPhase; className?: string }) {
  return <View className={`h-2 w-2 rounded-full ${phaseDotClass(phase)} ${className}`} />;
}

// The 9px white glyphs of the phase badge (module 1143), drawn static.
const GLYPHS: Partial<Record<TodoPhase, string[]>> = {
  todo: ['M9 6.5 18.5 12 9 17.5 Z'],
  queued: ['M7 6.5h10', 'M7 17.5h10', 'M7 6.5 12 12 7 17.5', 'M17 6.5 12 12 17 17.5'],
  planning: ['M6.5 8.5h11', 'M6.5 12h11', 'M6.5 15.5h7'],
  building: ['M6.5 8.5h11', 'M6.5 12h11', 'M6.5 15.5h7'],
  confirm: ['M8.8 9.4c.3-1.4 1.6-2.4 3.1-2.2 1.3.15 2.4 1.3 2.4 2.6 0 1.9-2.3 2.2-2.3 3.7', 'M12 17h.01'],
  done: ['M6.5 8.5h11', 'M6.5 12h11', 'M6.5 15.5h7'],
  failed: ['M12 6.5v8', 'M12 18h.01'],
  closed: ['M7.5 7.5 16.5 16.5', 'M16.5 7.5 7.5 16.5'],
};
const REVIEW_PHASES: TodoPhase[] = ['review', 'plan_reviewing', 'implement_reviewing'];

function PhaseGlyph({ phase, prevPhase }: { phase: TodoPhase; prevPhase?: TodoPhase | null }) {
  const review = REVIEW_PHASES.includes(phase);
  const paths = phase === 'done' && prevPhase === 'review' ? ['M6.5 12.5 10.5 16.5 17.5 8'] : review ? ['M14 14 18.5 18.5'] : GLYPHS[phase] ?? GLYPHS.todo!;
  return (
    <Svg width={9} height={9} viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth={2.3} strokeLinecap="round" strokeLinejoin="round">
      {review ? <Circle cx="10.5" cy="10.5" r="4.5" /> : null}
      {paths.map(d => <Path key={d} d={d} />)}
    </Svg>
  );
}

function BuildStatusIcon({ todo, agentName }: { todo: Todo; agentName: string | null }) {
  return (
    <View>
      <View className="h-5 w-5 items-center justify-center rounded-full bg-surface-tertiary">
        {agentName ? <Text className="text-[9px] font-semibold text-content-secondary">{avatarInitial({ displayName: agentName }).toUpperCase()}</Text> : null}
      </View>
      <View className={`absolute -right-1.5 -top-1 h-3 w-3 items-center justify-center rounded-full border-[1.5px] border-white dark:border-surface-secondary ${PHASE_DOT[phaseColor(todo.phase)]}`}>
        <PhaseGlyph phase={todo.phase} prevPhase={todo.prevPhase} />
      </View>
    </View>
  );
}

// The delete confirmation the card menu asks for (rendered by the board).
export const pendingDeleteStore = createStore<Todo | null>(null);
// The start sheet, the Done confirmation and the interrupt confirmation (rendered by the board).
export const boardRunStore = createStore<{ kind: 'start' | 'complete' | 'interrupt'; todo: Todo } | null>(null);

async function confirmPlan(todo: Todo): Promise<void> {
  if (!todo.latestBuildId) return;
  try {
    await postBuildStep(todo.latestBuildId, { action: 'confirm' });
  } catch (error) {
    toast.error(localizeApiError(tr, error));
  }
}

interface CardAction { label: string; icon: ActionItem['icon']; outline?: boolean; onPress: () => void }

export async function deleteTodo(todo: Todo): Promise<void> {
  const id = toast.loading(tr('todos.deleting'));
  try {
    await api(`/api/todos/${encodeURIComponent(todo.id)}`, { method: 'DELETE' });
    toast.success(tr('todos.deleted_toast'), { id });
  } catch (error) {
    toast.error(localizeApiError(tr, error), { id });
  }
}

async function runTodoAction(path: string, body: unknown, pending: TKey | null, done: TKey): Promise<void> {
  const id = pending ? toast.loading(tr(pending)) : undefined;
  try {
    await api(path, { method: 'POST', body });
    toast.success(tr(done), id ? { id } : undefined);
  } catch (error) {
    toast.error(localizeApiError(tr, error), id ? { id } : undefined);
  }
}

function cardMenu(todo: Todo, open: () => void, move: CardAction | null, done: CardAction): ActionItem[] {
  const advance = todo.phase === 'done'
    ? { label: tr('build.reopen'), icon: 'chevronUp' as const, onPress: () => void runTodoAction(`/api/todos/${todo.id}/uncomplete`, undefined, null, 'chat.todo_reopened') }
    : move !== done ? move : null;
  return [
    ...(advance ? [{ label: advance.label, icon: advance.icon, section: 'advance', onPress: advance.onPress }] : []),
    ...(isCompletable(todo) ? [{ label: done.label, icon: done.icon, section: 'advance', onPress: done.onPress }] : []),
    ...(todo.latestBuildId && ACTIVE_BUILD_PHASES.includes(todo.phase)
      ? [{ label: tr('todos.interrupt'), icon: 'stop' as const, section: 'advance', onPress: () => boardRunStore.set({ kind: 'interrupt', todo }) }]
      : []),
    { label: tr('todo_panel.edit'), icon: 'pencil', section: 'task', onPress: open },
    {
      label: tr('todos.duplicate'), icon: 'duplicate', section: 'task',
      onPress: () => void runTodoAction(`/api/projects/${todo.projectId}/todos`, { title: todo.title, spec: todo.spec, tagIds: todo.tagIds.length > 0 ? todo.tagIds : undefined }, 'todos.duplicating', 'todos.duplicated_toast'),
    },
    { label: tr('todos.copy_link'), icon: 'copy', section: 'task', onPress: () => void copyText(absoluteUrl(todoHref(todo.id))).then(() => toast.success(tr('todos.link_copied'))) },
    ...(isClosable(todo)
      ? [{ label: tr('todo_panel.close'), icon: 'circleSlash' as const, section: 'end', onPress: () => void runTodoAction(`/api/todos/${todo.id}/close`, undefined, null, 'todos.closed_toast') }]
      : []),
    { label: tr('todos.delete'), icon: 'trash', danger: true, section: 'end', disabled: !isDeletable(todo), onPress: () => pendingDeleteStore.set(todo) },
  ];
}

export function ProgressCard({ todo, project, members, holder, build: shipped }: {
  todo: Todo; project?: Project; members: Member[]; holder?: GateHolder; build?: Build;
}) {
  const { t, locale } = useT();
  const router = useRouter();
  const agentId = todo.assignment?.build?.agentId ?? null;
  const agentName = members.find(member => member.actorId === agentId)?.actor?.displayName ?? todo.agent?.displayName ?? null;
  const ownerName = holder === 'others' ? members.find(member => member.actorId === todo.ownerId)?.actor?.displayName : undefined;
  const heldBy = holder === 'chief'
    ? t('inbox.held_by_chief')
    : holder === 'others' ? (ownerName ? t('inbox.held_by_others', { name: ownerName }) : t('inbox.held_by_others_unknown')) : null;
  const open = () => router.push(`/todo/${todo.id}`);
  // Confirm needs the plan: null while the Build is still unknown, false when it has none.
  const fetched = useLiveBuild(!shipped && todo.phase === 'confirm' ? todo.latestBuildId : null);
  const build = shipped ?? fetched ?? undefined;
  const planReady = todo.phase !== 'confirm' || (build ? !!build.planDocId : null);
  const done: CardAction = { label: t('build.done'), icon: 'check', onPress: () => boardRunStore.set({ kind: 'complete', todo }) };
  const move: CardAction | null = todo.phase === 'todo'
    ? { label: t('todos.start'), icon: 'play', onPress: () => boardRunStore.set({ kind: 'start', todo }) }
    : todo.phase === 'failed'
      ? { label: t('inbox.card_retry'), icon: 'sync', onPress: () => boardRunStore.set({ kind: 'start', todo }) }
      : todo.phase === 'confirm'
        ? planReady
          ? { label: t('inbox.card_confirm'), icon: 'check', onPress: () => void confirmPlan(todo) }
          : planReady === false ? { label: t('inbox.card_reply'), icon: 'messages', outline: true, onPress: open } : null
        : todo.phase === 'review' ? done : null;
  const menu = (at: { x: number; y: number }) => openActionMenu({ ...at, title: `#${todo.seqNum} ${todo.title}`, width: 240, items: cardMenu(todo, open, move, done) });
  const at = boardCardAt(todo);
  return (
    <Pressable
      {...({ onContextMenu: (event: { preventDefault: () => void; clientX: number; clientY: number }) => { event.preventDefault(); menu({ x: event.clientX, y: event.clientY }); } } as object)}
      accessibilityRole="button"
      onPress={open}
      onLongPress={event => menu({ x: event.nativeEvent.pageX, y: event.nativeEvent.pageY })}
      className="gap-1.5 rounded-lg border border-transparent bg-card px-3 py-2.5 hover:border-line hover:bg-surface-elevated active:border-line active:bg-surface-elevated"
    >
      <View className="flex-row items-center gap-1.5">
        <View className="min-w-0 flex-1 flex-row">
          {project ? (
            <Pressable accessibilityRole="link" onPress={() => router.push(`/project/${project.id}`)} className="shrink flex-row items-center gap-1.5">
              <ProjectAvatar name={project.name} iconUrl={project.iconUrl} size={14} rounded={3} />
              <Text className="shrink text-[11px] text-content-tertiary hover:text-content-secondary" numberOfLines={1}>{project.name}</Text>
            </Pressable>
          ) : null}
        </View>
        {heldBy ? <Text className="shrink-0 text-[10px] text-content-dim" numberOfLines={1}>{heldBy}</Text> : null}
        <Text className="text-[10px] tabular-nums text-content-tertiary">#{todo.seqNum}</Text>
      </View>
      <Text className="text-sm font-medium leading-snug text-content" numberOfLines={2}>{todo.title}</Text>
      <View className="mt-0.5 min-h-[26px] flex-row items-center gap-2">
        <BuildStatusIcon todo={todo} agentName={agentName} />
        <Text className="text-[11px] tabular-nums text-content-dim" numberOfLines={1}>{relativeTime(at, locale)}</Text>
        <View className="flex-1" />
        {move ? <Button small variant={move.outline || heldBy ? 'secondary' : 'primary'} onPress={move.onPress}>{move.label}</Button> : null}
      </View>
    </Pressable>
  );
}

// The skeleton card shown while the board loads.
export function SkeletonCard({ titleWidth }: { titleWidth: string }) {
  return (
    <View className="gap-1.5 rounded-lg border border-transparent bg-card px-3 py-2.5">
      <View className="flex-row items-center gap-1.5">
        <View className="h-3.5 w-3.5 animate-pulse rounded-[3px] bg-surface-tertiary" />
        <View className="h-2.5 w-20 animate-pulse rounded bg-surface-tertiary" />
        <View className="flex-1" />
        <View className="h-2.5 w-6 animate-pulse rounded bg-surface-tertiary" />
        <View className="h-3.5 w-3.5 animate-pulse rounded bg-surface-tertiary" />
      </View>
      <View>
        <View className="h-[19px] justify-center"><View className="h-3.5 w-full animate-pulse rounded bg-surface-tertiary" /></View>
        <View className="h-[19px] justify-center"><View className={`h-3.5 animate-pulse rounded bg-surface-tertiary ${titleWidth}`} /></View>
      </View>
      <View className="mt-0.5 min-h-[26px] flex-row items-center gap-2">
        <View className="h-5 w-5 animate-pulse rounded-full bg-surface-tertiary" />
        <View className="h-2.5 w-10 animate-pulse rounded bg-surface-tertiary" />
      </View>
    </View>
  );
}
