import { useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useT } from '../../lib/i18n';
import { cancelBuildStep, refreshBuild, type BuildDoc } from '../../lib/builds';
import { ApiError } from '../../lib/api';
import { localizeApiError } from '../../lib/apiErrors';
import { toast } from '../../lib/toast';
import { Button } from '../ui';
export function QueueNotice({ buildId, queue }: { buildId: string; queue: NonNullable<BuildDoc['queue']> }) {
  const { t } = useT(); const router = useRouter(); const [busy, setBusy] = useState(false);
  const cancel = async () => {
    setBusy(true);
    try { await cancelBuildStep(buildId); await refreshBuild(buildId); } catch (e) { toast.error(localizeApiError(t, e)); } finally { setBusy(false); }
  };
  const detail = queue.reason === 'queue_paused' ? t('queue_paused') : queue.status === 'claimed' ? t('queue_preparing')
    : queue.reason && queue.reason !== 'machine_at_capacity' ? localizeApiError(t, new ApiError(409, queue.reason, {}))
    : queue.kind === 'retry' ? t('queue_retry_wait', { count: queue.attempt, time: new Date(queue.availableAt).toLocaleTimeString() })
    : t('queue_position', { count: queue.position });
  return <View className="mx-4 my-3 gap-2 rounded-lg border border-line bg-surface-secondary p-3">
    <Text className="text-sm font-medium text-content">{t('queue_waiting')}</Text>
    <Text className="text-xs leading-5 text-content-secondary">{detail}</Text>
    <View className="flex-row justify-end gap-2">
      <Button small onPress={() => router.push('/settings')}>{t('queue_settings')}</Button>
      <Button small disabled={busy} onPress={() => void cancel()}>{t('queue_cancel')}</Button>
    </View>
  </View>;
}
