import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { api } from '../../lib/api';
import { localizeApiError } from '../../lib/apiErrors';
import { useT } from '../../lib/i18n';
import { Button, TextField } from '../ui';
import { ErrorNotice, InfoList, InfoRow } from './rows';
interface Settings { maxConcurrentTasks: number; maxRetries: number; paused: boolean }
export function TaskQueueSettings() {
  const { t } = useT(); const [settings, setSettings] = useState<Settings | null>(null);
  const [capacity, setCapacity] = useState(''); const [retries, setRetries] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState<unknown>(null);
  const path = '/api/local/task-queue/settings';
  const apply = (next: Settings) => { setSettings(next); setCapacity(String(next.maxConcurrentTasks)); setRetries(String(next.maxRetries)); };
  useEffect(() => { api<Settings>(path).then(apply, setError); }, []);
  const save = async (patch: Partial<Settings>) => {
    setBusy(true); setError(null);
    try { apply(await api<Settings>(path, { method: 'PATCH', body: patch })); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const valid = /^\d+$/.test(capacity) && Number(capacity) >= 1 && Number(capacity) <= 100 && /^[0-3]$/.test(retries);
  return <View className="gap-3">
    <Text className="px-1 text-xs font-medium text-content-secondary">{t('queue_title')}</Text>
    {error ? <ErrorNotice message={localizeApiError(t, error)} /> : null}
    <InfoList>
      <InfoRow label={t('queue_status')} divided={false}>
        <Button small disabled={!settings || busy} onPress={() => void save({ paused: !settings?.paused })}>{t(settings?.paused ? 'queue_resume' : 'queue_pause')}</Button>
      </InfoRow>
    </InfoList>
    <TextField label={t('queue_capacity')} value={capacity} onChangeText={setCapacity} disabled={!settings || busy} />
    <TextField label={t('queue_retry_count')} value={retries} onChangeText={setRetries} disabled={!settings || busy} />
    <Text className="text-xs leading-5 text-content-tertiary">{t('queue_settings_hint')}</Text>
    <View className="items-end"><Button small disabled={!settings || busy || !valid || (Number(capacity) === settings.maxConcurrentTasks && Number(retries) === settings.maxRetries)} onPress={() => void save({ maxConcurrentTasks: Number(capacity), maxRetries: Number(retries) })}>{t('common.save')}</Button></View>
  </View>;
}
