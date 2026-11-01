// Schedules, following the original's page (web-beautified entry module 1590): the real list from
// GET /api/schedules (each row carries its task, null once deleted), "New" in the header, an empty
// state with the Chief hint. A row you own opens the edit dialog (remove lives there); someone
// else's opens the task; one whose task is gone offers removal. The local server fires the rules;
// its schedule / schedule_delete events (local) refresh next run, last run and the outcome dot.
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { PageShell } from '../components/PageShell';
import { Button, ConfirmDialog, LoadingRow } from '../components/ui';
import { Icon } from '../components/icons';
import { ScheduleRow, machineStateOf } from '../components/schedules/ScheduleRow';
import { ScheduleEditModal } from '../components/schedules/ScheduleEditModal';
import { useStore } from '../lib/store';
import { membersStore, projectsStore, sessionStore, subscribeTeamEvents, teamsStore } from '../lib/stores';
import { agentActors, getMachines, type MachineRow } from '../lib/chief';
import { deleteSchedule, fetchSchedules, type Schedule } from '../lib/schedules';
import { localizeApiError } from '../lib/apiErrors';
import { toast } from '../lib/toast';
import { thinkingLabel, useT } from '../lib/i18n';

export default function SchedulesPage() {
  const { t, locale } = useT();
  const router = useRouter();
  const { teamId } = useStore(teamsStore);
  const projects = useStore(projectsStore);
  const members = useStore(membersStore);
  const { session } = useStore(sessionStore);
  const [schedules, setSchedules] = useState<Schedule[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [machines, setMachines] = useState<MachineRow[]>([]);
  const [editing, setEditing] = useState<{ schedule: Schedule | null } | null>(null);
  const [gone, setGone] = useState<Schedule | null>(null);

  const reload = useCallback(async () => {
    if (!teamId) return;
    try {
      setSchedules(await fetchSchedules(teamId));
      setLoadError(null);
    } catch (error) {
      setLoadError(localizeApiError(t, error));
      setSchedules(current => current ?? []);
    }
  }, [teamId, locale]); // t is rebuilt every render; the locale is what it depends on

  useFocusEffect(useCallback(() => {
    void reload();
    if (teamId) void getMachines(teamId).then(setMachines);
  }, [reload, teamId]));

  // Rows embed their task: refetch when one of those tasks changes or goes away.
  useEffect(() => subscribeTeamEvents(event => {
    if (event.type === 'reconnect' || event.type === 'schedule' || event.type === 'schedule_delete') void reload();
    else if (event.type === 'todo' || event.type === 'todo_delete') {
      const todoId = event.todoId ?? (event.doc as { id?: string } | undefined)?.id;
      if (todoId && schedules?.some(row => row.todoId === todoId)) void reload();
    }
  }), [reload, schedules]);

  const remove = async (id: string) => {
    await deleteSchedule(id);
    await reload();
  };

  const removeGone = async () => {
    if (!gone) return;
    const id = gone.id;
    setGone(null);
    await remove(id).catch(error => toast.error(localizeApiError(t, error)));
  };

  const agents = agentActors(members);
  const agentName = (row: Schedule): string | undefined => {
    if (!row.agent) return undefined;
    const name = agents.find(agent => agent.id === row.agent?.agentId)?.displayName ?? row.agent.agentId;
    return [name, ...(row.agent.thinkingLevel ? [thinkingLabel(t, row.agent.thinkingLevel)] : [])].join(' · ');
  };
  const openTodo = (todoId: string) => router.push(`/todo/${todoId}`);
  const startNew = () => setEditing({ schedule: null });

  return (
    <PageShell title={t('schedule.title')}>
      <View className="mb-4 mt-2 flex flex-row justify-end">
        <Button small variant="primary" onPress={startNew}>{t('sidebar.add')}</Button>
      </View>
      {loadError ? (
        <View className="mb-4 rounded-xl border border-red-500/40 bg-red-500/10 p-3">
          <Text className="text-xs leading-5 text-red-500">{loadError}</Text>
        </View>
      ) : null}
      {schedules === null ? (
        <LoadingRow label={t('loading')} />
      ) : schedules.length === 0 ? (
        <View className="items-center rounded-xl border border-dashed border-line px-6 py-10">
          <View className="mb-3 opacity-50"><Icon name="clock" size={24} /></View>
          <Text className="text-sm font-medium text-content-secondary">{t('schedule.empty')}</Text>
          <Text className="mt-2 max-w-md text-center text-xs leading-5 text-content-dim">{t('schedule.intro')}</Text>
          <View className="mt-4"><Button variant="primary" onPress={startNew}>{t('schedule.new')}</Button></View>
          <Text className="mt-4 max-w-md text-center text-xs leading-5 text-content-dim">{t('schedule.chief_hint')}</Text>
        </View>
      ) : (
        <View className="gap-2">
          {schedules.map(row => {
            const owned = !!row.todo && row.todo.ownerId === session?.esUserId;
            const project = projects.find(item => item.id === row.projectId);
            return (
              <ScheduleRow
                key={row.id}
                schedule={row}
                machineState={machineStateOf(row.machineId, machines)}
                projectName={project?.name ?? row.todo?.projectName}
                agentName={agentName(row)}
                onPress={() => (owned ? setEditing({ schedule: row }) : row.todo ? openTodo(row.todoId) : setGone(row))}
              />
            );
          })}
        </View>
      )}

      {editing ? (
        <ScheduleEditModal
          key={editing.schedule?.id ?? 'new'}
          schedule={editing.schedule}
          machines={machines}
          onClose={() => setEditing(null)}
          onSaved={() => void reload()}
          onRemove={editing.schedule ? () => remove(editing.schedule!.id) : undefined}
          onOpenTodo={openTodo}
        />
      ) : null}

      {gone ? (
        <ConfirmDialog
          title={t('schedule.todo_gone')}
          confirmText={t('common.remove')}
          cancelText={t('common.cancel')}
          danger
          onClose={() => setGone(null)}
          onConfirm={() => void removeGone()}
        />
      ) : null}
    </PageShell>
  );
}
