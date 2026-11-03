import { MachinePickList } from '../chief/ChiefAgentCard';
import { useMachines } from '../../lib/machines';
// The todo-run dialogs: the start sheet (original module 1163 StartBuildSheet/useStartBuild —
// plan first or execute now, split agents, verification checklist, plan reuse, and the failed
// run's "continue this turn / from scratch" choice), the Done confirmation with the merge
// checkbox (module 1454 useCompleteTodosConfirm on module 1000's merge probe), the stop
// confirmation with the discard option (module 1453 DiscardChoice) and the run history (module
// 1624 BuildHistoryModal). Machine choice uses the enrolled local worker.
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import Svg, { Circle } from 'react-native-svg';
import type { AgentAssignment, Todo } from '../../../../packages/types/src/todo';
import { BUSY_PHASES } from '../../../../packages/types/src/todo';
import { actorName } from '../../../../packages/core/src/avatar';
import { api } from '../../lib/api';
import { localizeApiError } from '../../lib/apiErrors';
import {
  formatDuration, formatTokens, mergeBuild, needsMergeProbe, postBuildStep, probeMergeable, startsWithPlan, triggerBuild, type StartMode,
} from '../../lib/builds';
import { useT } from '../../lib/i18n';
import { relativeTime } from '../../lib/relTime';
import { useStore } from '../../lib/store';
import { fetchModels, membersStore, projectsStore, type Actor, type AgentActor, type TeamModel } from '../../lib/stores';
import { dismiss, toast } from '../../lib/toast';
import { SetupRequiredError } from '../../lib/setup';
import { Button, Checkbox, Modal, Select } from '../ui';
import { Icon } from '../icons';
import { ActorAvatar } from './ActorAvatar';
import { PickList } from './Assignment';

import { agentWithPreset, composeAssignment, withSlotConfig } from '../../../../packages/core/src/runConfig';
import { RunSelection, machinesForConfig } from '../runtime/RunConfiguration';
import type { BuildDoc } from '../../lib/builds';
type Slot = 'plan' | 'build';


function Toggle({ on, label, onToggle }: { on: boolean; label: string; onToggle: () => void }) {
  return (
    <Pressable accessibilityRole="switch" accessibilityState={{ checked: on }} accessibilityLabel={label} onPress={onToggle} className="flex-row items-center justify-between gap-2 py-2.5">
      <Text className="flex-1 text-xs text-content-tertiary" numberOfLines={1}>{label}</Text>
      <View className={`h-4 w-7 justify-center rounded-full ${on ? 'bg-indigo-500' : 'bg-content-dim'}`}>
        <View className={`h-3 w-3 rounded-full bg-white ${on ? 'ml-[14px]' : 'ml-0.5'}`} />
      </View>
    </Pressable>
  );
}

function AgentSlotCard({ label, actor, emptyLabel, onPick, children, layer = 20 }: { label: string; actor: Actor | null; emptyLabel: string; onPick: () => void; children?: ReactNode; layer?: number }) {
  return (
    <View className="gap-1.5" style={{ zIndex: layer }}>
      <Text className="text-[11px] font-medium text-content-tertiary">{label}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPick} className="flex-row items-center gap-2.5 rounded-lg border border-line px-3 py-2.5 hover:bg-surface-hover">
        <ActorAvatar actor={actor} size="sm" />
        <Text className={`min-w-0 flex-1 text-sm ${actor ? 'text-content' : 'text-content-tertiary'}`} numberOfLines={1}>{actor ? actorName(actor) : emptyLabel}</Text>
        <View className="text-content-dim"><Icon name="chevronRight" size={12} /></View>
      </Pressable>
      {children}
    </View>
  );
}

function Footer({ children }: { children: ReactNode }) {
  return <View className="mt-4 flex-row flex-wrap items-center justify-end gap-2">{children}</View>;
}

function BackLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} className="mb-2 flex flex-row items-center gap-1 self-start">
      <View className="rotate-180 text-content-tertiary"><Icon name="chevronRight" size={12} /></View>
      <Text className="text-xs text-content-tertiary">{label}</Text>
    </Pressable>
  );
}

