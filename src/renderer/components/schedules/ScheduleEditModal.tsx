// New / edit schedule, after the original's ScheduleEditModal (web-beautified entry module 1075):
// a new schedule picks a project, then one of your own tasks in it; then the recurrence, the agent
// (default: follow the task) and, when there is a choice, the machine. Pickers open as sub-pages of
// the dialog. Remove (edit only) asks first. Save sends the original body; the local server's
// refusal (schedule_runner_not_connected) comes back as an error toast, nothing is faked.
import { useEffect, useMemo, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { Button, ConfirmDialog, LoadingRow, Modal, Select } from '../ui';
import { Icon } from '../icons';
import { AgentAvatar, LayeredStack } from '../chief/parts';
import { AgentPickList, MachinePickList, runtimeLabel } from '../chief/ChiefAgentCard';
import { ScheduleForm } from './ScheduleForm';
import { useStore } from '../../lib/store';
import { fetchModels, membersStore, projectsStore, sessionStore, teamsStore, type TeamModel } from '../../lib/stores';
import { agentActors, type MachineRow } from '../../lib/chief';
import { createSchedule, defaultDraft, draftFromSchedule, fetchProjectTodos, presetFromDraft, updateSchedule, type Schedule, type ScheduleDraft } from '../../lib/schedules';
import { resolveThinkingLevel, showThinkingPicker, thinkingLevelsFor } from '../../lib/thinking';
import { thinkingSelectOptions, useT } from '../../lib/i18n';
import { localizeApiError } from '../../lib/apiErrors';
import { toast } from '../../lib/toast';
import type { Todo } from '../../../../packages/types/src/todo';

type Page = 'main' | 'project' | 'todo' | 'machine' | 'agent';

function PickRow({ label, value, empty, loading, disabled, onPress }: {
  label: string; value?: string; empty?: string; loading?: boolean; disabled?: boolean; onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled || loading}
      onPress={onPress}
      className={`mb-3 flex h-9 flex-row items-center gap-2 rounded-lg border border-line px-2.5 ${disabled || loading ? 'opacity-50' : 'hover:bg-surface-hover'}`}
    >
      <Text className="shrink-0 text-xs font-medium text-content-secondary">{label}</Text>
      {loading ? <View className="h-3 w-24 flex-1 rounded bg-surface-tertiary" /> : (
        <Text className={`min-w-0 flex-1 text-right text-xs ${value ? 'text-content' : 'text-content-tertiary'}`} numberOfLines={1}>{value ?? empty ?? '—'}</Text>
      )}
      <Icon name="chevronRight" size={11} />
    </Pressable>
  );
}

