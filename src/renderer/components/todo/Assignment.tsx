// Owner / plan agent / build agent of a todo (original module 1619: AssignmentSummary and
// AssignmentModal, with the owner and agent pick lists of modules 1512/1081). Picking writes
// PATCH {ownerId} or PATCH {assignment}; the server validates both.
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Modal } from '../ui';
import { Icon } from '../icons';
import { ActorAvatar } from './ActorAvatar';
import { useT } from '../../lib/i18n';
import type { Actor } from '../../lib/stores';
import type { OwnerOption } from '../../lib/todos';
import type { AgentAssignment, Todo } from '../../../../packages/types/src/todo';
import { actorName } from '../../../../packages/core/src/avatar';

export interface AgentActors { plan: Actor | null; build: Actor | null }
type Slot = 'owner' | 'plan' | 'build';

export function AssignmentSummary({ ownerActor, agentActors, withPlan, onPress }: {
  ownerActor: Actor | null; agentActors: AgentActors; withPlan: boolean; onPress: () => void;
}) {
  const { t } = useT();
  const rows = [
    { label: t('todos.owner'), actor: ownerActor },
    ...(withPlan ? [{ label: t('todos.plan_agent'), actor: agentActors.plan }] : []),
    { label: t('todos.build_agent'), actor: agentActors.build },
  ];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('todos.edit_assignment')}
      onPress={onPress}
      className="-mx-1.5 flex flex-row flex-wrap items-center gap-x-3 gap-y-1 self-start rounded-md px-1.5 py-1 hover:bg-surface-hover"
    >
      {rows.map(row => (
        <View key={row.label} className="flex min-w-0 flex-row items-center gap-1">
          <Text className="text-[11px] text-content-tertiary">{row.label}</Text>
          <ActorAvatar actor={row.actor} size="xs" />
          <Text className="text-[11px] text-content-secondary" numberOfLines={1}>{(row.actor && actorName(row.actor)) || '—'}</Text>
        </View>
      ))}
      <View className="text-content-dim"><Icon name="chevronRight" size={10} /></View>
    </Pressable>
  );
}

function SlotRow({ label, actor, onPress, last }: { label: string; actor: Actor | null; onPress: () => void; last?: boolean }) {
  return (
    <Pressable onPress={onPress} className={`flex flex-row items-center gap-2.5 px-1 py-3 hover:bg-surface-hover ${last ? '' : 'border-b border-line'}`}>
      <ActorAvatar actor={actor} size="sm" />
      <View className="min-w-0 flex-1">
        <Text className="text-[11px] text-content-tertiary">{label}</Text>
        <Text className="text-sm text-content" numberOfLines={1}>{(actor && actorName(actor)) || '—'}</Text>
      </View>
      <View className="text-content-dim"><Icon name="chevronRight" size={12} /></View>
    </Pressable>
  );
}

export function PickList({ options, selected, onSelect, empty }: {
  options: { value: string; label: string; actor: Actor | null; subtitle?: string }[];
  selected: string | null | undefined; onSelect: (value: string) => void; empty: string;
}) {
  const { t } = useT();
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const rows = needle
    ? options.filter(option => [option.label, option.subtitle, option.value].filter(Boolean).join(' ').toLowerCase().includes(needle))
    : options;
  return (
    <View>
      <TextInput
        value={query}
        onChangeText={setQuery}
        autoFocus
        placeholder={t('common.search')}
        placeholderTextColor="rgb(var(--text-dim) / 1)"
        className="mb-2 rounded-md border border-line bg-surface-inset px-3 py-1.5 text-sm text-content"
      />
      <ScrollView className="max-h-80">
        {rows.map(option => {
          const on = option.value === selected;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="button"
              onPress={() => onSelect(option.value)}
              className={`flex flex-row items-center gap-2.5 border-b border-line px-1 py-3 hover:bg-surface-hover ${on ? 'bg-indigo-500/10' : ''}`}
            >
              <ActorAvatar actor={option.actor} size="sm" />
              <View className="min-w-0 flex-1">
                <Text className={`text-sm font-medium ${on ? 'text-indigo-500' : 'text-content'}`} numberOfLines={1}>{option.label}</Text>
                {option.subtitle ? <Text className="mt-0.5 text-[11px] text-content-secondary" numberOfLines={1}>{option.subtitle}</Text> : null}
              </View>
              {on ? <View className="text-indigo-500"><Icon name="check" size={14} /></View> : null}
            </Pressable>
          );
        })}
        {rows.length === 0 ? <Text className="px-4 py-6 text-center text-xs text-content-tertiary">{options.length ? t('common.no_results') : empty}</Text> : null}
      </ScrollView>
    </View>
  );
}

export function AssignmentModal({ visible, onClose, todo, ownerActor, agentActors, owners, agents, withPlan, onPatchTodo }: {
  visible: boolean; onClose: () => void; todo: Todo; ownerActor: Actor | null; agentActors: AgentActors;
  owners: OwnerOption[]; agents: Actor[]; withPlan: boolean; onPatchTodo: (patch: Record<string, unknown>) => void;
}) {
  const { t } = useT();
  const [slot, setSlot] = useState<Slot | null>(null);
  useEffect(() => { if (!visible) setSlot(null); }, [visible]);
  if (!visible) return null;
  const title = t(slot === 'owner' ? 'todos.owner' : slot === 'plan' ? 'todos.plan_agent' : slot === 'build' ? 'todos.build_agent' : 'todos.edit_assignment');
  const pickAgent = (agentId: string) => {
    const current = todo.assignment;
    const next: AgentAssignment = slot === 'plan'
      ? { build: current?.build ?? { agentId }, plan: current?.plan?.agentId === agentId ? current.plan : { agentId } }
      : { ...(current ?? {}), build: current?.build?.agentId === agentId ? current.build : { agentId } };
    onPatchTodo({ assignment: next });
    setSlot(null);
  };
  return (
    <Modal title={title} onClose={onClose}>
      {slot ? (
        <Pressable accessibilityRole="button" onPress={() => setSlot(null)} className="mb-2 flex flex-row items-center gap-1 self-start">
          <View className="rotate-180 text-content-tertiary"><Icon name="chevronRight" size={12} /></View>
          <Text className="text-xs text-content-tertiary">{t('todos.edit_assignment')}</Text>
        </Pressable>
      ) : null}
      {slot === null ? (
        <View>
          <SlotRow label={t('todos.owner')} actor={ownerActor} onPress={() => setSlot('owner')} />
          {withPlan ? <SlotRow label={t('todos.plan_agent')} actor={agentActors.plan} onPress={() => setSlot('plan')} /> : null}
          <SlotRow label={t('todos.build_agent')} actor={agentActors.build} onPress={() => setSlot('build')} last />
        </View>
      ) : slot === 'owner' ? (
        <PickList options={owners} selected={todo.ownerId} empty={t('common.no_results')} onSelect={value => { onPatchTodo({ ownerId: value }); setSlot(null); }} />
      ) : (
        <PickList
          options={agents.map(agent => ({ value: agent.id, label: agent.displayName, actor: agent }))}
          selected={slot === 'plan' ? (todo.assignment?.plan ?? todo.assignment?.build)?.agentId : todo.assignment?.build?.agentId}
          empty={t('todos.no_agents_in_team')}
          onSelect={pickAgent}
        />
      )}
    </Modal>
  );
}