export function StartBuildSheet({ todo, onClose, onStarted }: {
  todo: Todo; onClose: () => void; onStarted?: (buildId: string, withPlan: boolean) => void;
}) {
  const { t } = useT();
  const router = useRouter();
  const members = useStore(membersStore);
  const [machineId, setMachineId] = useState<string | null>(null);
  const projects = useStore(projectsStore);
  const project = projects.find(row => row.id === todo.projectId);
  const { machines } = useMachines(project?.teamId ?? null);
  const agents = members.filter(row => row.memberType === 'agent' && row.actor).map(row => row.actor as AgentActor);
  const [models, setModels] = useState<TeamModel[] | null>(null);
  useEffect(() => { if (project?.teamId) void fetchModels(project.teamId).then(setModels); }, [project?.teamId]);
  const [assignment, setAssignment] = useState<AgentAssignment | null>(todo.assignment ?? null);
  const [split, setSplit] = useState(!!todo.assignment?.plan);
  const [withChecklist, setWithChecklist] = useState(false);
  const [view, setView] = useState<{ kind: 'main' } | { kind: 'agent'; slot: Slot } | { kind: 'reuse' }>({ kind: 'main' });
  const [busy, setBusy] = useState<StartMode | false>(false);
  const failedBuildId = todo.phase === 'failed' ? todo.latestBuildId ?? undefined : undefined;
  const [choosing, setChoosing] = useState(!!failedBuildId);
  const reusablePlan = !!todo.buildHistory?.find(entry => entry.id === todo.latestBuildId)?.planDocId;
  const buildAgentId = assignment?.build?.agentId ?? null;
  const planAgentId = assignment?.plan?.agentId ?? null;
  const slotAgentId = (slot: Slot) => (slot === 'plan' ? planAgentId ?? buildAgentId : buildAgentId);
  const findAgent = (id: string | null) => agents.find(agent => agent.id === id) ?? null;
  const configuredBuild = findAgent(buildAgentId);
  const eligibleMachines = machinesForConfig(machines ?? [], configuredBuild && agentWithPreset(configuredBuild, assignment?.build.presetId));
  useEffect(() => { if (machineId && machines && !eligibleMachines.some(row => row.id === machineId)) setMachineId(null); }, [machineId, machines, assignment, agents]);
  // Local adaptation: a run needs the project bound to a local Git folder.
  const unbound = !project?.localPath;
  const disabled = !!busy || !buildAgentId || unbound;

  const changeAssignment = (next: AgentAssignment | null) => {
    const previous = assignment;
    setAssignment(next);
    api(`/api/todos/${encodeURIComponent(todo.id)}`, { method: 'PATCH', body: { assignment: next } }).catch(() => setAssignment(previous));
  };
  const pickAgent = (slot: Slot, agentId: string) => {
    changeAssignment(slot === 'plan' ? composeAssignment(assignment, buildAgentId ?? agentId, agentId) : composeAssignment(assignment, agentId, planAgentId));
    setView({ kind: 'main' });
  };

  const slotCard = (slot: Slot, label: string) => {
    const actor = findAgent(slotAgentId(slot));
    const selection = assignment?.[slot] ?? assignment?.build;
    return <AgentSlotCard label={label} actor={actor} layer={slot === 'plan' ? 30 : 20} emptyLabel={t('todos.select_agent')} onPick={() => setView({ kind: 'agent', slot })}>{actor && <RunSelection agent={actor} selection={selection} models={models} machines={machines} onChange={patch => { if (assignment) changeAssignment(withSlotConfig(assignment, slot, patch)); }} />}</AgentSlotCard>;
  };

  const retryTurn = async (buildId: string) => {
    onClose();
    const id = toast.loading(t('build.retrying_toast'));
    try {
      await postBuildStep(buildId, { action: 'retry' });
      toast.success(t('build.retried_toast'), { id });
    } catch (error) {
      toast.error(localizeApiError(t, error), { id });
    }
  };

  const start = async (mode: StartMode) => {
    setBusy(mode);
    const chosen = mode === 'direct' && planAgentId ? composeAssignment(assignment, buildAgentId, null) : assignment;
    onClose();
    const id = toast.loading(t('todo_modal.starting_toast'));
    let buildId: string | undefined;
    try {
      buildId = await triggerBuild(todo.projectId, todo.id, mode, { assignment: chosen, withChecklist, machineId });
      if (!buildId) { toast.success(t('queue_waiting'), { id }); return; }
      onStarted?.(buildId, startsWithPlan(mode));
      toast.success(t('queue_waiting'), { id });
    } catch (error) {
      if (buildId) onStarted?.(buildId, startsWithPlan(mode));
      // The setup gate already opened the setup modal: no second, error-toast answer.
      if (error instanceof SetupRequiredError) { dismiss(id); return; }
      toast.error(localizeApiError(t, error), { id });
    } finally {
      setBusy(false);
    }
  };

  if (choosing && failedBuildId) {
    return (
      <Modal title={t('build.run_again_title')} onClose={onClose}>
        <Text className="text-sm text-content-secondary">{t('build.run_again_choice')}</Text>
        <Footer>
          <Button small onPress={() => setChoosing(false)}>{t('build.run_from_scratch')}</Button>
          <Button small variant="primary" onPress={() => void retryTurn(failedBuildId)}>{t('build.retry_turn')}</Button>
        </Footer>
      </Modal>
    );
  }

  const title = view.kind === 'agent'
    ? split ? t('todos.select_slot_agent', { slot: t(view.slot === 'plan' ? 'todos.plan_agent' : 'todos.build_agent') }) : t('todos.select_agent')
    : view.kind === 'reuse' ? t('todos.reuse_plan') : t('todos.start_title');
  const back = view.kind !== 'main' ? () => setView({ kind: 'main' }) : failedBuildId ? () => setChoosing(true) : undefined;

  return (
    <Modal title={title} onClose={() => { if (!busy) onClose(); }}>
      {back ? <BackLink label={t('todos.missing_back')} onPress={back} /> : null}
      {view.kind === 'agent' ? (
        <PickList
          options={agents.map(agent => ({ value: agent.id, label: agent.displayName, actor: agent }))}
          selected={slotAgentId(view.slot)}
          empty={t('todos.no_agents_in_team')}
          onSelect={agentId => pickAgent(view.slot, agentId)}
        />
      ) : view.kind === 'reuse' ? (
        <>
          <Text className="py-6 text-center text-sm text-content-secondary">{t('todos.reuse_plan_next')}</Text>
          <Footer>
            <Button small disabled={disabled} onPress={() => void start('reuse')}>{t('todos.view_plan')}</Button>
            <Button small variant="primary" disabled={disabled} onPress={() => void start('reuse-run')}>{t('todos.execute_plan_now')}</Button>
          </Footer>
        </>
      ) : (
        <View className="gap-3">
          {split ? (
            <>
              {slotCard('plan', t('todos.plan_agent'))}
              {slotCard('build', t('todos.build_agent'))}
            </>
          ) : (
            slotCard('build', t('todos.agent_label'))
          )}
          {agents.length === 0 ? <Text className="text-xs text-content-tertiary">{t('todos.no_agents_in_team')}</Text> : null}
          {unbound ? (
            <View className="items-start gap-2 rounded-lg border border-line px-3 py-2.5">
              <Text className="text-xs text-content-secondary">{t('repository_needed')}</Text>
              <Button small onPress={() => { onClose(); router.push(`/project/${todo.projectId}/settings`); }}>{t('repository_bind')}</Button>
            </View>
          ) : null}
          {machines?.length ? <View><Text className="mb-1 text-xs text-content-tertiary">{t('todos.select_machine')}</Text><MachinePickList machines={eligibleMachines} selectedMachineId={machineId} onSelect={setMachineId} /></View> : null}
          <View>
            <Toggle
              label={t('todos.split_agents')}
              on={split}
              onToggle={() => {
                const next = !split;
                setSplit(next);
                if (!next && planAgentId) changeAssignment(composeAssignment(assignment, buildAgentId, null));
              }}
            />
            <Toggle label={t('todos.with_checklist')} on={withChecklist} onToggle={() => setWithChecklist(!withChecklist)} />
          </View>
          <Footer>
            <Button small variant={split && !reusablePlan ? 'primary' : 'secondary'} disabled={disabled} onPress={() => void start('plan')}>{t('todos.plan_first')}</Button>
            {!split ? <Button small variant={reusablePlan ? 'secondary' : 'primary'} disabled={disabled} onPress={() => void start('direct')}>{t('todos.execute_now')}</Button> : null}
            {reusablePlan ? <Button small variant="primary" disabled={disabled} onPress={() => setView({ kind: 'reuse' })}>{t('todos.reuse_plan')}</Button> : null}
          </Footer>
        </View>
      )}
    </Modal>
  );
}

