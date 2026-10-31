// Registry list follows original machine modules 1560/1561, wired to the local fork worker.
import { useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { PageShell } from '../../../components/PageShell';
import { Badge, Button, Card, ListRow, LoadingRow } from '../../../components/ui';
import { useStore } from '../../../lib/store';
import { teamsStore } from '../../../lib/stores';
import { enrollLocalMachine, useMachines } from '../../../lib/machines';
import { localizeApiError } from '../../../lib/apiErrors';
import { useT } from '../../../lib/i18n';
export default function MachinesPage() {
  const { t } = useT(); const router = useRouter(); const { teamId } = useStore(teamsStore);
  const { machines, error, reload } = useMachines(teamId); const [busy, setBusy] = useState(false); const [failure, setFailure] = useState<unknown>(null);
  const enroll = async () => { if (!teamId) return; setBusy(true); setFailure(null); try { await enrollLocalMachine(teamId); await reload(); } catch (e) { setFailure(e); } finally { setBusy(false); } };
  return <PageShell title={t('sidebar.machines')}><View className="mt-4 gap-4">
    {error || failure ? <Text className="text-sm text-danger">{localizeApiError(t, failure ?? error)}</Text> : null}
    {machines === null ? <LoadingRow label={t('loading')} /> : <Card title={t('sidebar.machines')}>
      {machines.length ? machines.map(machine => <ListRow key={machine.id} title={machine.name} subtitle={`${machine.platform} · ${machine.arch} · ${t('local_machine_running', { count: machine.running })}`} right={<Badge tone={machine.isOnline ? 'accent' : 'neutral'}>{t(machine.isOnline ? 'machine_page.online' : 'machine_page.offline')}</Badge>} onPress={() => router.push(`/resources/machines/${machine.id}`)} />) : <Text className="text-sm text-content-tertiary">{t('team.no_machines')}</Text>}
    </Card>}
    <Card title={t('machines_this_computer')}>
      <Text className="mb-3 text-sm leading-6 text-content-tertiary">{t('local_machine_hint')}</Text>
      {machines?.length ? <Button onPress={() => router.push(`/resources/machines/${machines[0].id}`)}>{t('local_machine_manage')}</Button> : <Button disabled={busy || !teamId} variant="primary" onPress={() => void enroll()}>{t('local_machine_enroll')}</Button>}
    </Card>
  </View></PageShell>;
}
