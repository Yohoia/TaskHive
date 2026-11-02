import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { api } from '../../lib/api';
import { useStore } from '../../lib/store';
import { teamsStore, subscribeTeamEvents, selectThread } from '../../lib/stores';
import { useT } from '../../lib/i18n';
import { toast } from '../../lib/toast';
import { localizeApiError } from '../../lib/apiErrors';
import { Button } from '../ui';
interface Item { id: string; type: string; entityId: string; entityRef: { title: string }; snippet: string; createdAt: number; readAt: number | null }
export function LocalNotifications() {
  const { teamId } = useStore(teamsStore); const { t } = useT(); const router = useRouter();
  const [items, setItems] = useState<Item[]>([]); const [error, setError] = useState<unknown>(null);
  const path = `/api/teams/${teamId}/notifications`;
  const load = useCallback(() => { if (teamId) void api<{ items: Item[] }>(`/api/teams/${teamId}/notifications`).then(data => { if (teamsStore.get().teamId === teamId) { setItems(data.items); setError(null); } }, cause => { if (teamsStore.get().teamId === teamId) setError(cause); }); }, [teamId]);
  useEffect(() => { load(); return subscribeTeamEvents(event => { if (['notification', 'notifications_read', 'reconnect'].includes(event.type)) load(); }); }, [load]);
  const read = async (body: object) => { try { await api(path, { method: 'PATCH', body }); load(); } catch (e) { toast.error(localizeApiError(t, e)); } };
  return <View className="gap-3">
    <View className="flex-row items-center justify-between"><Text className="text-sm font-medium text-content">{t('followup_inbox')}</Text><Button small disabled={!items.some(n => !n.readAt)} onPress={() => void read({ all: true })}>{t('followup_mark_read')}</Button></View>
    {error ? <Text className="text-sm text-danger">{localizeApiError(t, error)}</Text> : null}
    {!items.length ? <Text className="text-xs text-content-secondary">{t('followup_empty')}</Text> : items.slice(0, 30).map(n => <Pressable accessibilityRole="button" key={n.id} className="gap-1 rounded-lg border border-line p-3" onPress={() => {
      void read({ ids: [n.id] }); if (n.type === 'chief_message') { selectThread(n.entityId); router.push('/'); } else router.push(`/todo/${n.entityId}`);
    }}><Text className={`text-sm text-content ${n.readAt ? '' : 'font-semibold'}`}>{n.entityRef.title}</Text><Text className="text-xs text-content-secondary" numberOfLines={3}>{n.snippet}</Text><Text className="text-[11px] text-content-tertiary">{new Date(n.createdAt).toLocaleString()}</Text></Pressable>)}
  </View>;
}