// Changes apply to the next turn; the running turn always keeps its captured configuration.
export function SwitchRunnerSheet({ todo, build, teamId, onClose, onSaved }: { todo: Todo; build: BuildDoc; teamId: string; onClose: () => void; onSaved: () => void }) {
  const { t } = useT();
  const members = useStore(membersStore);
  const agents = members.filter(row => row.memberType === 'agent' && row.actor).map(row => row.actor as AgentActor);
  const { machines } = useMachines(teamId);
  const [models, setModels] = useState<TeamModel[] | null>(null);
  const [assignment, setAssignment] = useState(todo.assignment ?? null);
  const [machineId, setMachineId] = useState(build.pinnedMachineId ?? null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { void fetchModels(teamId).then(setModels); }, [teamId]);
  const slot: Slot = ['queued', 'planning', 'confirm', 'plan_reviewing'].includes(todo.phase) && assignment?.plan ? 'plan' : 'build';
  const selection = assignment?.[slot] ?? assignment?.build;
  const actor = agents.find(row => row.id === selection?.agentId) ?? null;
  const configured = actor && agentWithPreset(actor, selection?.presetId);
  const eligible = machinesForConfig(machines ?? [], configured);
  const locked = ['queued', ...BUSY_PHASES].includes(todo.phase) || !!build.queue;
  const changed = JSON.stringify(assignment) !== JSON.stringify(todo.assignment ?? null) || machineId !== (build.pinnedMachineId ?? null);
  const clearIneligible = (next: AgentAssignment | null) => {
    setAssignment(next);
    const nextSelection = next?.[slot] ?? next?.build;
    const nextActor = agents.find(row => row.id === nextSelection?.agentId);
    if (machineId && nextActor && !machinesForConfig(machines ?? [], agentWithPreset(nextActor, nextSelection?.presetId)).some(row => row.id === machineId)) setMachineId(null);
  };
  const save = async () => {
    setSaving(true);
    try {
      if (machineId !== (build.pinnedMachineId ?? null)) await api(`/api/builds/${build.id}`, { method: 'PATCH', body: { pinnedMachineId: machineId } });
      if (JSON.stringify(assignment) !== JSON.stringify(todo.assignment ?? null)) await api(`/api/todos/${todo.id}`, { method: 'PATCH', body: { assignment } });
      toast.success(t('todos.switch_runner_saved')); onSaved(); onClose();
    } catch (error) { toast.error(localizeApiError(t, error)); onSaved(); }
    finally { setSaving(false); }
  };
  return <Modal title={t('todos.switch_runner')} onClose={onClose}>
    {locked ? <Text className="text-sm text-content-secondary">{t('todos.switch_runner_locked_running')}</Text> : <View className="gap-4">
      <View className="z-30 gap-1"><Text className="text-xs text-content-tertiary">{t('todos.agent_label')}</Text><Select value={actor?.id ?? ''} disabled={saving} options={agents.map(row => ({ value: row.id, label: row.displayName }))} onChange={agentId => clearIneligible(composeAssignment(assignment, slot === 'build' ? agentId : assignment?.build.agentId ?? agentId, slot === 'plan' ? agentId : assignment?.plan?.agentId ?? null))} /></View>
      {actor && <RunSelection agent={actor} selection={selection} models={models} machines={machines} disabled={saving} onChange={patch => { if (assignment) clearIneligible(withSlotConfig(assignment, slot, patch)); }} />}
      <View><Text className="mb-1 text-xs text-content-tertiary">{t('todos.machine_label')}</Text><MachinePickList machines={eligible} selectedMachineId={machineId} onSelect={setMachineId} /></View>
      <Text className="text-[11px] leading-4 text-amber-600">{t('todos.switch_preset_runtime_note')}</Text>
      <Footer><Button disabled={saving} onPress={onClose}>{t('common.cancel')}</Button><Button variant="primary" disabled={saving || !actor || !changed} onPress={() => void save()}>{t('common.save')}</Button></Footer>
    </View>}
  </Modal>;
}