// A searchable list once it has more than eight options.
function OptionList({ loading, options, selected, empty, onSelect }: {
  loading: boolean; options: { value: string; label: string }[]; selected: string; empty: string; onSelect: (value: string) => void;
}) {
  const { t } = useT();
  const [query, setQuery] = useState('');
  const searchable = options.length > 8;
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return searchable && q ? options.filter(option => option.label.toLowerCase().includes(q)) : options;
  }, [options, query, searchable]);
  if (loading) return <LoadingRow label={t('loading')} />;
  return (
    <View>
      {searchable ? (
        <TextInput
          value={query}
          onChangeText={setQuery}
          autoFocus
          placeholder={t('common.search')}
          placeholderTextColor="rgb(var(--text-dim) / 1)"
          className="mb-2 rounded-md border border-line bg-surface-inset px-3 py-2 text-sm text-content"
        />
      ) : null}
      <View className="max-h-80 overflow-scroll">
        {visible.length === 0 ? <Text className="px-4 py-6 text-center text-xs text-content-dim">{empty}</Text> : visible.map((option, index) => {
          const active = option.value === selected;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="button"
              onPress={() => onSelect(option.value)}
              className={`flex flex-row items-center gap-2.5 px-4 py-3 ${index === visible.length - 1 ? '' : 'border-b border-line'} ${active ? 'bg-indigo-500/10' : 'hover:bg-surface-hover'}`}
            >
              <Text className={`min-w-0 flex-1 text-sm font-medium ${active ? 'text-indigo-500' : 'text-content'}`} numberOfLines={1}>{option.label}</Text>
              {active ? <Icon name="check" size={14} /> : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function ScheduleEditModal({ schedule, machines, onClose, onSaved, onRemove, onOpenTodo }: {
  schedule: Schedule | null; machines: MachineRow[]; onClose: () => void; onSaved: () => void;
  onRemove?: () => Promise<void>; onOpenTodo: (todoId: string) => void;
}) {
  const { t } = useT();
  const { teamId } = useStore(teamsStore);
  const projects = useStore(projectsStore);
  const members = useStore(membersStore);
  const { session } = useStore(sessionStore);
  const isNew = !schedule;
  const [draft, setDraft] = useState<ScheduleDraft>(() => (schedule ? draftFromSchedule(schedule) : defaultDraft()));
  const [projectId, setProjectId] = useState('');
  const [todos, setTodos] = useState<Todo[] | null>(null);
  const [todoId, setTodoId] = useState('');
  const [machineId, setMachineId] = useState<string | null>(schedule?.machineId ?? null);
  const [agent, setAgent] = useState<{ agentId: string; thinkingLevel?: string | null } | null>(schedule?.agent ?? null);
  const [models, setModels] = useState<TeamModel[] | null>(null);
  const [page, setPage] = useState<Page>('main');
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const userId = session?.esUserId;
  const agents = agentActors(members);
  const actor = agent ? agents.find(row => row.id === agent.agentId) ?? null : null;
  const levels = thinkingLevelsFor(models, actor);

  useEffect(() => {
    if (teamId) void fetchModels(teamId).then(setModels);
  }, [teamId]);

  // A new schedule starts on the first project.
  useEffect(() => {
    if (isNew && projects.length) setProjectId(current => current || projects[0].id);
  }, [isNew, projects]);

  // The tasks you own in the picked project; the first one is preselected.
  useEffect(() => {
    if (!isNew || !projectId) { setTodos([]); return; }
    let cancelled = false;
    setTodos(null);
    fetchProjectTodos(projectId)
      .then(rows => {
        if (cancelled) return;
        const own = rows.filter(todo => todo.ownerId === userId);
        setTodos(own);
        setTodoId(current => (own.some(todo => todo.id === current) ? current : own[0]?.id ?? ''));
      })
      .catch(() => { if (!cancelled) setTodos([]); });
    return () => { cancelled = true; };
  }, [isNew, projectId, userId]);

  const project = projects.find(row => row.id === projectId) ?? null;
  const todo = todos?.find(row => row.id === todoId) ?? null;
  const machine = machineId ? machines.find(row => row.id === machineId) ?? null : null;
  const busy = saving || removing;

  const save = async () => {
    const preset = presetFromDraft(draft);
    if (preset.kind === 'once' && (preset.at as number) <= Date.now()) {
      toast.error(t('schedule.error_time_past'));
      return;
    }
    setSaving(true);
    try {
      const body = { ...preset, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, machineId, agent };
      if (schedule) await updateSchedule(schedule.id, body);
      else await createSchedule({ todoId, ...body });
      onSaved();
      onClose();
    } catch (error) {
      toast.error(localizeApiError(t, error));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!onRemove) return;
    setConfirmRemove(false);
    setRemoving(true);
    try {
      await onRemove();
      onClose();
    } catch (error) {
      toast.error(localizeApiError(t, error));
    } finally {
      setRemoving(false);
    }
  };

  const back = () => setPage('main');
  const title = t(page === 'project' ? 'schedule.project_label'
    : page === 'todo' ? 'schedule.todo_label'
    : page === 'machine' ? 'schedule.machine_label'
    : page === 'agent' ? 'schedule.agent_label'
    : isNew ? 'schedule.new' : 'schedule.edit');

  const subPage = page === 'project' ? (
    <OptionList
      loading={false}
      options={projects.map(row => ({ value: row.id, label: row.name }))}
      selected={projectId}
      empty={t('common.no_results')}
      onSelect={value => { setProjectId(value); back(); }}
    />
  ) : page === 'todo' ? (
    todos !== null && todos.length === 0 ? (
      <Text className="px-4 py-6 text-center text-xs text-content-dim">{t('schedule.no_own_todos')}</Text>
    ) : (
      <OptionList
        loading={todos === null}
        options={(todos ?? []).map(row => ({ value: row.id, label: `#${row.seqNum} ${row.title}` }))}
        selected={todoId}
        empty={t('common.no_results')}
        onSelect={value => { setTodoId(value); back(); }}
      />
    )
  ) : page === 'agent' ? (
    <AgentPickList
      agents={agents}
      models={models ?? []}
      selectedAgentId={agent?.agentId ?? null}
      unassignedLabel={t('schedule.agent_default')}
      onSelect={id => { setAgent(id ? { agentId: id } : null); back(); }}
    />
  ) : page === 'machine' ? (
    <MachinePickList machines={machines} selectedMachineId={machineId} onSelect={id => { setMachineId(id); back(); }} />
  ) : null;

  return (
    <Modal title={title} onClose={busy ? () => undefined : onClose}>
      {subPage ? (
        <View>
          <Pressable accessibilityRole="button" accessibilityLabel={t('keymap.back')} onPress={back} className="mb-2 flex flex-row items-center gap-1 self-start rounded px-1 py-0.5 hover:bg-surface-hover">
            <View style={{ transform: [{ rotate: '180deg' }] }}><Icon name="chevronRight" size={12} /></View>
            <Text className="text-xs text-content-secondary">{t('keymap.back')}</Text>
          </Pressable>
          {subPage}
        </View>
      ) : (
        <LayeredStack>
          {isNew ? (
            <View>
              <PickRow label={t('schedule.project_label')} value={project?.name} onPress={() => setPage('project')} />
              <PickRow
                label={t('schedule.todo_label')}
                value={todo ? `#${todo.seqNum} ${todo.title}` : undefined}
                loading={!!projectId && todos === null}
                empty={projectId && todos?.length === 0 ? t('schedule.no_own_todos') : undefined}
                disabled={!projectId || todos === null || todos.length === 0}
                onPress={() => setPage('todo')}
              />
            </View>
          ) : schedule?.todo ? (
            <Pressable
              accessibilityRole="link"
              disabled={busy}
              onPress={() => { onClose(); onOpenTodo(schedule.todoId); }}
              className="mb-3 flex max-w-full flex-row items-center gap-1 self-start"
            >
              <Text className="shrink text-[13px] font-medium text-indigo-500" numberOfLines={1}>{`#${schedule.todo.seqNum} ${schedule.todo.title}`}</Text>
              <Text className="text-xs text-indigo-500">↗</Text>
            </Pressable>
          ) : null}
          <ScheduleForm value={draft} onChange={setDraft} />
          <View className="mt-3">
            <Text className="mb-1.5 text-xs font-medium text-content-secondary">{t('schedule.agent_label')}</Text>
            <View className="rounded-lg border border-line bg-surface-secondary">
              <Pressable accessibilityRole="button" onPress={() => setPage('agent')} className="flex flex-row items-center gap-2.5 rounded-lg px-3 py-2.5 hover:bg-surface-tertiary">
                <AgentAvatar actor={actor} size="md" />
                <View className="min-w-0 flex-1">
                  <Text className={`text-xs ${actor ? 'text-content' : 'text-content-tertiary'}`} numberOfLines={1}>
                    {actor?.displayName ?? agent?.agentId ?? t('schedule.agent_default')}
                  </Text>
                  {actor ? (
                    <Text className="text-[10px] text-content-dim" numberOfLines={1}>
                      {[runtimeLabel(t, actor.runtime), actor.modelId].filter(Boolean).join(' · ')}
                    </Text>
                  ) : null}
                </View>
                <Icon name="chevronRight" size={12} />
              </Pressable>
              {actor && showThinkingPicker(levels) ? (
                <View className="flex flex-row items-center justify-between gap-2 px-3 pb-2.5 pt-0.5">
                  <Text className="text-xs text-content-secondary">{t('fields.thinking')}</Text>
                  <View className="-mb-3 w-40">
                    <Select
                      value={resolveThinkingLevel(agent?.thinkingLevel ?? '', levels)}
                      options={thinkingSelectOptions(t, levels ?? [])}
                      onChange={level => { if (agent) setAgent({ ...agent, thinkingLevel: level || null }); }}
                    />
                  </View>
                </View>
              ) : null}
            </View>
          </View>
          {machines.length > 0 || machineId ? (
            <View className="mt-3">
              <PickRow label={t('schedule.machine_label')} value={machine?.name ?? machineId ?? t('schedule.machine_auto')} onPress={() => setPage('machine')} />
            </View>
          ) : null}
          <View className="mt-4 flex flex-row items-center gap-2 border-t border-line pt-3">
            {onRemove ? (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => setConfirmRemove(true)}
                className={`rounded-md border border-line px-3.5 py-1.5 ${busy ? 'opacity-40' : 'hover:bg-surface-hover'}`}
              >
                <Text className="text-sm font-medium text-red-500">{t('common.remove')}</Text>
              </Pressable>
            ) : null}
            <View className="flex-1" />
            <Button disabled={busy} onPress={onClose}>{t('common.cancel')}</Button>
            <Button variant="primary" disabled={busy || (isNew && !todoId)} onPress={() => void save()}>{t('common.save')}</Button>
          </View>
        </LayeredStack>
      )}
      {confirmRemove ? (
        <ConfirmDialog
          title={t('schedule.remove_confirm')}
          confirmText={t('common.remove')}
          cancelText={t('common.cancel')}
          danger
          onClose={() => setConfirmRemove(false)}
          onConfirm={() => void remove()}
        />
      ) : null}
    </Modal>
  );
}
