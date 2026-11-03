import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { agentWithPreset, MAX_AGENT_RUN_PRESETS, type AgentRunPreset, type RunConfig } from '../../../../packages/core/src/runConfig';
import type { AgentSelection } from '../../../../packages/types/src/todo';
import type { MachinePublic } from '../../../../packages/types/src/machine';
import type { AgentActor, TeamModel } from '../../lib/stores';
import { allRuntimeModels, externalRuntimeOf, runtimeCatalog, runtimeIdOf, runtimeLabel, type RuntimeId } from '../../lib/runtimes';
import { thinkingLevelsFor } from '../../lib/thinking';
import { thinkingSelectOptions, useT } from '../../lib/i18n';
import { Button, ConfirmDialog, Modal, Select } from '../ui';
import { RuntimePicker } from './RuntimePicker';

export function machinesForConfig(machines: readonly MachinePublic[], config: RunConfig | null): MachinePublic[] {
  const runtime = externalRuntimeOf(config);
  return machines.filter(machine => machine.buildEnabled && (!runtime || (machine.runtimes?.includes(runtime) && !machine.disabledRuntimes?.includes(runtime) && machine.runtimeUsage?.[runtime]?.status !== 'signed_out' && (!config?.modelId || !!machine.runtimeUsage?.[runtime]?.models.some(model => model.id === config.modelId)))));
}
export function runConfigLabel(config: RunConfig): string { return [config.runtime || 'pi', config.modelId, config.thinkingLevel].filter(Boolean).join(' · '); }

export function RunSelection({ agent, selection, models, machines, disabled, onChange }: {
  agent: AgentActor; selection?: AgentSelection; models: TeamModel[] | null; machines: MachinePublic[] | null; disabled?: boolean;
  onChange: (patch: { presetId?: string | null; thinkingLevel?: string | null }) => void;
}) {
  const { t } = useT();
  const configured = agentWithPreset(agent, selection?.presetId);
  const levels = thinkingLevelsFor(allRuntimeModels(models, machines), configured) ?? [];
  const presetId = agent.runPresets?.some(row => row.id === selection?.presetId) ? selection!.presetId! : '';
  const choices = [{ value: '', label: `${t('thinking.default')} · ${runConfigLabel(agent)}` }, ...(agent.runPresets ?? []).map(preset => ({ value: preset.id, label: runConfigLabel(preset) }))];
  // Original AgentSlotCard uses inline choices. They grow the scroll content and
  // cannot be covered by following rows or clipped below the modal's viewport.
  const chips = (options: { value: string; label: string }[], value: string, onPick: (next: string) => void) => <View className="flex-row flex-wrap gap-1.5">
    {options.map(option => <Pressable key={option.value || '__default'} accessibilityRole="button" aria-pressed={option.value === value} accessibilityState={{ selected: option.value === value, disabled: !!disabled }} disabled={disabled} onPress={() => onPick(option.value)} className={`max-w-full rounded-full border px-2.5 py-1 ${option.value === value ? 'border-indigo-500/60 bg-indigo-500/5' : 'border-line hover:bg-surface-hover'} ${disabled ? 'opacity-50' : ''}`}><Text className={`text-[11px] ${option.value === value ? 'font-medium text-content' : 'text-content-tertiary'}`}>{option.label}</Text></Pressable>)}
  </View>;
  return <View className="gap-2 border-t border-line px-3 py-2.5">
    <Text className="text-[11px] text-content-dim">{runtimeLabel(t, configured.runtime)} · {configured.modelId || '—'}</Text>
    {!!agent.runPresets?.length && <View className="gap-1"><Text className="text-xs text-content-tertiary">{t('todos.run_config_label')}</Text>{chips(choices, presetId, value => onChange({ presetId: value || null, thinkingLevel: null }))}</View>}
    {levels.length > 1 && <View className="gap-1"><Text className="text-xs text-content-tertiary">{t('fields.thinking')}</Text>{chips(thinkingSelectOptions(t, levels), selection?.thinkingLevel ?? '', value => onChange({ thinkingLevel: value || null }))}</View>}
  </View>;
}