// Done: a todo whose latest Build holds unmerged changes asks first, with "merge into the default
// branch" checked; unchecked (or nothing to merge) completes. `onSettled` runs after the action.
interface PendingComplete { todo: Todo; mergeable: { todoId: string; buildId: string }[]; toastId: string | null; onSettled?: () => void }

async function finishComplete(t: ReturnType<typeof useT>['t'], todo: Todo, mergeBuildId: string | null, toastId: string | null, onSettled?: () => void) {
  const id = toastId ? toast.loading(t('complete.completing'), { id: toastId }) : toast.loading(t('complete.completing'));
  try {
    const result = mergeBuildId ? await mergeBuild(mergeBuildId) : null;
    if (!mergeBuildId) await api(`/api/todos/${encodeURIComponent(todo.id)}/complete`, { method: 'POST' });
    toast.success(t(result?.merged === false ? 'merge_resolving' : 'complete.done_toast'), { id });
  } catch (error) {
    toast.error(localizeApiError(t, error), { id });
  } finally {
    onSettled?.();
  }
}

export function useCompleteTodo(): { complete: (todo: Todo, onSettled?: () => void) => void; dialog: ReactNode } {
  const { t } = useT();
  const [pending, setPending] = useState<PendingComplete | null>(null);
  const [merge, setMerge] = useState(true);
  const complete = (todo: Todo, onSettled?: () => void) => {
    if (BUSY_PHASES.includes(todo.phase)) { toast.info(t('todo_panel.complete_busy')); return; }
    void (async () => {
      let toastId: string | null = null;
      let mergeable: PendingComplete['mergeable'] = [];
      if (needsMergeProbe(todo)) {
        toastId = toast.loading(t('complete.checking'));
        mergeable = await probeMergeable([todo]);
      }
      if (mergeable.length === 0) return finishComplete(t, todo, null, toastId, onSettled);
      if (toastId) dismiss(toastId);
      setMerge(true);
      setPending({ todo, mergeable, toastId: null, onSettled });
    })();
  };
  const dialog = pending ? (
    <Modal title={t('complete.title_one')} onClose={() => setPending(null)}>
      <Checkbox label={t('complete.merge_label')} checked={merge} onChange={setMerge} />
      {!merge ? <Text className="ml-6 text-xs text-content-tertiary">{t('complete.merge_off_hint')}</Text> : null}
      <Footer>
        <Button onPress={() => setPending(null)}>{t('common.cancel')}</Button>
        <Button
          variant="primary"
          onPress={() => {
            const { todo, mergeable, toastId, onSettled } = pending;
            setPending(null);
            void finishComplete(t, todo, merge ? mergeable[0].buildId : null, toastId, onSettled);
          }}
        >
          {t('build.done')}
        </Button>
      </Footer>
    </Modal>
  ) : null;
  return { complete, dialog };
}

