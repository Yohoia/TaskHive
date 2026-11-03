// Agent page, after the original's resources/agents/[id] (web-beautified entry module 1536): the
// header (name, runtime · model · id, role description), tasks in progress, the default run
// configuration (model, thinking level), default skills, and permissions (opt-in tools, team
// secrets, connections). Every change saves on its own, as in the original. Admins switch the
// runtime with the RuntimePicker (confirmed handoff, then the target runtime's first model); the
// memory tab is components/memory/AgentMemories (module 1395).
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { PageShell } from '../../../components/PageShell';
import { Button, ConfirmDialog, LoadingRow, Select, Switch, Tabs, useTabParam } from '../../../components/ui';
import { Icon } from '../../../components/icons';
import { GrantPicker } from '../../../components/resources/GrantPicker';
import { AgentMemories } from '../../../components/memory/AgentMemories';
import { api } from '../../../lib/api';
import { localizeApiError } from '../../../lib/apiErrors';
import { toast } from '../../../lib/toast';
import { avatarInitial } from '../../../../../packages/core/src/avatar';
import { useStore } from '../../../lib/store';
import {
  fetchAgent, fetchModels, loadAgents, loadMcpServers, loadMembers, loadSkills, mcpStore, membersStore, skillsStore,
  sessionStore, subscribeTeamEvents, teamsStore, type AgentActor, type TeamModel,
} from '../../../lib/stores';
import { bcp47, thinkingLabel, thinkingSelectOptions, useT, type TKey } from '../../../lib/i18n';
import { resolveThinkingLevel, thinkingLevelsFor } from '../../../lib/thinking';
import { allRuntimeModels, externalRuntimeOf, runtimeCatalog, runtimeIdOf, runtimeLabel as labelOfRuntime, runtimeNoteKey, type RuntimeId } from '../../../lib/runtimes';
import { useMachines } from '../../../lib/machines';
import { AgentRunPresets } from '../../../components/runtime/RunConfiguration';
import { RuntimePicker, useRuntimeSwitch } from '../../../components/runtime/RuntimePicker';
import {
  AGENT_CONFIGURABLE_TOOLS, AGENT_DESCRIPTION_MAX_CHARS, ALL_SECRETS, MAX_MCP_SERVERS_PER_AGENT, MAX_SKILLS_PER_BUILD,
} from '../../../lib/resources';

type Agent = AgentActor & { tools?: string[]; status?: string };
const TABS = ['overview', 'memory'] as const;

