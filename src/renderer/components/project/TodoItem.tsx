// One todo in the project list, as a row (original module 1510 TodoRow) or a card (1509 TodoCard),
// both on the shared shell of module 1143: a selection checkbox, inline tags (first two, +N; a
// tag toggles the tag filter), the card clock and the agent avatar with its phase dot.
import { Pressable, Text, View } from 'react-native';
import { ActorAvatar } from '../todo/ActorAvatar';
import { TagPill } from '../todo/Tags';
import { Icon } from '../icons';
import { PHASE_DOT, phaseColor } from '../../lib/phase';
import { absoluteTime, relativeTime } from '../../lib/relTime';
import { assignedAgentId, findActor, type TodosLayout } from '../../lib/todos';
import type { Member, Tag } from '../../lib/stores';
import { boardCardAt } from '../../../../packages/core/src/todoList';
import { PLAN_SIDE_TODO_PHASES, type Todo } from '../../../../packages/types/src/todo';

export interface TodoItemProps {
  todo: Todo;
  layout: TodosLayout;
  tags: Tag[];
  members: Member[];
  selected: boolean;
  selectionMode: boolean;
  onToggleSelect: (todoId: string) => void;
  onOpen: (todoId: string) => void;
  onToggleTagFilter: (tagId: string) => void;
}

function CheckboxGlyph({ checked }: { checked: boolean }) {
  return (
    <View className={`h-[18px] w-[18px] items-center justify-center rounded-[4px] border-[1.5px] ${checked ? 'border-accent bg-accent' : 'border-content-dim'}`}>
      {checked ? <Icon name="check" size={12} strokeWidth={2.5} color="#ffffff" /> : null}
    </View>
  );
}

function TodoTags({ todo, tags, onToggleTagFilter }: Pick<TodoItemProps, 'todo' | 'tags' | 'onToggleTagFilter'>) {
  const shown = todo.tagIds.slice(0, 2).map(id => tags.find(tag => tag.id === id)).filter((tag): tag is Tag => !!tag);
  const more = Math.max(0, todo.tagIds.length - 2);
  if (shown.length === 0 && more === 0) return null;
  return (
    <View className="flex flex-row items-center gap-1">
      {shown.map(tag => <TagPill key={tag.id} name={tag.name} color={tag.color} onPress={() => onToggleTagFilter(tag.id)} />)}
      {more > 0 ? (
        <View className="rounded-full bg-surface-tertiary px-1 py-0.5">
          <Text className="text-[10px] font-medium text-content-dim">+{more}</Text>
        </View>
      ) : null}
    </View>
  );
}

function BuildStatusIcon({ todo, members }: { todo: Todo; members: Member[] }) {
  const side = PLAN_SIDE_TODO_PHASES.has(todo.phase) ? 'plan' : 'build';
  const agent = findActor(members, assignedAgentId(todo.assignment, side));
  return (
    <View className="relative">
      <ActorAvatar actor={agent} size="sm" />
      <View className={`absolute -right-1.5 -top-1 h-3 w-3 rounded-full border-[1.5px] border-white dark:border-surface-secondary ${PHASE_DOT[phaseColor(todo.phase)]}`} />
    </View>
  );
}

function CardTimestamp({ todo }: { todo: Todo }) {
  const at = boardCardAt(todo);
  return (
    <Text className="text-[11px] tabular-nums text-content-dim" numberOfLines={1} accessibilityHint={absoluteTime(at)}>
      {relativeTime(at)}
    </Text>
  );
}

export function TodoItem({ todo, layout, tags, members, selected, selectionMode, onToggleSelect, onOpen, onToggleTagFilter }: TodoItemProps) {
  const shell = `border ${selected ? 'border-line bg-amber-500/[0.06] dark:bg-indigo-500/[0.08]' : 'border-line bg-white hover:bg-surface-secondary dark:bg-surface-secondary dark:hover:bg-surface-tertiary'}`;
  const check = (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: selected }} onPress={() => onToggleSelect(todo.id)} hitSlop={10} className="items-center justify-center">
      <CheckboxGlyph checked={selected} />
    </Pressable>
  );
  const open = () => (selectionMode ? onToggleSelect(todo.id) : onOpen(todo.id));
  if (layout === 'grid') {
    return (
      <Pressable accessibilityRole="button" onPress={open} onLongPress={() => !selectionMode && onToggleSelect(todo.id)} className={`${shell} h-full gap-1.5 rounded-lg px-3 py-2.5`}>
        <View className="flex flex-row items-center gap-1.5">
          {check}
          <View className="flex min-w-0 flex-1 flex-row"><TodoTags todo={todo} tags={tags} onToggleTagFilter={onToggleTagFilter} /></View>
          <Text className="text-[10px] tabular-nums text-content-tertiary">#{todo.seqNum}</Text>
        </View>
        <Text className="flex-1 text-sm font-medium leading-snug text-content" numberOfLines={2}>{todo.title}</Text>
        <View className="mt-0.5 flex flex-row items-center gap-2">
          <BuildStatusIcon todo={todo} members={members} />
          <CardTimestamp todo={todo} />
        </View>
      </Pressable>
    );
  }
  return (
    <Pressable accessibilityRole="button" onPress={open} onLongPress={() => !selectionMode && onToggleSelect(todo.id)} className={`${shell} flex flex-row items-center gap-2 rounded-md px-3 py-2`}>
      {check}
      <Text className="min-w-0 flex-1 text-sm font-medium text-content" numberOfLines={1}>{todo.title}</Text>
      <View className="flex flex-row items-center gap-2">
        <TodoTags todo={todo} tags={tags} onToggleTagFilter={onToggleTagFilter} />
        <CardTimestamp todo={todo} />
        <BuildStatusIcon todo={todo} members={members} />
      </View>
    </Pressable>
  );
}