// Stop / interrupt: a danger confirmation whose checkbox asks to discard the turn's edits.
export function StopConfirm({ title, confirmText, message, onConfirm, onClose, allowDiscard = true }: {
  title: string; confirmText: string; message?: ReactNode; onConfirm: (discard: boolean) => void; onClose: () => void; allowDiscard?: boolean;
}) {
  const { t } = useT();
  const [discard, setDiscard] = useState(false);
  return (
    <Modal title={title} onClose={onClose}>
      {message}
      {allowDiscard ? <View className="mt-1">
        <Checkbox label={t('chat.stop_discard_label')} checked={discard} onChange={setDiscard} />
      </View> : null}
      <Footer>
        <Button onPress={onClose}>{t('common.cancel')}</Button>
        <Button variant="danger" onPress={() => onConfirm(discard)}>{confirmText}</Button>
      </Footer>
    </Modal>
  );
}

type Outcome = 'running' | 'succeeded' | 'failed' | 'cancelled';
function outcomeOf(entry: NonNullable<Todo['buildHistory']>[number], current: boolean, phase: Todo['phase']): Outcome {
  if (current && (phase === 'queued' || BUSY_PHASES.includes(phase))) return 'running';
  const outcome = entry.outcome ?? (entry.errorMessage ? 'failed' : 'succeeded');
  return outcome === 'cancelled' || outcome === 'failed' ? outcome : 'succeeded';
}