export function AgentRunPresets({ agent, models, machines, disabled, readOnly, onPatch }: {
  agent: AgentActor; models: TeamModel[] | null; machines: MachinePublic[] | null; disabled: boolean; readOnly?: boolean;
  onPatch: (patch: Record<string, unknown>) => Promise<boolean>;
}) {
  const { t } = useT();
  const [editing, setEditing] = useState<AgentRunPreset | 'new' | null>(null);
  const [removing, setRemoving] = useState<AgentRunPreset | null>(null);
  const [promoting, setPromoting] = useState<AgentRunPreset | null>(null);
  const presets = agent.runPresets ?? [];
  const promote = async (preset: AgentRunPreset) => {
    const oldDefault = { id: preset.id, runtime: agent.runtime ?? 'pi', provider: agent.provider, modelId: agent.modelId, thinkingLevel: agent.thinkingLevel ?? null };
    await onPatch({ runtime: preset.runtime ?? 'pi', provider: preset.provider, modelId: preset.modelId, thinkingLevel: preset.thinkingLevel ?? null, runPresets: presets.map(row => row.id === preset.id ? oldDefault : row) });
    setPromoting(null);
  };
  return <View className="gap-3 rounded-xl border border-line bg-surface px-4 py-3">
    <View className="flex-row items-center gap-2"><Text className="flex-1 text-sm font-medium text-content">{t('agent_modal.presets_heading')}</Text>{!readOnly && presets.length < MAX_AGENT_RUN_PRESETS && <Button small disabled={disabled} onPress={() => setEditing('new')}>{t('agent_modal.preset_add')}</Button>}</View>
    <Text className="text-[11px] leading-4 text-content-tertiary">{t('agent_modal.presets_desc')}</Text>
    {!presets.length && <Text className="text-xs text-content-dim">{t('agent_modal.presets_empty')}</Text>}
    {presets.map(preset => <View key={preset.id} className="gap-2 border-t border-line pt-3"><Text className="text-xs text-content">{runConfigLabel(preset)}</Text>{!readOnly && <View className="flex-row flex-wrap gap-2"><Button small disabled={disabled} onPress={() => setEditing(preset)}>{t('common.edit')}</Button><Button small disabled={disabled || !agent.provider || !agent.modelId} onPress={() => setPromoting(preset)}>{t('agent_modal.preset_set_default')}</Button><Button small disabled={disabled} variant="danger" onPress={() => setRemoving(preset)}>{t('common.remove')}</Button></View>}</View>)}
    {editing && <PresetEditor key={editing === 'new' ? 'new' : editing.id} initial={editing === 'new' ? null : editing} models={models} machines={machines} disabled={disabled} onClose={() => setEditing(null)} onSave={async preset => { const next = editing === 'new' ? [...presets, preset] : presets.map(row => row.id === preset.id ? preset : row); if (await onPatch({ runPresets: next })) setEditing(null); }} />}
    {removing && <ConfirmDialog title={t('agent_modal.preset_remove_confirm', { name: runConfigLabel(removing) })} confirmText={t('common.remove')} cancelText={t('common.cancel')} danger busy={disabled} onClose={() => setRemoving(null)} onConfirm={() => { void onPatch({ runPresets: presets.filter(row => row.id !== removing.id) }).then(ok => { if (ok) setRemoving(null); }); }} />}
    {promoting && <ConfirmDialog title={t('agent_modal.runtime_switch_title', { runtime: runtimeLabel(t, promoting.runtime) })} message={t('agent_modal.runtime_switch_message')} confirmText={t('agent_modal.preset_set_default')} cancelText={t('common.cancel')} busy={disabled} onClose={() => setPromoting(null)} onConfirm={() => void promote(promoting)} />}
  </View>;
}

function PresetEditor({ initial, models, machines, disabled, onClose, onSave }: { initial: AgentRunPreset | null; models: TeamModel[] | null; machines: MachinePublic[] | null; disabled: boolean; onClose: () => void; onSave: (preset: AgentRunPreset) => Promise<void> }) {
  const { t } = useT();
  const [runtime, setRuntime] = useState<RuntimeId>(runtimeIdOf(initial));
  const [modelKey, setModelKey] = useState(initial ? `${initial.provider}/${initial.modelId}` : '');
  const [thinkingLevel, setThinkingLevel] = useState(initial?.thinkingLevel ?? '');
  const catalog = runtimeCatalog(runtime, models, machines);
  const selected = catalog.find(model => `${model.provider}/${model.modelId ?? model.id}` === modelKey);
  const levels = selected?.supportedThinkingLevels ?? [];
  return <Modal title={t(initial ? 'agent_modal.preset_edit' : 'agent_modal.preset_add')} onClose={onClose}>
    <View className="gap-4"><View className="z-30 gap-1"><Text className="text-xs text-content-tertiary">{t('create_agent.runtime_label')}</Text><RuntimePicker value={runtime} machines={machines} disabled={disabled} onChange={value => { setRuntime(value); setThinkingLevel(''); const first = runtimeCatalog(value, models, machines)[0]; setModelKey(first ? `${first.provider}/${first.modelId ?? first.id}` : ''); }} /></View>
      <View className="z-20 gap-1"><Text className="text-xs text-content-tertiary">{t('fields.model')}</Text><Select value={modelKey} options={catalog.map(model => ({ value: `${model.provider}/${model.modelId ?? model.id}`, label: model.label || model.modelId || model.id || '' }))} disabled={disabled} onChange={value => { setModelKey(value); setThinkingLevel(''); }} /></View>
      {levels.length > 1 && <View className="z-10 gap-1"><Text className="text-xs text-content-tertiary">{t('fields.thinking')}</Text><Select value={thinkingLevel} options={thinkingSelectOptions(t, levels)} disabled={disabled} onChange={setThinkingLevel} /></View>}
      <View className="mt-3 flex-row justify-end gap-2"><Button disabled={disabled} onPress={onClose}>{t('common.cancel')}</Button><Button variant="primary" disabled={disabled || !selected} onPress={() => { if (selected) void onSave({ id: initial?.id ?? crypto.randomUUID(), runtime, provider: selected.provider!, modelId: (selected.modelId ?? selected.id)!, thinkingLevel: thinkingLevel || null }); }}>{t('common.save')}</Button></View>
    </View>
  </Modal>;
}
