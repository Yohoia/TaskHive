// The chief's agent card, compaction-model row and pickers, after the original's ChiefSettings
// agent tab (web-beautified entry module 1392, the card `te`, AgentPickerModal from 1081 and the
// machine picker): agent → runtime → model → warning → thinking → machine.
import { Pressable, Text, View } from 'react-native';
import { Modal } from '../ui';
import { Icon } from '../icons';
import { AgentAvatar, ListCard, ListRow, RowSelect } from './parts';
import { thinkingLabel, thinkingSelectOptions, useT, type TKey } from '../../lib/i18n';
import { resolveThinkingLevel } from '../../lib/thinking';
import { findModel, isModelRetired, isModelUnavailable, isSmallModel, modelKey, modelOption, type MachineRow, type ModelRef } from '../../lib/chief';
import type { AgentActor, TeamModel } from '../../lib/stores';
import { externalRuntimeOf, runtimeCatalog, runtimeIdOf, runtimeLabel, runtimeNoteKey, type RuntimeId } from '../../lib/runtimes';
import { RuntimePicker } from '../runtime/RuntimePicker';

export { runtimeLabel } from '../../lib/runtimes';

export function ChiefAgentCard({ actor, models, thinkingLevel, levels, isAdmin, rosterReady, machines, machineId, onOpenPicker, onRuntimeChange, onModelChange, onThinkingChange, onPickMachine }: {
  actor: AgentActor | null; models: TeamModel[] | null; thinkingLevel: string; levels: string[] | null;
  isAdmin: boolean; rosterReady: boolean; machines: MachineRow[]; machineId: string | null;
  onOpenPicker: () => void; onRuntimeChange: (runtime: RuntimeId) => void; onModelChange: (provider: string, modelId: string) => void;
  onThinkingChange: (level: string) => void; onPickMachine: () => void;
}) {
  const { t } = useT();
  const loading = levels === null || !rosterReady;
  const supported = levels ?? [];
  // `models` is the team (pi) catalog; an external runtime lists what its CLI reported.
  const external = externalRuntimeOf(actor);
  const catalog = runtimeCatalog(runtimeIdOf(actor), models, machines);
  const key = actor ? modelKey(actor) : '';
  const label = findModel(catalog, actor)?.label ?? actor?.modelId ?? '—';
  // Retired/unconfigured come from the pi catalog; an external model's availability is a machine
  // reading, checked when a turn starts (runtime_model_unavailable).
  const dangling = !external && isModelUnavailable(catalog, actor);
  const warning: TKey | null = dangling
    ? isModelRetired(catalog, actor) ? 'agent_modal.model_retired' : 'agent_modal.model_unconfigured'
    : isSmallModel(actor?.modelId) ? 'chief.agent_model_small' : null;
  const showThinking = !!actor && (loading || supported.length > 1);
  const showMachine = machines.length >= 2 || !!machineId;
  const machine = machineId ? machines.find(row => row.id === machineId) ?? null : null;
  const placeholder = <View className="h-5 w-28 rounded-md bg-surface-tertiary" />;

  return (
    <ListCard>
      <ListRow onPress={onOpenPicker}>
        <AgentAvatar actor={actor} />
        <View className="min-w-0 flex-1">
          <Text className={`text-sm font-medium ${actor ? 'text-content' : 'text-content-tertiary'}`} numberOfLines={1}>
            {actor?.displayName ?? t('chief.agent_none')}
          </Text>
        </View>
        <Icon name="chevronRight" size={13} />
      </ListRow>
      {actor ? (
        <ListRow className="justify-between">
          <Text className="shrink-0 text-sm font-medium text-content">{t('create_agent.runtime_label')}</Text>
          {!rosterReady ? placeholder : isAdmin ? <RuntimePicker value={actor.runtime} machines={machines} onChange={onRuntimeChange} /> : <Text className="text-xs text-content-tertiary">{runtimeLabel(t, actor.runtime)}</Text>}
        </ListRow>
      ) : null}
      {actor && external ? (
        <ListRow className="items-start bg-surface-secondary">
          <Text className="flex-1 text-[11px] leading-4 text-content-dim">{t(runtimeNoteKey(external))}</Text>
        </ListRow>
      ) : null}
      {actor ? (
        <ListRow className="justify-between">
          <Text className="shrink-0 text-sm font-medium text-content">{t('fields.model')}</Text>
          {loading ? placeholder : isAdmin && catalog.length > 0 ? (
            <RowSelect
              value={key}
              options={catalog.map(modelOption)}
              placeholder={label}
              onChange={value => {
                const next = catalog.find(model => modelOption(model).value === value);
                const nextId = next?.modelId ?? next?.id;
                if (next?.provider && nextId && (next.provider !== actor.provider || nextId !== actor.modelId)) onModelChange(next.provider, nextId);
              }}
            />
          ) : (
            <Text className="text-xs text-content-tertiary">{label}</Text>
          )}
        </ListRow>
      ) : null}
      {warning ? (
        <ListRow className="items-start">
          <Text className="flex-1 text-[11px] leading-4 text-amber-500">{t(warning, { model: dangling && actor?.provider ? key : label })}</Text>
        </ListRow>
      ) : null}
      {showThinking ? (
        <ListRow className="justify-between">
          <Text className="shrink-0 text-sm font-medium text-content">{t('fields.thinking')}</Text>
          {loading ? placeholder : isAdmin && supported.length > 1 ? (
            <RowSelect
              value={resolveThinkingLevel(thinkingLevel, supported)}
              options={thinkingSelectOptions(t, supported)}
              onChange={value => { if (value !== resolveThinkingLevel(thinkingLevel, supported)) onThinkingChange(value); }}
            />
          ) : (
            <Text className="text-xs text-content-tertiary">{thinkingLabel(t, resolveThinkingLevel(thinkingLevel, supported) || null)}</Text>
          )}
        </ListRow>
      ) : null}
      {showMachine ? (
        <ListRow onPress={onPickMachine} className="justify-between">
          <Text className="shrink-0 text-sm font-medium text-content">{t('chief.machine')}</Text>
          <View className="flex min-w-0 flex-row items-center gap-2">
            {machine ? <View className={`h-2 w-2 rounded-full ${machine.isOnline ? 'bg-green-500' : 'bg-gray-400'}`} /> : null}
            <Text className="text-xs text-content-tertiary" numberOfLines={1}>{machine?.name ?? (machineId || t('todos.machine_auto'))}</Text>
            <Icon name="chevronRight" size={13} />
          </View>
        </ListRow>
      ) : null}
    </ListCard>
  );
}