function OutcomeIcon({ outcome }: { outcome: Outcome }) {
  if (outcome === 'running') {
    return (
      <View className="h-5 w-5 items-center justify-center">
        <Svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="text-indigo-500">
          <Circle cx="12" cy="12" r="9" />
        </Svg>
      </View>
    );
  }
  const plate = outcome === 'succeeded' ? 'bg-green-500/10' : outcome === 'failed' ? 'bg-red-500/10' : 'bg-surface-tertiary';
  return (
    <View className={`h-5 w-5 items-center justify-center rounded-full ${plate}`}>
      {outcome === 'succeeded'
        ? <Icon name="check" size={11} strokeWidth={3} className="text-green-600" />
        : <Icon name="x" size={11} strokeWidth={3} className={outcome === 'failed' ? 'text-red-500' : 'text-content-dim'} />}
    </View>
  );
}

export function BuildHistoryModal({ todo, viewingId, onView, canRunAgain, onRunAgain, onClose }: {
  todo: Todo; viewingId: string | null; onView: (run: { buildId: string; runNumber: number } | null) => void;
  canRunAgain?: boolean; onRunAgain?: () => void; onClose: () => void;
}) {
  const { t, locale } = useT();
  const entries = todo.buildHistory ?? [];
  const total = entries.reduce((sum, entry) => sum + (entry.durationMs ?? 0), 0);
  return (
    <Modal title={t('build.history')} onClose={onClose}>
      {entries.length === 0 ? (
        <Text className="py-10 text-center text-sm text-content-tertiary">{t('build.history_empty')}</Text>
      ) : (
        <View>
          {total > 0 ? <Text className="pb-2 text-[11px] tabular-nums text-content-tertiary">{t('build.history_summary', { n: entries.length, duration: formatDuration(total) })}</Text> : null}
          <ScrollView className="max-h-96">
            {entries.map((entry, index) => {
              const runNumber = entries.length - index;
              const current = entry.id === todo.latestBuildId;
              const selected = viewingId ? entry.id === viewingId : current;
              const outcome = outcomeOf(entry, current, todo.phase);
              const note = outcome === 'cancelled' ? t('build.history_cancelled') : outcome === 'failed' ? entry.errorMessage?.split('\n')[0] ?? null : null;
              return (
                <Pressable
                  key={entry.id}
                  accessibilityRole="button"
                  onPress={() => { onClose(); onView(current ? null : { buildId: entry.id, runNumber }); }}
                  className={`-mx-2 flex-row items-center gap-3 rounded-md px-2 py-3 hover:bg-surface-hover ${selected ? 'bg-surface-secondary' : ''}`}
                >
                  <OutcomeIcon outcome={outcome} />
                  <View className="min-w-0 flex-1">
                    <View className="flex-row items-center gap-1.5">
                      <Text className="text-sm font-medium text-content">{t('build.history_run', { n: runNumber })}</Text>
                      {current ? (
                        <View className="rounded bg-surface-tertiary px-1.5 py-px">
                          <Text className="text-[10px] font-medium text-content-tertiary">{t('build.history_current')}</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text className="mt-0.5 text-xs tabular-nums text-content-tertiary" numberOfLines={1}>
                      {[relativeTime(entry.createdAt, locale), note].filter(Boolean).join(' · ')}
                    </Text>
                    {entry.usage ? (
                      <Text className="mt-0.5 text-[11px] tabular-nums text-content-dim" numberOfLines={1}>
                        {[
                          `${t('build.usage_input')} ${formatTokens(entry.usage.inputTokens)}`,
                          `${t('build.usage_output')} ${formatTokens(entry.usage.outputTokens)}`,
                          `${t('build.usage_cache')} ${formatTokens(entry.usage.cacheReadTokens + entry.usage.cacheWriteTokens)}`,
                        ].join(' · ')}
                      </Text>
                    ) : null}
                  </View>
                  {entry.durationMs != null ? <Text className="text-xs tabular-nums text-content-secondary">{formatDuration(entry.durationMs)}</Text> : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      )}
      {canRunAgain && onRunAgain ? (
        <Footer>
          <Button variant="primary" onPress={() => { onClose(); onRunAgain(); }}>{t('build.run_again')}</Button>
        </Footer>
      ) : null}
    </Modal>
  );
}
