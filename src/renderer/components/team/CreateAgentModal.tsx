// Create agent (original CreateAgentModal + RunConfigFields, entry modules 1112/1120): avatar
// preview, name, runtime (RuntimePicker: pi or a CLI this computer can run), the model from the
// team catalog for pi or the CLI's own report otherwise (or the "configure a provider" hint for
// pi), and the thinking level when the picked model offers two or
// more — "" (Default) is sent as null. The original's avatar upload has no local storage
// endpoint, so the preview is the name's initial.
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Button, Modal, Select, TextField } from '../ui';
import { Icon } from '../icons';
import { api } from '../../lib/api';
import { localizeApiError } from '../../lib/apiErrors';
import { modelKey, modelOption } from '../../lib/chief';
import { showThinkingPicker, thinkingLevelsFor } from '../../lib/thinking';
import type { TeamModel } from '../../lib/stores';
import { useMachines } from '../../lib/machines';
import { allRuntimeModels, externalRuntimeOf, runtimeCatalog, runtimeNoteKey, type RuntimeId } from '../../lib/runtimes';
import { RuntimePicker } from '../runtime/RuntimePicker';
import { thinkingSelectOptions, useT } from '../../lib/i18n';

export interface AgentDefaults { name?: string; runtime?: string; modelKey?: string }

export function CreateAgentForm({ teamId, models, defaults, onClose, onCreated, onBusyChange }: {
  teamId: string; models: TeamModel[]; defaults?: AgentDefaults; onBusyChange?: (busy: boolean) => void; onClose: () => void; onCreated: (agentId: string) => Promise<void> | void;
}) {
  const { t } = useT();
  const router = useRouter();
  const [name, setName] = useState(defaults?.name ?? '');
  const { machines } = useMachines(teamId);
  const [runtime, setRuntime] = useState<RuntimeId>(() => (defaults?.runtime as RuntimeId | undefined) ?? 'pi');
  const external = externalRuntimeOf({ runtime });
  const runtimeModels = runtimeCatalog(runtime, models, machines);
  const firstKey = (rows: TeamModel[]) => rows[0] ? modelKey({ provider: rows[0].provider, modelId: rows[0].modelId ?? rows[0].id }) : '';
  const [pick, setPick] = useState(() => defaults?.modelKey ?? firstKey(runtimeModels));
  // An external catalog arrives with the machine reading: pick its first model once it does.
  useEffect(() => { if (!pick && runtimeModels.length) setPick(firstKey(runtimeModels)); }, [pick, runtimeModels.length]);
  const [thinking, setThinking] = useState('');
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { onBusyChange?.(creating); }, [creating, onBusyChange]);

  const model = runtimeModels.find(row => modelKey({ provider: row.provider, modelId: row.modelId ?? row.id }) === pick) ?? null;
  const ref = model ? { provider: model.provider, modelId: model.modelId ?? model.id } : null;
  const levels = thinkingLevelsFor(allRuntimeModels(models, machines), ref) ?? [];
  const canCreate = !!name.trim() && !!ref;

  const create = async () => {
    if (!canCreate || creating || !ref) return;
    setCreating(true);
    setError(null);
    try {
      const { id } = createdId ? { id: createdId } : await api<{ id: string }>(`/api/teams/${encodeURIComponent(teamId)}/agents`, {
        method: 'POST',
        body: { runtime, displayName: name.trim(), provider: ref.provider, modelId: ref.modelId, thinkingLevel: levels.includes(thinking) ? thinking : null },
      });
      setCreatedId(id);
      await onCreated(id);
      onClose();
    } catch (cause) {
      setError(localizeApiError(t, cause));
      setCreating(false);
    }
  };

  return (
      <View className="gap-4">
        <View className="flex-row items-center gap-3">
          <View className="h-16 w-16 items-center justify-center overflow-hidden rounded-full bg-surface-tertiary">
            {name.trim()
              ? <Text className="text-xl font-semibold text-content-dim">{name.trim().slice(0, 1).toUpperCase()}</Text>
              : <View className="text-content-dim"><Icon name="person" size={20} /></View>}
          </View>
        </View>
        <TextField label={t('create_agent.name_label')} value={name} onChangeText={setName} placeholder={t('create_agent.name_placeholder')} disabled={creating || !!createdId} />
        <View>
          <Text className="mb-1 text-xs font-medium text-content-secondary">{t('create_agent.runtime_label')}</Text>
          <RuntimePicker value={runtime} machines={machines} disabled={creating || !!createdId} onChange={next => {
            setRuntime(next); setPick(firstKey(runtimeCatalog(next, models, machines))); setThinking('');
          }} />
          {external ? <Text className="mt-2 text-[11px] leading-4 text-content-dim">{t(runtimeNoteKey(external))}</Text> : null}
        </View>
        {runtimeModels.length === 0 && external ? (
          <Text className="text-xs leading-4 text-content-dim">{t(machines === null ? 'loading' : 'runtime_error_unavailable')}</Text>
        ) : runtimeModels.length === 0 ? (
          <Text className="text-xs leading-4 text-content-dim">
            {t('providers.empty_hint')}{' '}
            <Text className="text-indigo-500" onPress={() => { onClose(); router.push('/resources/providers'); }}>{t('providers.empty_cta')}</Text>
          </Text>
        ) : (
          <View>
            <Text className="mb-1 text-xs font-medium text-content-secondary">{t('create_agent.model_label')}</Text>
            <Select
              disabled={creating || !!createdId}
              value={pick}
              placeholder={t('create_agent.model_label')}
              options={runtimeModels.map(modelOption)}
              onChange={value => { setPick(value); setThinking(''); }}
            />
          </View>
        )}
        {showThinkingPicker(levels) ? (
          <View>
            <Text className="mb-1 text-xs font-medium text-content-secondary">{t('create_agent.thinking_label')}</Text>
            <Select disabled={creating || !!createdId} value={thinking} options={thinkingSelectOptions(t, levels)} onChange={setThinking} />
          </View>
        ) : null}
        {error ? <Text className="text-xs text-red-500">{t('create_agent.error_prefix')}{error}</Text> : null}
        <View className="flex-row justify-end border-t border-line pt-4">
          <Button variant="primary" disabled={!canCreate || creating} onPress={() => void create()}>{t('create_agent.create')}</Button>
        </View>
      </View>
  );
}

export function CreateAgentModal(props: Parameters<typeof CreateAgentForm>[0]) {
  const { t } = useT(); const [busy, setBusy] = useState(false);
  return <Modal title={t('create_agent.title')} onClose={busy ? () => undefined : props.onClose}><CreateAgentForm {...props} onBusyChange={setBusy} /></Modal>;
}