// Compaction model: admins pick from the team catalog, everyone else reads the current choice.
export function CompactionModelCard({ value, models, isAdmin, onChange }: {
  value: ModelRef | null; models: TeamModel[] | null; isAdmin: boolean; onChange: (next: ModelRef | null) => void;
}) {
  const { t } = useT();
  const catalog = models ?? [];
  const current = value ? modelKey(value) : '';
  const fallback = t('chief.compaction_model_default');
  return (
    <ListCard>
      <ListRow className="justify-between">
        <View className="min-w-0 flex-1">
          <Text className="text-sm font-medium text-content">{t('chief.compaction_model')}</Text>
          <Text className="mt-0.5 text-xs text-content-secondary">{t('chief.compaction_model_hint')}</Text>
        </View>
        {isAdmin && catalog.length > 0 ? (
          <RowSelect
            value={current}
            options={[{ value: '', label: fallback }, ...catalog.map(modelOption)]}
            onChange={next => {
              if (next === current) return;
              const model = catalog.find(row => modelOption(row).value === next);
              const modelId = model?.modelId ?? model?.id;
              onChange(model?.provider && modelId ? { provider: model.provider, modelId } : null);
            }}
          />
        ) : (
          <Text className="text-xs text-content-tertiary" numberOfLines={1}>
            {value ? findModel(catalog, value)?.label ?? value.modelId : fallback}
          </Text>
        )}
      </ListRow>
    </ListCard>
  );
}

