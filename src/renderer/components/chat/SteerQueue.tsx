import { Pressable, Text, View } from 'react-native';
import type { SteerPending } from '../../lib/conversation';
import { useT } from '../../lib/i18n';
import { Icon } from '../icons';

export function SteerQueue({ rows, onRetract }: { rows: SteerPending[]; onRetract: (messageId: string) => void }) {
  const { t } = useT();
  const heldReason = (reason?: string) => reason === 'run_cancelled' ? t('steer_reason_run_cancelled') : t('steer_reason_turn_ended');
  if (!rows.length) return null;
  return (
    <View className="mb-2 rounded-lg border border-line bg-surface-secondary px-3 py-2">
      <Text className="mb-1 text-[11px] font-medium text-content-secondary">
        {rows.length === 1 ? t('chat.steer_queued') : t('chat.steer_queued_many', { count: rows.length })}
      </Text>
      <View className="gap-1.5">
        {rows.map(row => (
          <View key={row.messageId} className="flex-row items-center gap-2">
            <View className="min-w-0 flex-1">
              <Text className="text-xs text-content-secondary" numberOfLines={2}>{row.content}</Text>
              {row.status === 'held' ? <Text className="mt-0.5 text-[10px] text-content-tertiary">{t('steer_held')}{row.reason ? ` · ${heldReason(row.reason)}` : ''}</Text> : null}
            </View>
            {row.status === 'queued' ? (
              <Pressable accessibilityRole="button" accessibilityLabel={t('chat.steer_retract')} onPress={() => onRetract(row.messageId)} className="flex-row items-center gap-1 rounded px-1.5 py-1 active:bg-surface-hover">
                <Icon name="x" size={11} className="text-content-tertiary" />
                <Text className="text-[11px] text-content-tertiary">{t('chat.steer_retract')}</Text>
              </Pressable>
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );
}