export default function AgentDetailPage() {
  const { t, locale } = useT();
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { teamId } = useStore(teamsStore);
  const skills = useStore(skillsStore);
  const mcpServers = useStore(mcpStore);
  const members = useStore(membersStore);
  const session = useStore(sessionStore).session;
  const [tab, setTab] = useTabParam(TABS);
  const [agent, setAgent] = useState<Agent | null>(null);
  const [missing, setMissing] = useState(false);
  const [models, setModels] = useState<TeamModel[] | null>(null);
  const [listsLoaded, setListsLoaded] = useState(false);
  const [tasks, setTasks] = useState<unknown[] | null>(null);
  const [memoryCount, setMemoryCount] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState('');
  const [editingDescription, setEditingDescription] = useState(false);
  const [description, setDescription] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const reloadAgent = useCallback(async () => {
    if (!teamId || !id) return;
    const row = await fetchAgent(teamId, id);
    if (!row) { setMissing(true); return; }
    setMissing(false);
    setAgent(row as Agent);
  }, [teamId, id]);

  // The skill/connection lists decide which granted ids still exist, so they reload with the agent.
  const reloadAll = useCallback(async () => {
    if (!teamId || !id) return;
    await Promise.all([
      reloadAgent(),
      fetchModels(teamId).then(setModels),
      Promise.all([loadSkills(teamId), loadMcpServers(teamId)]).then(() => setListsLoaded(true)),
      api<unknown[]>(`/api/teams/${encodeURIComponent(teamId)}/agents/${encodeURIComponent(id)}/tasks`).then(setTasks, () => setTasks([])),
      api<Record<string, number>>(`/api/teams/${encodeURIComponent(teamId)}/agents/memory-counts`).then(counts => setMemoryCount(counts?.[id] ?? 0), () => setMemoryCount(null)),
    ]);
  }, [teamId, id, reloadAgent]);

  useFocusEffect(useCallback(() => { void reloadAll(); }, [reloadAll]));

  useEffect(() => subscribeTeamEvents(event => {
    if (event.type === 'reconnect') void reloadAll();
    else if ((event.type === 'member' || event.type === 'member_delete') && (event.actorId === id || (event.doc as { actorId?: string } | undefined)?.actorId === id)) void reloadAgent();
  }), [id, reloadAll, reloadAgent]);

  // The stat strip follows the memory tab's list (the original refetches the counts on leaving it).
  const onMemoryCount = useCallback((count: number) => setMemoryCount(count), []);
  const isAdmin = members.find(member => member.actorId === session?.esUserId)?.role !== 'member';
  const { machines } = useMachines(teamId);
  const runtimeSwitch = useRuntimeSwitch(models, machines);

  const skillIds = new Set(skills.map(skill => skill.id));
  const serverIds = new Set(mcpServers.map(server => server.id));

  // One PATCH per change; grant lists only ever carry ids the team still has.
  const patch = async (body: Record<string, unknown>, key?: string): Promise<boolean> => {
    if (!teamId || !id) return false;
    const clean = { ...body };
    if (Array.isArray(clean.skills)) clean.skills = (clean.skills as string[]).filter(skill => skillIds.has(skill));
    if (Array.isArray(clean.mcpServers)) clean.mcpServers = (clean.mcpServers as string[]).filter(server => serverIds.has(server));
    setSaving(true);
    setPending(key ?? null);
    setError(null);
    try {
      await api(`/api/teams/${encodeURIComponent(teamId)}/agents/${encodeURIComponent(id)}`, { method: 'PATCH', body: clean });
      await reloadAgent();
      void loadMembers(teamId);
      void loadAgents(teamId);
      return true;
    } catch (cause) {
      setError(localizeApiError(t, cause));
      return false;
    } finally {
      setSaving(false);
      setPending(null);
    }
  };

  const remove = async () => {
    if (!teamId || !id) return;
    setDeleting(true);
    try {
      await api(`/api/teams/${encodeURIComponent(teamId)}/agents/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await loadMembers(teamId);
      setConfirmDelete(false);
      if (router.canGoBack()) router.back();
      else router.replace('/team');
    } catch (cause) {
      toast.error(localizeApiError(t, cause));
    } finally {
      setDeleting(false);
    }
  };

  if (missing) {
    return (
      <PageShell title={t('agent_modal.heading')}>
        <Text className="mt-6 text-center text-sm text-content-tertiary">{t('agent_modal.heading')} · 404</Text>
      </PageShell>
    );
  }
  if (!agent) {
    return <PageShell title={t('agent_modal.heading')}><LoadingRow label={t('loading')} /></PageShell>;
  }

  // The pi catalog for the built-in runtime; an external runtime lists what its CLI reported.
  const external = externalRuntimeOf(agent);
  const catalog = runtimeCatalog(runtimeIdOf(agent), models, machines);
  const levels = thinkingLevelsFor(allRuntimeModels(models, machines), agent);
  const levelList = levels ?? [];
  const thinkingValue = resolveThinkingLevel(agent.thinkingLevel, levels);
  const modelKnown = !!models && models.some(model => model.provider === agent.provider && (model.modelId ?? model.id) === agent.modelId);
  const modelUnavailable = !external && !!models && models.length > 0 && !!agent.provider && !modelKnown;
  const modelRetired = modelUnavailable && !!models?.some(model => model.provider === agent.provider);
  const locked = !!agent.locked || !!members.find(member => member.actorId === id && (member.actor as { locked?: boolean } | null)?.locked);
  const tools = (agent.tools ?? []).filter(tool => (AGENT_CONFIGURABLE_TOOLS as readonly string[]).includes(tool));
  const secretsOn = !!agent.secrets?.length;
  const runtimeLabel = labelOfRuntime(t, agent.runtime);
  const changeRuntime = async (runtime: RuntimeId) => {
    if (runtime === runtimeIdOf(agent)) return;
    const target = await runtimeSwitch.request(runtime);
    if (target) await patch({ ...target });
  };

  return (
    <PageShell title={agent.displayName || t('agent_modal.heading')}>
      <View className="mt-4 gap-4">
        <Pressable accessibilityRole="link" onPress={() => router.push('/team')} className="flex flex-row items-center gap-1.5 self-start">
          <Icon name="person" size={13} />
          <Text className="text-xs font-medium text-content-secondary">{t('agent_modal.all_agents')}</Text>
          <Icon name="chevronRight" size={12} />
        </Pressable>

        <View className="overflow-hidden rounded-2xl border border-line bg-surface">
          <View className="items-center gap-2 px-4 pb-4 pt-6">
            <View className="h-16 w-16 items-center justify-center rounded-full bg-accent/15">
              <Text className="text-2xl font-semibold text-accent">{avatarInitial(agent).toUpperCase()}</Text>
            </View>
            {editingName ? (
              <View className="w-full max-w-sm flex-row items-center gap-2">
                <TextInput value={name} onChangeText={setName} autoFocus className="h-9 min-w-0 flex-1 rounded-md border border-line bg-surface-inset px-3 text-sm text-content" />
                <Button small onPress={() => { setEditingName(false); setName(agent.displayName); }}>{t('common.cancel')}</Button>
                <Button small variant="primary" disabled={saving || !name.trim()} onPress={() => void patch({ displayName: name.trim() }).then(ok => ok && setEditingName(false))}>
                  {t('agent_modal.save')}
                </Button>
              </View>
            ) : (
              <View className="flex flex-row items-center gap-1.5">
                <Text className="text-lg font-semibold text-content">{agent.displayName || '—'}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel={t('common.edit')} onPress={() => { setName(agent.displayName); setEditingName(true); }} className="rounded p-1 hover:bg-surface-hover">
                  <Icon name="pencil" size={12} />
                </Pressable>
              </View>
            )}
            <View className="flex flex-row flex-wrap items-center justify-center gap-2">
              <View className="flex flex-row items-center gap-1 rounded-full bg-surface-secondary px-2 py-0.5">
                <Text className="text-[11px] text-content-secondary">{runtimeLabel}</Text>
              </View>
              {agent.modelId ? <Text className="font-mono text-[11px] text-content-tertiary" numberOfLines={1}>{agent.modelId}</Text> : null}
              <Text className="font-mono text-[11px] text-content-dim" selectable numberOfLines={1}>{agent.id}</Text>
              {agent.status && agent.status !== 'active' ? <Text className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-600">{agent.status}</Text> : null}
            </View>
            {editingDescription ? (
              <View className="mt-1 w-full gap-1.5">
                <Text className="text-xs text-content-tertiary">{t('agent_modal.description_desc')}</Text>
                <TextInput
                  value={description}
                  onChangeText={value => setDescription(value.slice(0, AGENT_DESCRIPTION_MAX_CHARS))}
                  placeholder={t('agent_modal.description_placeholder')}
                  placeholderTextColor="rgb(var(--text-dim) / 1)"
                  multiline
                  numberOfLines={4}
                  autoFocus
                  className="min-h-24 rounded-md border border-line bg-surface-inset px-3 py-2 text-sm text-content"
                />
                <View className="flex flex-row justify-end gap-2">
                  <Button small onPress={() => { setEditingDescription(false); setDescription(agent.description ?? ''); }}>{t('common.cancel')}</Button>
                  <Button small variant="primary" disabled={saving} onPress={() => void patch({ description: description.trim() }).then(ok => ok && setEditingDescription(false))}>
                    {t('agent_modal.save')}
                  </Button>
                </View>
              </View>
            ) : (
              <View className="flex max-w-xl flex-row items-start gap-1.5">
                <Text className={`shrink text-center text-sm leading-5 ${agent.description ? 'text-content-secondary' : 'text-content-dim'}`}>
                  {agent.description || t('agent_modal.description_desc')}
                </Text>
                <Pressable accessibilityRole="button" accessibilityLabel={t('agent_modal.description_heading')} onPress={() => { setDescription(agent.description ?? ''); setEditingDescription(true); }} className="rounded p-1 hover:bg-surface-hover">
                  <Icon name="pencil" size={12} />
                </Pressable>
              </View>
            )}
          </View>
          <View className="flex flex-row border-t border-line">
            <Stat value={memoryCount === null ? '—' : String(memoryCount)} label={t('team.agent_stat_memories')} />
            <Stat value={String((agent.skills ?? []).filter(skill => skillIds.has(skill)).length)} label={t('agent_modal.stat_skills')} divided />
            <Stat
              value={agent.createdAt ? new Date(agent.createdAt).toLocaleDateString(bcp47(locale), { year: 'numeric', month: 'short' }) : '—'}
              label={t('fields.created')}
              divided
            />
          </View>
        </View>

        <Tabs value={tab} tabs={[{ key: 'overview', label: t('agent_modal.overview_tab') }, { key: 'memory', label: t('agent_modal.memory_tab') }]} onChange={setTab} />
        {error ? <Text className="text-xs text-danger">{error}</Text> : null}

        {tab === 'overview' ? (
          <View className="gap-4">
            <Section label={`${t('agent_modal.in_progress')}${tasks?.length ? ` · ${tasks.length}` : ''}`}>
              {tasks === null ? <LoadingRow label={t('loading')} /> : (
                <Text className="px-4 py-3.5 text-xs text-content-dim">{t('agent_modal.no_active_tasks')}</Text>
              )}
            </Section>

            <Section label={t('agent_modal.config_heading')} raised="z-10">
              <InfoRow label={t('create_agent.runtime_label')} raised="z-30">
                {isAdmin ? <RuntimePicker value={agent.runtime} machines={machines} disabled={saving} onChange={runtime => void changeRuntime(runtime)} /> : <Text className="text-sm text-content-secondary">{runtimeLabel}</Text>}
              </InfoRow>
              {external ? <Text className="bg-surface-secondary px-4 pb-3.5 pt-2.5 text-[11px] leading-4 text-content-dim">{t(runtimeNoteKey(external))}</Text> : null}
              <InfoRow label={t('fields.model')} raised="z-20">
                {isAdmin && catalog.length > 0 ? (
                  <View className="w-64 max-w-full">
                    <Select
                      value={agent.provider && agent.modelId ? `${agent.provider}/${agent.modelId}` : ''}
                      options={catalog.map(model => ({ value: `${model.provider}/${model.modelId ?? model.id}`, label: model.label ?? model.modelId ?? model.id ?? '', hint: external ? undefined : model.provider }))}
                      placeholder={agent.modelId || '—'}
                      disabled={saving}
                      onChange={value => {
                        const model = catalog.find(row => `${row.provider}/${row.modelId ?? row.id}` === value);
                        if (!model || (model.provider === agent.provider && (model.modelId ?? model.id) === agent.modelId)) return;
                        const modelId = model.modelId ?? model.id;
                        // An external runtime keeps a thinking level the new model also offers (module 1536).
                        const keep = !!external && !!agent.thinkingLevel && (model.supportedThinkingLevels ?? []).includes(agent.thinkingLevel);
                        void patch({ provider: model.provider, modelId, ...(keep ? {} : { thinkingLevel: null }) });
                      }}
                    />
                  </View>
                ) : (
                  <Text className="text-sm text-content-secondary">{agent.modelId || '—'}</Text>
                )}
              </InfoRow>
              {modelUnavailable ? (
                <Notice>{t(modelRetired ? 'agent_modal.model_retired' : 'agent_modal.model_unconfigured', { model: `${agent.provider}/${agent.modelId}` })}</Notice>
              ) : null}
              {locked ? <Notice>{t('agent_modal.locked_notice')}</Notice> : null}
              <InfoRow label={t('fields.thinking')} last raised="z-10">
                {levelList.length > 1 ? (
                  <View className="w-48 max-w-full">
                    <Select
                      value={thinkingValue}
                      options={thinkingSelectOptions(t, levelList)}
                      disabled={saving}
                      onChange={value => { if (value !== thinkingValue) void patch({ thinkingLevel: value || null }); }}
                    />
                  </View>
                ) : (
                  <Text className="text-sm text-content-secondary">
                    {levels?.length === 0 ? t('thinking.unsupported') : thinkingLabel(t, thinkingValue || null)}
                  </Text>
                )}
              </InfoRow>
            </Section>

            <AgentRunPresets agent={agent} models={models} machines={machines} disabled={saving} readOnly={!isAdmin} onPatch={patch} />

            <Section label={t('agent_modal.skills_heading')}>
              <View className="gap-2 px-4 py-3.5">
                <Text className="text-[11px] leading-4 text-content-tertiary">{t('agent_modal.skills_desc')}</Text>
                {listsLoaded ? (
                  <GrantPicker
                    title={t('agent_modal.skills_heading')}
                    icon="puzzle"
                    items={skills.map(skill => ({ id: skill.id, name: skill.name, description: skill.description }))}
                    selected={agent.skills ?? []}
                    saving={saving}
                    max={MAX_SKILLS_PER_BUILD}
                    emptyText={t('agent_modal.skills_empty')}
                    noneInTeamText={t('agent_modal.skills_none_in_team')}
                    removeConfirm={skillName => t('agent_modal.skill_remove_confirm', { name: skillName })}
                    onChange={ids => void patch({ skills: ids })}
                  />
                ) : null}
              </View>
            </Section>

            <Section label={t('agent_modal.access_heading')}>
              {AGENT_CONFIGURABLE_TOOLS.map(tool => {
                const on = tools.includes(tool);
                return (
                  <ToggleRow
                    key={tool}
                    label={t(`agent_modal.tool_${tool}_label` as TKey)}
                    desc={t(`agent_modal.tool_${tool}_desc` as TKey)}
                    on={on}
                    busy={saving || pending === tool}
                    onToggle={() => void patch({ tools: on ? tools.filter(item => item !== tool) : [...tools, tool] }, tool)}
                  />
                );
              })}
              <ToggleRow
                label={t('agent_modal.secrets_label')}
                desc={t('agent_modal.secrets_desc')}
                on={secretsOn}
                busy={saving || pending === ALL_SECRETS}
                onToggle={() => void patch({ secrets: secretsOn ? [] : [ALL_SECRETS] }, ALL_SECRETS)}
              />
              <Text className="px-4 py-2 text-[11px] leading-4 text-content-dim">{t('agent_tools_local')}</Text>
              <View className="gap-2 px-4 py-3.5">
                <View>
                  <Text className="text-sm text-content">{t('agent_modal.mcp_servers_heading')}</Text>
                  <Text className="mt-0.5 text-[11px] leading-4 text-content-tertiary">{t('agent_modal.mcp_servers_desc')}</Text>
                </View>
                {listsLoaded ? (
                  <GrantPicker
                    title={t('agent_modal.mcp_servers_heading')}
                    icon="grid"
                    items={mcpServers.map(server => ({ id: server.id, name: server.label, description: server.description }))}
                    selected={agent.mcpServers ?? []}
                    saving={saving}
                    max={MAX_MCP_SERVERS_PER_AGENT}
                    emptyText={t('agent_modal.mcp_servers_empty')}
                    noneInTeamText={t('agent_modal.mcp_servers_none_in_team')}
                    onChange={ids => void patch({ mcpServers: ids })}
                  />
                ) : null}
              </View>
            </Section>

            <Button variant="danger" disabled={deleting} onPress={() => setConfirmDelete(true)}>{t('agent_modal.remove')}</Button>
          </View>
        ) : (
          teamId ? <AgentMemories teamId={teamId} agentId={agent.id} isAdmin={isAdmin} onCount={onMemoryCount} /> : null
        )}
      </View>

      {runtimeSwitch.dialog}
      {confirmDelete ? (
        <ConfirmDialog
          title={t('agent_modal.remove_title')}
          message={t('agent_modal.remove_confirm', { name: agent.displayName || t('agent_modal.heading') })}
          confirmText={t('common.delete')}
          cancelText={t('common.cancel')}
          danger
          busy={deleting}
          onConfirm={() => void remove()}
          onClose={() => setConfirmDelete(false)}
        />
      ) : null}
    </PageShell>
  );
}

function Stat({ value, label, divided }: { value: string; label: string; divided?: boolean }) {
  return (
    <View className={`flex-1 items-center gap-0.5 px-2 py-3 ${divided ? 'border-l border-line' : ''}`}>
      <Text className="text-base font-semibold tracking-tight text-content" numberOfLines={1}>{value}</Text>
      <Text className="text-[10px] uppercase tracking-wider text-content-tertiary" numberOfLines={1}>{label}</Text>
    </View>
  );
}

function Section({ label, children, raised }: { label: string; children: ReactNode; raised?: string }) {
  return (
    <View className={`gap-2 ${raised ?? ''}`}>
      <Text className="px-1 text-xs font-medium text-content-tertiary">{label}</Text>
      <View className="rounded-xl border border-line bg-surface-secondary">{children}</View>
    </View>
  );
}

// `raised` keeps a row's dropdown above the rows after it.
function InfoRow({ label, children, last, raised }: { label: string; children: ReactNode; last?: boolean; raised?: string }) {
  return (
    <View className={`flex flex-row items-center gap-3 px-4 py-2.5 ${last ? '' : 'border-b border-line'} ${raised ?? ''}`}>
      <Text className="w-24 text-xs text-content-tertiary">{label}</Text>
      <View className="flex-1 items-end">{children}</View>
    </View>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <View className="border-b border-line bg-amber-500/10 px-4 py-2.5">
      <Text className="text-xs leading-5 text-amber-700 dark:text-amber-400">{children}</Text>
    </View>
  );
}

function ToggleRow({ label, desc, on, busy, onToggle }: { label: string; desc: string; on: boolean; busy: boolean; onToggle: () => void }) {
  return (
    <View className="flex flex-row items-center gap-3 border-b border-line px-4 py-3.5">
      <View className="flex-1">
        <Text className="text-sm text-content">{label}</Text>
        <Text className="mt-0.5 text-[11px] leading-4 text-content-tertiary">{desc}</Text>
      </View>
      <Switch value={on} disabled={busy} onChange={onToggle} label={label} />
    </View>
  );
}