// The agent grid of the original's AgentPickList: two columns, the current pick ringed and
// checked, agents whose model is gone sorted last and dimmed. An optional "unassigned" tile leads.
export function AgentPickList({ agents, models, selectedAgentId, unassignedLabel, onSelect }: {
  agents: AgentActor[]; models: TeamModel[]; selectedAgentId: string | null; unassignedLabel?: string; onSelect: (agentId: string | null) => void;
}) {
  const { t } = useT();
  const dangling = (agent: AgentActor) => !!agent.locked || isModelUnavailable(models, agent);
  const sorted = [...agents].sort((a, b) => Number(dangling(a)) - Number(dangling(b)));
  const tile = (id: string | null, label: string, actor: AgentActor | null) => {
    const selected = id === selectedAgentId;
    const isDangling = !!actor && dangling(actor);
    const detail = actor?.locked ? t('team.agent_locked')
      : isDangling ? t(isModelRetired(models, actor) ? 'team.agent_model_retired' : 'team.agent_model_unconfigured')
      : actor?.modelId ?? '';
    return (
      <View key={id ?? '__none'} className="w-1/2 p-1">
        <Pressable
          accessibilityRole="button"
          onPress={() => onSelect(id)}
          className={`flex h-12 flex-row items-center gap-2 rounded-lg border px-2.5 ${selected ? 'border-indigo-500/60 bg-indigo-500/5' : 'border-line bg-surface hover:border-line-strong hover:bg-surface-hover'}`}
        >
          <AgentAvatar actor={actor} size="md" />
          <View className="min-w-0 flex-1">
            <Text className={`text-[13px] ${actor ? 'font-medium text-content' : 'text-content-secondary'} ${isDangling ? 'opacity-60' : ''}`} numberOfLines={1}>{label}</Text>
            {actor && detail ? (
              <Text className={`mt-0.5 text-[11px] ${isDangling ? 'text-amber-500' : 'text-content-tertiary'}`} numberOfLines={1}>{detail}</Text>
            ) : null}
          </View>
          {selected ? (
            <View className="h-4 w-4 items-center justify-center rounded-full bg-indigo-500"><Icon name="check" size={10} color="#ffffff" /></View>
          ) : null}
        </Pressable>
      </View>
    );
  };
  return (
    <View className="-m-1 flex flex-row flex-wrap">
      {unassignedLabel !== undefined ? tile(null, unassignedLabel, null) : null}
      {sorted.map(agent => tile(agent.id, agent.displayName, agent))}
      {sorted.length === 0 && unassignedLabel === undefined ? (
        <Text className="w-full px-2.5 py-5 text-center text-xs text-content-tertiary">{t('todos.no_agents_in_team')}</Text>
      ) : null}
    </View>
  );
}

export function AgentPickerModal({ title, agents, models, selectedAgentId, onSelect, onClose }: {
  title: string; agents: AgentActor[]; models: TeamModel[]; selectedAgentId: string | null;
  onSelect: (agentId: string) => void; onClose: () => void;
}) {
  return (
    <Modal title={title} onClose={onClose}>
      <AgentPickList
        agents={agents}
        models={models}
        selectedAgentId={selectedAgentId}
        onSelect={id => { onClose(); if (id) onSelect(id); }}
      />
    </Modal>
  );
}

// Auto plus the enrolled local worker; unavailable workers cannot be chosen.
export function MachinePickList({ machines, selectedMachineId, onSelect }: {
  machines: MachineRow[]; selectedMachineId: string | null; onSelect: (machineId: string | null) => void;
}) {
  const { t } = useT();
  const row = (id: string | null, label: string, online?: boolean, disabled = false) => (
    <Pressable
      key={id ?? '__auto'}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      onPress={() => onSelect(id)}
      className={`flex flex-row items-center gap-2.5 border-b border-line px-1 py-3 ${disabled ? 'opacity-40' : ''} ${id === selectedMachineId ? 'bg-indigo-500/10' : 'hover:bg-surface-hover'}`}
    >
      {id ? <View className={`h-2 w-2 rounded-full ${online ? 'bg-green-500' : 'bg-gray-400'}`} /> : null}
      <Text className={`min-w-0 flex-1 text-sm font-medium ${id === selectedMachineId ? 'text-indigo-500' : 'text-content'}`} numberOfLines={1}>{label}</Text>
      {id === selectedMachineId ? <Icon name="check" size={14} /> : null}
    </Pressable>
  );
  return (
    <View>
      {row(null, t('todos.machine_auto'))}
      {machines.map(machine => row(machine.id, machine.name, machine.isOnline, !machine.isOnline || !machine.buildEnabled))}
      {selectedMachineId && !machines.some(machine => machine.id === selectedMachineId) ? row(selectedMachineId, selectedMachineId) : null}
      {machines.length === 0 ? <Text className="px-1 py-4 text-center text-xs text-content-dim">{t('machine_empty')}</Text> : null}
    </View>
  );
}
