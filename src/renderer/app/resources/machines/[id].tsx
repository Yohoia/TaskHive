import { phaseLabel } from '../../../lib/phase';
import type { TodoPhase } from '../../../../../packages/types/src/todo';
// Original module 1556's local sections: identity, external runtimes, build consent and live task activity.
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { PageShell } from '../../../components/PageShell';
import { Badge, Button, Card, Checkbox, ConfirmDialog, ListRow, LoadingRow, TextField } from '../../../components/ui';
import { api } from '../../../lib/api';
import { useStore } from '../../../lib/store';
import { teamsStore } from '../../../lib/stores';
import { startLocalMachine, useMachines, type MachineActivity } from '../../../lib/machines';
import { localizeApiError } from '../../../lib/apiErrors';
import { useT } from '../../../lib/i18n';
import { RuntimeList } from '../../../components/runtime/RuntimeList';
export default function MachineDetailPage() {
  const { t } = useT(); const { id } = useLocalSearchParams<{ id: string }>(); const router = useRouter(); const { teamId } = useStore(teamsStore);
  const { machines, error, reload } = useMachines(teamId); const machine = machines?.find(row => row.id === id);
  const [name, setName] = useState(''); const [capacity, setCapacity] = useState(''); const [activity, setActivity] = useState<MachineActivity | null>(null);
  const [busy, setBusy] = useState(false); const [failure, setFailure] = useState<unknown>(null); const [removing, setRemoving] = useState(false);
  const path = `/api/teams/${encodeURIComponent(teamId ?? '')}/machines/${encodeURIComponent(id ?? '')}`;
  useEffect(() => { setName(machine?.name ?? ''); }, [machine?.name]);
  useEffect(() => { setCapacity(machine?.maxConcurrentTasks == null ? '' : String(machine.maxConcurrentTasks)); }, [machine?.maxConcurrentTasks]);
  useEffect(() => {
    if (!machine) return; let alive = true;
    const load = () => { void api<MachineActivity>(`${path}/activity`).then(value => { if (alive) setActivity(value); }, e => { if (alive) setFailure(e); }); };
    load(); const timer = setInterval(load, 2000); return () => { alive = false; clearInterval(timer); };
  }, [path, !!machine]);
  const act = async (action: () => Promise<unknown>) => { setBusy(true); setFailure(null); try { await action(); await reload(); } catch (e) { setFailure(e); } finally { setBusy(false); } };
  const patch = (value: Record<string, unknown>) => act(() => api(path, { method: 'PATCH', body: value }));
  return <PageShell title={machine?.name ?? t('machine_page.title')}><View className="mt-4 gap-4">
    {error || failure ? <Text className="text-sm text-danger">{localizeApiError(t, failure ?? error)}</Text> : null}
    {machines === null ? <LoadingRow label={t('loading')} /> : !machine ? <Card><Text className="text-sm text-content-secondary">{t('chat.machine_not_found')}</Text><Button onPress={() => router.replace('/resources/machines')}>{t('sidebar.machines')}</Button></Card> : <>
      <Card title={t('machines_this_computer')} action={<Badge tone={machine.isOnline ? 'accent' : 'neutral'}>{t(machine.isOnline ? 'machine_page.online' : 'machine_page.offline')}</Badge>}>
        <TextField label={t('local_machine_name')} value={name} onChangeText={setName} />
        <TextField label={t('queue_machine_capacity')} value={capacity} onChangeText={setCapacity} hint={t('queue_machine_capacity_hint')} disabled={busy} />
        <Button small disabled={busy || !name.trim() || (capacity !== '' && (!/^\d+$/.test(capacity) || Number(capacity) < 1 || Number(capacity) > 100)) || (name === machine.name && (capacity === '' ? null : Number(capacity)) === machine.maxConcurrentTasks)} onPress={() => void patch({ name, maxConcurrentTasks: capacity === '' ? null : Number(capacity) })}>{t('common.save')}</Button>
        <Text className="mt-3 text-xs leading-6 text-content-tertiary" selectable>{`${machine.platform} · ${machine.arch}\n${machine.hardware.cpuModel ?? '—'} · ${machine.hardware.cpuCores} cores · ${Math.round(machine.hardware.memTotalBytes / 1024 ** 3)} GB\n${machine.cliVersion}\n${machine.deviceId}`}</Text>
        {machine.error ? <Text className="mt-2 text-sm text-danger">{localizeApiError(t, new Error(machine.error))}</Text> : null}
        {!machine.isOnline ? <Button disabled={busy} onPress={() => void act(startLocalMachine)}>{t('local_machine_start')}</Button> : null}
      </Card>
      <Card title={t('machine_page.runtimes')}>
        <RuntimeList teamId={teamId ?? ''} machine={machine} editable onChanged={reload} />
      </Card>
      <Card title={t('local_machine_tasks')}>
        <Checkbox checked={machine.buildEnabled} disabled={busy} onChange={value => void patch({ buildEnabled: value })} label={t('local_machine_accept')} />
        <Text className="mt-2 text-xs leading-5 text-content-tertiary">{t('local_machine_accept_hint')}</Text>
        <Text className="mt-3 text-sm text-content-secondary">{t('local_machine_running', { count: machine.running })}</Text>
        {activity?.tasks.map(task => <ListRow key={task.buildId ?? task.threadId} title={task.todo?.title ?? task.title ?? 'Chief'} subtitle={task.kind === 'chief' ? 'Chief' : phaseLabel(t, task.phase as TodoPhase)} onPress={() => task.todo ? router.push(`/todo/${task.todo.id}`) : router.push('/')} />)}
        {activity?.tasks.length === 0 ? <Text className="mt-2 text-xs text-content-dim">{t('local_machine_no_tasks')}</Text> : null}
      </Card>
      <Card title={t('local_machine_remove')}><Text className="mb-3 text-xs leading-5 text-content-tertiary">{t('local_machine_remove_hint')}</Text><Button variant="danger" disabled={busy} onPress={() => setRemoving(true)}>{t('local_machine_remove')}</Button></Card>
    </>}
    {removing ? <ConfirmDialog title={t('local_machine_remove')} message={t('local_machine_remove_hint')} confirmText={t('local_machine_remove')} cancelText={t('common.cancel')} danger busy={busy} onClose={() => setRemoving(false)} onConfirm={() => { void act(async () => { await api(path, { method: 'DELETE' }); setRemoving(false); router.replace('/resources/machines'); }); }} /> : null}
  </View></PageShell>;
}
