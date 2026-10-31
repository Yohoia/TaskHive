// Create agent (original CreateAgentModal + RunConfigFields, entry modules 1112/1120): avatar
// preview, name, runtime (locally only the built-in pi runtime), model from the team catalog (or
// the "configure a provider" hint), and the thinking level when the picked model offers two or
// more — "" (Default) is sent as null. The original's avatar upload has no local storage
// endpoint, so the preview is the name's initial.
import { useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Button, Modal, Select, TextField } from '../ui';
import { Icon } from '../icons';
import { api } from '../../lib/api';
import { localizeApiError } from '../../lib/apiErrors';
import { modelKey, modelOption } from '../../lib/chief';
import { showThinkingPicker, thinkingLevelsFor } from '../../lib/thinking';
import type { TeamModel } from '../../lib/stores';
import { thinkingSelectOptions, useT } from '../../lib/i18n';

export function CreateAgentModal({ teamId, models, onClose, onCreated }: {
  teamId: string; models: TeamModel[]; onClose: () => void; onCreated: (agentId: string) => Promise<void> | void;
}) {
  const { t } = useT();
  const router = useRouter();
  const [name, setName] = useState('');
  const [pick, setPick] = useState(() => (models[0] ? modelKey({ provider: models[0].provider, modelId: models[0].modelId ?? models[0].id }) : ''));
  const [thinking, setThinking] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const model = models.find(row => modelKey({ provider: row.provider, modelId: row.modelId ?? row.id }) === pick) ?? null;
  const ref = model ? { provider: model.provider, modelId: model.modelId ?? model.id } : null;
  const levels = thinkingLevelsFor(models, ref) ?? [];
  const canCreate = !!name.trim() && !!ref;

  const create = async () => {
    if (!canCreate || creating || !ref) return;
    setCreating(true);
    setError(null);
    try {
      const { id } = await api<{ id: string }>(`/api/teams/${encodeURIComponent(teamId)}/agents`, {
        method: 'POST',
        body: { displayName: name.trim(), provider: ref.provider, modelId: ref.modelId, thinkingLevel: levels.includes(thinking) ? thinking : null },
      });
      await onCreated(id);
      onClose();
    } catch (cause) {
      setError(localizeApiError(t, cause));
      setCreating(false);
    }
  };

  return (
    <Modal title={t('create_agent.title')} onClose={creating ? () => undefined : onClose}>
      <View className="gap-4">
        <View className="flex-row items-center gap-3">
          <View className="h-16 w-16 items-center justify-center overflow-hidden rounded-full bg-surface-tertiary">
            {name.trim()
              ? <Text className="text-xl font-semibold text-content-dim">{name.trim().slice(0, 1).toUpperCase()}</Text>
              : <View className="text-content-dim"><Icon name="person" size={20} /></View>}
          </View>
        </View>
        <TextField label={t('create_agent.name_label')} value={name} onChangeText={setName} placeholder={t('create_agent.name_placeholder')} />
        <View>
          <Text className="mb-1 text-xs font-medium text-content-secondary">{t('create_agent.runtime_label')}</Text>
          <Select value="pi" options={[{ value: 'pi', label: t('create_agent.runtime_pi') }]} onChange={() => undefined} />
        </View>
        {models.length === 0 ? (
          <Text className="text-xs leading-4 text-content-dim">
            {t('providers.empty_hint')}{' '}
            <Text className="text-indigo-500" onPress={() => { onClose(); router.push('/resources/providers'); }}>{t('providers.empty_cta')}</Text>
          </Text>
        ) : (
          <View>
            <Text className="mb-1 text-xs font-medium text-content-secondary">{t('create_agent.model_label')}</Text>
            <Select
              value={pick}
              placeholder={t('create_agent.model_label')}
              options={models.map(modelOption)}
              onChange={value => { setPick(value); setThinking(''); }}
            />
          </View>
        )}
        {showThinkingPicker(levels) ? (
          <View>
            <Text className="mb-1 text-xs font-medium text-content-secondary">{t('create_agent.thinking_label')}</Text>
            <Select value={thinking} options={thinkingSelectOptions(t, levels)} onChange={setThinking} />
          </View>
        ) : null}
        {error ? <Text className="text-xs text-red-500">{t('create_agent.error_prefix')}{error}</Text> : null}
        <View className="flex-row justify-end border-t border-line pt-4">
          <Button variant="primary" disabled={!canCreate || creating} onPress={() => void create()}>{t('create_agent.create')}</Button>
        </View>
      </View>
    </Modal>
  );
}
