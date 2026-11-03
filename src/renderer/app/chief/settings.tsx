// Chief settings, following the original's ChiefSettings (web-beautified entry module 1392): tabs
// Agent / Charter / Memory / Watches synced with `?tab=`. The agent card picks the chief's agent
// (confirmed: memory does not migrate) and edits that agent's model and the chief's thinking
// level; admins also pick the compaction model. Memory lives on the agent, so the tab links there.
import { useCallback, useEffect, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { PageShell } from '../../components/PageShell';
import { Button, ConfirmDialog, LoadingRow, Modal, Tabs, useTabParam } from '../../components/ui';
import { Icon } from '../../components/icons';
import { AgentPickerModal, ChiefAgentCard, CompactionModelCard, MachinePickList } from '../../components/chief/ChiefAgentCard';
import { ListCard, ListRow, PhasePill } from '../../components/chief/parts';
import { useStore } from '../../lib/store';
import { fetchModels, loadMembers, membersStore, selectThread, sessionStore, subscribeTeamEvents, teamsStore, type TeamModel } from '../../lib/stores';
import { agentActors, getChief, getMachines, isTeamAdmin, updateAgent, updateChief, type ChiefData, type ChiefWake, type ChiefWatch, type MachineRow } from '../../lib/chief';
import { nextRunLabel } from '../../lib/schedules';
import { thinkingLevelsFor } from '../../lib/thinking';
import { allRuntimeModels, externalRuntimeOf, type RuntimeId } from '../../lib/runtimes';
import { useRuntimeSwitch } from '../../components/runtime/RuntimePicker';
import { localizeApiError } from '../../lib/apiErrors';
import { bcp47, useT } from '../../lib/i18n';
import type { TodoPhase } from '../../../../packages/types/src/todo';
import { SpecMarkdown } from '../../components/todo/SpecMarkdown';
import { AgentMemories } from '../../components/memory/AgentMemories';
import { api } from '../../lib/api';
import { toast } from '../../lib/toast';

const TABS = [
  { key: 'agent', labelKey: 'chief.agent' },
  { key: 'charter', labelKey: 'chief.charter' },
  { key: 'memory', labelKey: 'chief.memory' },
  { key: 'watches', labelKey: 'chief.watches' },
] as const;
type Tab = (typeof TABS)[number]['key'];
const TAB_KEYS = TABS.map(tab => tab.key);

interface FollowupGroup { threadId: string; title: string | null; wakes: ChiefWake[]; watches: ChiefWatch[] }

// Wakes and watches grouped by topic: soonest wake first, then newest watch.
function groupFollowups(watches: ChiefWatch[], wakes: ChiefWake[]): FollowupGroup[] {
  const groups = new Map<string, FollowupGroup>();
  const slot = (threadId: string, title?: string | null) => {
    let group = groups.get(threadId);
    if (!group) groups.set(threadId, (group = { threadId, title: title ?? null, wakes: [], watches: [] }));
    return group;
  };
  for (const wake of wakes) slot(wake.threadId, wake.threadTitle).wakes.push(wake);
  for (const watch of watches) slot(watch.threadId, watch.threadTitle).watches.push(watch);
  const list = [...groups.values()];
  for (const group of list) {
    group.wakes.sort((a, b) => a.wakeAt - b.wakeAt);
    group.watches.sort((a, b) => b.createdAt - a.createdAt);
  }
  const firstWake = (group: FollowupGroup) => group.wakes[0]?.wakeAt ?? Number.MAX_SAFE_INTEGER;
  const newestWatch = (group: FollowupGroup) => group.watches[0]?.createdAt ?? 0;
  return list.sort((a, b) => firstWake(a) - firstWake(b) || newestWatch(b) - newestWatch(a));
}

function ErrorNotice({ message }: { message: string }) {
  return (
    <View className="mb-4 rounded-xl border border-red-500/40 bg-red-500/10 p-3">
      <Text className="text-xs leading-5 text-red-500">{message}</Text>
    </View>
  );
}

export default function ChiefSettingsPage() {
  const { t, locale } = useT();
  const router = useRouter();
  const { teamId } = useStore(teamsStore);
  const members = useStore(membersStore);
  const { session } = useStore(sessionStore);
  const [tab, setTab] = useTabParam<Tab>(TAB_KEYS);
  const [data, setData] = useState<ChiefData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [models, setModels] = useState<TeamModel[] | null>(null);
  const [machines, setMachines] = useState<MachineRow[]>([]);
  const [charter, setCharter] = useState('');
  const [charterOf, setCharterOf] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [machinePickerOpen, setMachinePickerOpen] = useState(false);
  const [changeTo, setChangeTo] = useState<{ agentId: string; name: string } | null>(null);

  const reload = useCallback(async () => {
    if (!teamId) return;
    try {
      setData(await getChief(teamId));
      setLoadError(null);
    } catch (cause) {
      setLoadError(localizeApiError(t, cause));
    }
  }, [teamId, locale]); // t is rebuilt every render; the locale is what it depends on

  useFocusEffect(useCallback(() => {
    if (!teamId) return;
    void reload();
    void fetchModels(teamId).then(setModels);
    void getMachines(teamId).then(setMachines);
  }, [teamId, reload]));

  // The agent's runtime/model arrive as member events; a reconnect may have missed them.
  useEffect(() => subscribeTeamEvents(event => {
    if (teamId && ['machine', 'machine_delete', 'machine_presence', 'reconnect'].includes(event.type)) { void getMachines(teamId).then(setMachines); if (event.type === 'machine_delete') void reload(); }
    if (['reconnect', 'watch', 'chief_notice'].includes(event.type) || (event.type === 'member' && event.doc && (event.doc as { actorId?: string }).actorId === data?.chief.agent?.agentId)) void reload();
  }), [reload, teamId, data?.chief.agent?.agentId]);

  // The draft follows the stored charter when a different chief loads (team switch).
  useEffect(() => {
    if (data && charterOf !== data.chief.id) {
      setCharterOf(data.chief.id);
      setCharter(data.chief.charter ?? '');
      setEditing(false);
    }
  }, [data, charterOf]);

  const save = async (patch: Parameters<typeof updateChief>[1]): Promise<boolean> => {
    if (!teamId) return false;
    setBusy(true);
    setError(null);
    try {
      setData(await updateChief(teamId, patch));
      return true;
    } catch (cause) {
      setError(localizeApiError(t, cause));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const actor = data?.agentActor ?? null;
  const chiefAgent = data?.chief.agent ?? null;
  const agents = agentActors(members);
  const isAdmin = isTeamAdmin(members, session?.esUserId);
  const catalogs = allRuntimeModels(models, machines);
  const levels = thinkingLevelsFor(catalogs, actor);
  const runtimeSwitch = useRuntimeSwitch(models, machines);

  // The original's agent patch (module 1392 `Be`): the agent's run configuration changes, and a
  // cleared thinking level is cleared on the chief's selection too.
  const patchAgent = async (patch: { runtime?: RuntimeId; provider: string; modelId: string; thinkingLevel?: null }) => {
    if (!teamId || !actor || !chiefAgent) return;
    setBusy(true);
    setError(null);
    try {
      await updateAgent(teamId, actor.id, patch);
      if (patch.thinkingLevel === null) await updateChief(teamId, { agent: { agentId: chiefAgent.agentId, thinkingLevel: null } });
      await reload();
      void loadMembers(teamId);
    } catch (cause) {
      setError(localizeApiError(t, cause));
    } finally {
      setBusy(false);
    }
  };
  // A new model on the same runtime: an external runtime keeps the thinking level when the new
  // model offers it; otherwise the level resets to the model default.
  const changeModel = (provider: string, modelId: string) => {
    const level = actor?.thinkingLevel;
    const keep = !!externalRuntimeOf(actor) && !!level && (thinkingLevelsFor(catalogs, { provider, modelId }) ?? []).includes(level);
    void patchAgent({ provider, modelId, ...(keep ? {} : { thinkingLevel: null }) });
  };
  // Another runtime: its first model, behind the handoff confirmation (useRuntimeSwitch).
  const changeRuntime = async (runtime: RuntimeId) => {
    if (!actor || runtime === (actor.runtime ?? 'pi')) return;
    const target = await runtimeSwitch.request(runtime);
    if (target) await patchAgent(target);
  };

  const followups = data ? groupFollowups(data.watches ?? [], data.wakes ?? []) : [];
  const openThread = (threadId: string) => {
    selectThread(threadId);
    router.navigate('/');
  };

  const renderAgentTab = (current: ChiefData) => (
    <View className="gap-4">
      <View style={{ zIndex: 2 }}>
        <ChiefAgentCard
          actor={actor}
          models={models}
          thinkingLevel={chiefAgent?.thinkingLevel ?? ''}
          levels={levels}
          isAdmin={isAdmin}
          rosterReady={members.length > 0}
          machines={machines}
          machineId={current.chief.machineId ?? null}
          onOpenPicker={() => setPickerOpen(true)}
          onRuntimeChange={runtime => void changeRuntime(runtime)}
          onModelChange={changeModel}
          onThinkingChange={level => {
            if (chiefAgent && (level || null) !== (chiefAgent.thinkingLevel ?? null)) {
              void save({ agent: { agentId: chiefAgent.agentId, thinkingLevel: level || null } });
            }
          }}
          onPickMachine={() => setMachinePickerOpen(true)}
        />
      </View>
      <View style={{ zIndex: 1 }}>
        <CompactionModelCard
          value={current.chief.compactionModel ?? null}
          models={models}
          isAdmin={isAdmin}
          onChange={next => void save({ compactionModel: next })}
        />
      </View>
    </View>
  );

  const renderCharterTab = (current: ChiefData) => editing ? (
    <View className="gap-2">
      <TextInput
        value={charter}
        onChangeText={setCharter}
        multiline
        autoFocus
        numberOfLines={12}
        placeholder={t('chief.charter_placeholder')}
        placeholderTextColor="rgb(var(--text-dim) / 1)"
        className="min-h-64 rounded-md border border-line bg-surface-inset px-3 py-2 text-sm leading-6 text-content"
      />
      <View className="flex flex-row justify-end gap-2">
        <Button small onPress={() => { setCharter(current.chief.charter ?? ''); setEditing(false); }}>{t('common.cancel')}</Button>
        <Button
          small
          variant="primary"
          disabled={busy || charter === (current.chief.charter ?? '')}
          onPress={() => void save({ charter }).then(ok => { if (ok) setEditing(false); })}
        >
          {t('chief.charter_save')}
        </Button>
      </View>
    </View>
  ) : (
    <View className="gap-3">
      {charter.trim() ? (
        <View className="rounded-xl border border-line bg-surface-secondary px-4 py-3">
          <SpecMarkdown content={charter} />
        </View>
      ) : (
        <View className="items-center rounded-xl border border-dashed border-line bg-surface-secondary px-4 py-8">
          <Text className="text-center text-xs text-content-tertiary">{t('chief.charter_empty')}</Text>
        </View>
      )}
      <View className="flex flex-row justify-end">
        <Button small onPress={() => setEditing(true)}>{t('common.edit')}</Button>
      </View>
    </View>
  );

  // The hint, then the agent's own memory list (original entry ~164960–164988).
  const renderMemoryTab = () => actor ? (
    <View className="gap-4">
      <Text className="text-xs leading-5 text-content-tertiary">
        {t('chief.memory_moved_hint')}{' '}
        <Text
          className="font-medium text-indigo-500"
          onPress={() => router.push({ pathname: '/resources/agents/[id]', params: { id: actor.id, name: actor.displayName } })}
        >
          {t('chief.memory_open_agent', { name: actor.displayName })}
        </Text>
      </Text>
      {teamId ? <AgentMemories teamId={teamId} agentId={actor.id} isAdmin={isAdmin} /> : null}
    </View>
  ) : (
    <ListCard>
      <ListRow>
        <Text className="min-w-0 flex-1 text-xs leading-5 text-content-secondary">{t('chief.memory_no_agent')}</Text>
      </ListRow>
    </ListCard>
  );

  const renderWatchesTab = () => followups.length === 0 ? (
    <ListCard>
      <ListRow>
        <Text className="flex-1 text-center text-xs leading-5 text-content-tertiary">{t('chief.followups_empty')}</Text>
      </ListRow>
    </ListCard>
  ) : (
    <View className="gap-3">
      {followups.map(group => (
        <ListCard key={group.threadId}>
          <ListRow onPress={() => openThread(group.threadId)}>
            <Text className="text-xs text-content-dim">#</Text>
            <Text className="min-w-0 flex-1 text-sm font-medium text-content" numberOfLines={1}>{group.title || t('chief.untitled_conversation')}</Text>
            <Text className="text-xs text-content-dim">{group.wakes.length + group.watches.length}</Text>
            <Icon name="chevronRight" size={13} />
          </ListRow>
          {group.wakes.map(wake => (
            <ListRow key={wake.id} onPress={() => openThread(group.threadId)}>
              <Icon name="clock" size={13} />
              <Text className="shrink-0 text-xs font-medium text-content">{nextRunLabel(wake.wakeAt, t, bcp47(locale))}</Text>
              <Text className="min-w-0 flex-1 text-xs text-content-secondary" numberOfLines={1}>{wake.note ?? ''}</Text>
            </ListRow>
          ))}
          {group.watches.map(watch => (
            <ListRow key={watch.todoId}>
              <Text className="min-w-0 flex-1 text-sm text-content" numberOfLines={1}>{`#${watch.seqNum} ${watch.title}`}</Text>
              <PhasePill phase={watch.phase as TodoPhase} />
              <Button small onPress={() => router.push(`/todo/${watch.todoId}`)}>{t('followup_open')}</Button>
              <Button small onPress={() => { if (teamId) void api(`/api/teams/${teamId}/chief/threads/${group.threadId}/watches`, { method: 'DELETE', body: { todoId: watch.todoId } }).then(reload).catch(error => toast.error(localizeApiError(t, error))); }}>{t('followup_unwatch')}</Button>
            </ListRow>
          ))}
        </ListCard>
      ))}
    </View>
  );

  return (
    <PageShell title={t('chief.settings')}>
      <View className="mt-4">
        <Tabs value={tab} tabs={TABS.map(({ key, labelKey }) => ({ key, label: t(labelKey) }))} onChange={setTab} />
      </View>
      {error ? <ErrorNotice message={error} /> : null}
      {!data ? (
        loadError ? (
          <View>
            <ErrorNotice message={loadError} />
            <View className="flex flex-row"><Button small onPress={() => void reload()}>{t('common.retry')}</Button></View>
          </View>
        ) : <LoadingRow label={t('loading')} />
      ) : tab === 'agent' ? renderAgentTab(data)
        : tab === 'charter' ? renderCharterTab(data)
        : tab === 'watches' ? renderWatchesTab()
        : renderMemoryTab()}

      {pickerOpen ? (
        <AgentPickerModal
          title={t('chief.pick_agent')}
          agents={agents}
          models={models ?? []}
          selectedAgentId={actor?.id ?? null}
          onClose={() => setPickerOpen(false)}
          onSelect={agentId => {
            if (agentId === chiefAgent?.agentId) return;
            setChangeTo({ agentId, name: agents.find(agent => agent.id === agentId)?.displayName ?? agentId });
          }}
        />
      ) : null}

      {runtimeSwitch.dialog}

      {changeTo ? (
        <ConfirmDialog
          title={t('chief.change_agent_confirm_title')}
          message={t('chief.change_agent_confirm', { to: changeTo.name })}
          confirmText={t('common.confirm')}
          cancelText={t('common.cancel')}
          busy={busy}
          onClose={() => setChangeTo(null)}
          onConfirm={() => {
            const agentId = changeTo.agentId;
            setChangeTo(null);
            void save({ agent: { agentId, thinkingLevel: null } });
          }}
        />
      ) : null}

      {machinePickerOpen && data ? (
        <Modal title={t('todos.select_machine')} onClose={() => setMachinePickerOpen(false)}>
          <MachinePickList
            machines={machines}
            selectedMachineId={data.chief.machineId ?? null}
            onSelect={machineId => {
              setMachinePickerOpen(false);
              if ((machineId ?? null) !== (data.chief.machineId ?? null)) void save({ machineId });
            }}
          />
        </Modal>
      ) : null}
    </PageShell>
  );
}
