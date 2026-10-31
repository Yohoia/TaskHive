// The team members view (original TeamMembersTab + TeamOrgChart, entry modules 1603/1154): a
// "N members" header with the plan badge and the grid / org-chart toggle, then either a card
// grid (avatar, captain / Chief badges, runtime · model · thinking, connection / skill / memory /
// tool counts, an "add agent" tile) or the chart (Chief on the left, every other agent wired to
// it). `/team` shows agents only; team settings → Members shows everyone in the grid. Members
// reload on todo events (debounced), as the original does to refresh task counts.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import Svg, { Circle, Path } from 'react-native-svg';
import { Icon, type IconName } from '../icons';
import { AgentAvatar } from './AgentAvatar';
import { CreateAgentModal } from './CreateAgentModal';
import { Segmented } from '../settings/rows';
import { actorName } from '../../../../packages/core/src/avatar';
import { findModel, isModelUnavailable } from '../../lib/chief';
import { fetchMemoryCounts, setTeamMembersLayout, teamLayoutStore, type TeamMembersLayout } from '../../lib/settings';
import { useStore } from '../../lib/store';
import {
  fetchChief, loadMcpServers, loadMembers, loadSkills, mcpStore, membersStore, sessionStore, skillsStore,
  subscribeTeamEvents, type AgentActor, type Member, type TeamModel,
} from '../../lib/stores';
import { thinkingLabel, useT, type TKey, type Translate } from '../../lib/i18n';

const CARD_MIN_HEIGHT = 78;
const NODE_HEIGHT = 56;
const NODE_GAP = 8;
const CONNECTOR_W = 72;
const NODE_MAX_W = 280;
const NODE_MIN_W = 132;

type AgentLike = AgentActor & { tools?: string[]; activeTaskCount?: number };
const agentOf = (member: Member): AgentLike | null => (member.memberType === 'agent' && member.actor ? (member.actor as unknown as AgentLike) : null);

function modelLine(t: Translate, models: TeamModel[], agent: AgentLike): string {
  const model = findModel(models, agent);
  return [model?.label ?? agent.modelId, thinkingLabel(t, agent.thinkingLevel)].filter(Boolean).join(' · ');
}

export function TeamMembers({ teamId, models, agentsOnly, layout: fixedLayout }: {
  teamId: string; models: TeamModel[]; agentsOnly?: boolean; layout?: TeamMembersLayout;
}) {
  const { t } = useT();
  const members = useStore(membersStore);
  const storedLayout = useStore(teamLayoutStore);
  const layout = fixedLayout ?? storedLayout;
  const session = useStore(sessionStore).session;
  const servers = useStore(mcpStore);
  const skills = useStore(skillsStore);
  const [loaded, setLoaded] = useState(false);
  const [chiefId, setChiefId] = useState<string | null>(null);
  const [memoryCounts, setMemoryCounts] = useState<Record<string, number> | null>(null);
  const [creating, setCreating] = useState(false);

  const reload = useCallback(async () => {
    await loadMembers(teamId);
    setLoaded(true);
  }, [teamId]);
  const reloadCounts = useCallback(async () => {
    setMemoryCounts(await fetchMemoryCounts(teamId));
  }, [teamId]);

  useEffect(() => {
    void reload();
    void fetchChief(teamId).then(data => setChiefId(data?.agentActor?.id ?? null));
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = subscribeTeamEvents(event => {
      if (event.type !== 'todo' && event.type !== 'todo_delete' && event.type !== 'reconnect') return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { void reload(); void reloadCounts(); }, 1500);
    });
    return () => { if (timer) clearTimeout(timer); unsubscribe(); };
  }, [teamId, reload, reloadCounts]);
  useEffect(() => {
    if (layout !== 'list') return;
    void reloadCounts();
    void loadMcpServers(teamId);
    void loadSkills(teamId);
  }, [layout, teamId, reloadCounts]);

  const me = members.find(member => member.memberType === 'user' && member.actorId === session?.esUserId);
  const isAdmin = me?.role === 'admin';
  const shown = useMemo(() => {
    const rows = agentsOnly ? members.filter(member => member.memberType !== 'user') : members;
    return [
      ...rows.filter(member => member.memberType === 'user'),
      ...rows.filter(member => member.memberType !== 'user' && member.actorId === chiefId),
      ...rows.filter(member => member.memberType !== 'user' && member.actorId !== chiefId),
    ];
  }, [members, agentsOnly, chiefId]);
  const connectionLabels = useMemo(() => new Map(servers.map(row => [row.id, row.label])), [servers]);
  const skillNames = useMemo(() => new Map(skills.map(row => [row.id, row.name])), [skills]);

  const header = (
    <View className="flex-row items-center gap-2">
      <View className="min-w-0 flex-1 flex-row items-center gap-2">
        <Text className="text-[11px] font-medium uppercase tracking-wide text-content-tertiary">{`${shown.length} ${t('team.members_count')}`}</Text>
        {fixedLayout == null ? (
          <View className="rounded-full bg-surface-tertiary px-1.5 py-px">
            <Text className="text-[10px] font-medium text-content-tertiary">{t('local_plan')}</Text>
          </View>
        ) : null}
      </View>
      {fixedLayout == null ? (
        <Segmented
          value={layout}
          onChange={setTeamMembersLayout}
          options={[
            { key: 'list', a11yLabel: 'grid', label: <View className={layout === 'list' ? 'text-content' : 'text-content-tertiary'}><Icon name="grid" size={14} /></View> },
            { key: 'chart', a11yLabel: 'chart', label: <View className={layout === 'chart' ? 'text-content' : 'text-content-tertiary'}><Icon name="orgChart" size={14} /></View> },
          ]}
        />
      ) : null}
    </View>
  );

  const modal = creating ? (
    <CreateAgentModal teamId={teamId} models={models} onClose={() => setCreating(false)} onCreated={() => reload()} />
  ) : null;

  if (!loaded) return <MembersSkeleton />;
  if (shown.length === 0 && !isAdmin) {
    return <Text className="py-10 text-center text-sm text-content-tertiary">{t('team.no_members_empty')}</Text>;
  }

  if (layout === 'chart') {
    return (
      <View className="grow gap-1.5">
        {header}
        <View className="grow justify-center py-3">
          <OrgChart
            members={shown.filter(member => member.memberType !== 'user')}
            chiefId={chiefId}
            models={models}
            onCreateAgent={isAdmin ? () => setCreating(true) : undefined}
          />
        </View>
        {modal}
      </View>
    );
  }

  return (
    <View className="gap-1.5">
      {header}
      <View className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-2">
        {shown.map(member => (
          <MemberCard
            key={member.id}
            member={member}
            models={models}
            isChief={!!chiefId && member.actorId === chiefId}
            memoryCount={memoryCounts ? (memoryCounts[member.actorId] ?? 0) : null}
            connectionLabels={connectionLabels}
            skillNames={skillNames}
          />
        ))}
        {isAdmin ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setCreating(true)}
            style={{ minHeight: CARD_MIN_HEIGHT }}
            className="flex-1 flex-row items-center gap-3 rounded-xl border border-dashed border-line bg-surface px-3.5 py-3 hover:border-line-strong active:bg-surface-secondary"
          >
            <View className="h-7 w-7 shrink-0 items-center justify-center rounded-full border border-dashed border-line-strong text-content-dim">
              <Icon name="plus" size={14} />
            </View>
            <Text className="text-[13px] font-medium text-content-dim" numberOfLines={1}>{t('team.add_member_agent')}</Text>
          </Pressable>
        ) : null}
      </View>
      {modal}
    </View>
  );
}

function Badge({ label, className, icon, iconClass }: { label: string; className: string; icon: IconName; iconClass: string }) {
  return (
    <View accessibilityLabel={label} className={`shrink-0 rounded-full p-[3px] ${className} ${iconClass}`}>
      <Icon name={icon} size={12} />
    </View>
  );
}

function RuntimeBadge() {
  const { t } = useT();
  return <Badge label={t('create_agent.runtime_pi')} className="bg-surface-secondary" icon="pi" iconClass="text-content" />;
}

function ChiefBadge() {
  const { t } = useT();
  return <Badge label={t('chief.title')} className="bg-indigo-500/10" icon="chief" iconClass="text-indigo-600 dark:text-indigo-400" />;
}

function MetaStats({ agent, memories, connectionLabels, skillNames }: {
  agent: AgentLike; memories: number | null; connectionLabels: Map<string, string>; skillNames: Map<string, string>;
}) {
  const { t } = useT();
  const stats: { icon: IconName; count: number; label: string; names?: string[] }[] = [
    { icon: 'plug', count: agent.mcpServers?.length ?? 0, label: t('team.agent_stat_connections'), names: agent.mcpServers?.flatMap(id => connectionLabels.get(id) ?? []) },
    { icon: 'puzzle', count: agent.skills?.length ?? 0, label: t('team.agent_stat_skills'), names: agent.skills?.flatMap(id => skillNames.get(id) ?? []) },
    { icon: 'brain', count: memories ?? 0, label: t('team.agent_stat_memories') },
    { icon: 'wrench', count: agent.tools?.length ?? 0, label: t('team.agent_stat_tools'), names: agent.tools?.map(tool => t(`agent_modal.tool_${tool}_label` as TKey)) },
  ];
  return (
    <View className="min-w-0 flex-row items-center gap-3" style={{ height: 14 }}>
      {stats.filter(stat => stat.count > 0).map(stat => (
        <View
          key={stat.label}
          accessible
          accessibilityLabel={stat.names?.length ? `${stat.label} ${stat.count} · ${stat.names.join(', ')}` : `${stat.label} ${stat.count}`}
          className="flex-row items-center gap-1"
        >
          <View className="text-content-dim"><Icon name={stat.icon} size={11} /></View>
          <Text className="text-[10px] tabular-nums text-content-tertiary">{stat.count}</Text>
        </View>
      ))}
    </View>
  );
}

function MemberCard({ member, models, isChief, memoryCount, connectionLabels, skillNames }: {
  member: Member; models: TeamModel[]; isChief: boolean; memoryCount: number | null;
  connectionLabels: Map<string, string>; skillNames: Map<string, string>;
}) {
  const { t } = useT();
  const router = useRouter();
  const actor = member.actor ?? null;
  const agent = agentOf(member);
  const name = (actor && actorName(actor)) || '—';
  const email = actor?.type === 'user' ? actor.email ?? '' : '';
  const unavailable = isModelUnavailable(models, agent);
  const line = agent ? modelLine(t, models, agent) : '';
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(agent ? `/resources/agents/${member.actorId}` : `/resources/members/${member.actorId}`)}
      style={{ minHeight: CARD_MIN_HEIGHT }}
      className={`flex-1 rounded-xl border border-line bg-surface hover:border-line-strong active:bg-surface-secondary ${agent?.locked ? 'opacity-60' : ''}`}
    >
      <View className="flex-1 flex-row items-center gap-3 px-3.5 py-3">
        <View className="shrink-0">
          <AgentAvatar actor={actor ? { ...actor, id: member.actorId } : null} px={40} />
          {(agent?.activeTaskCount ?? 0) > 0 ? <View className="absolute -bottom-px -right-px h-3 w-3 rounded-full border-2 border-surface bg-emerald-500" /> : null}
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="min-w-0 flex-row items-center gap-1">
            <Text className="shrink text-xs font-medium text-content" numberOfLines={1}>{name}</Text>
            {member.role === 'admin' ? (
              <View className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-px">
                <Text className="text-[10px] font-medium text-amber-600 dark:text-amber-400">{t('team.role_captain')}</Text>
              </View>
            ) : null}
            {isChief ? <ChiefBadge /> : null}
            {agent?.locked ? <Badge label={t('team.agent_locked')} className="bg-amber-500/10" icon="circleSlash" iconClass="text-amber-600 dark:text-amber-400" /> : null}
          </View>
          {agent ? (
            <View className="min-w-0 flex-row items-center gap-1">
              <RuntimeBadge />
              <Text className={`shrink font-mono text-[10px] ${unavailable ? 'text-amber-500' : 'text-content-dim'}`} numberOfLines={1}>{line}</Text>
            </View>
          ) : null}
          {agent ? <MetaStats agent={agent} memories={memoryCount} connectionLabels={connectionLabels} skillNames={skillNames} /> : null}
          {!agent && email ? <Text className="text-xs text-content-tertiary" numberOfLines={1}>{email}</Text> : null}
        </View>
      </View>
    </Pressable>
  );
}

function ChartNode({ actor, actorId, name, subtitle, amber, chief, onPress }: {
  actor: Member['actor'] | AgentActor | null; actorId: string; name: string; subtitle: string; amber: boolean; chief?: boolean; onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={{ height: NODE_HEIGHT }} className="flex-row items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-2 active:bg-surface-secondary">
      <View className="shrink-0"><AgentAvatar actor={actor ? { ...actor, id: actorId } : null} px={40} /></View>
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="min-w-0 flex-row items-center gap-1">
          <Text className="shrink text-xs font-medium text-content" numberOfLines={1}>{name}</Text>
          {chief ? <ChiefBadge /> : null}
        </View>
        <View className="min-w-0 flex-row items-center gap-1">
          <RuntimeBadge />
          {subtitle ? <Text className={`shrink font-mono text-[10px] ${amber ? 'text-amber-500' : 'text-content-dim'}`} numberOfLines={1}>{subtitle}</Text> : null}
        </View>
      </View>
    </Pressable>
  );
}

function AddNode({ onPress }: { onPress: () => void }) {
  const { t } = useT();
  return (
    <Pressable onPress={onPress} style={{ height: NODE_HEIGHT }} className="flex-row items-center gap-2 rounded-lg border border-dashed border-line bg-surface px-2.5 py-2 active:bg-surface-secondary">
      <View className="h-10 w-10 shrink-0 items-center justify-center rounded-full border border-dashed border-line-strong text-content-dim">
        <Icon name="plus" size={12} />
      </View>
      <Text className="shrink text-xs font-medium text-content-dim" numberOfLines={1}>{t('team.add_member_agent')}</Text>
    </Pressable>
  );
}

// Curves from the Chief's midpoint to each row of the agent column, with end dots.
function Connector({ count }: { count: number }) {
  const height = count * NODE_HEIGHT + Math.max(0, count - 1) * NODE_GAP;
  const mid = height / 2;
  const ends = Array.from({ length: count }, (_, index) => 64 * index + 28);
  const d = ends.map(y => `M0 ${mid} C${CONNECTOR_W / 2} ${mid} ${CONNECTOR_W / 2} ${y} ${CONNECTOR_W} ${y}`).join(' ');
  return (
    <Svg width={CONNECTOR_W} height={height} style={{ overflow: 'visible', flexShrink: 0 }}>
      <Path d={d} stroke="#6366f1" strokeWidth={1.25} strokeLinecap="round" fill="none" />
      <Circle cx={0} cy={mid} r={2.5} fill="#6366f1" />
      {ends.map(y => <Circle key={y} cx={CONNECTOR_W} cy={y} r={2.5} fill="#6366f1" />)}
    </Svg>
  );
}

function OrgChart({ members, chiefId, models, onCreateAgent }: {
  members: Member[]; chiefId: string | null; models: TeamModel[]; onCreateAgent?: () => void;
}) {
  const { t } = useT();
  const router = useRouter();
  const [width, setWidth] = useState(0);
  const chief = members.find(member => member.actorId === chiefId) ?? null;
  const others = members.filter(member => member.actorId !== chiefId);
  const slots = others.length + (onCreateAgent ? 1 : 0);
  const nodeW = Math.round(Math.min(NODE_MAX_W, Math.max(NODE_MIN_W, (width - CONNECTOR_W) / 2)));
  const node = (member: Member, isChief = false) => {
    const agent = agentOf(member);
    return (
      <ChartNode
        key={member.id}
        actor={member.actor ?? null}
        actorId={member.actorId}
        name={(member.actor && actorName(member.actor)) || '—'}
        subtitle={agent ? modelLine(t, models, agent) : ''}
        amber={isModelUnavailable(models, agent)}
        chief={isChief}
        onPress={() => router.push(`/resources/agents/${member.actorId}`)}
      />
    );
  };
  const column = (
    <View className="shrink-0" style={{ width: nodeW, gap: NODE_GAP }}>
      {others.map(member => node(member))}
      {onCreateAgent ? <AddNode onPress={onCreateAgent} /> : null}
    </View>
  );
  return (
    <View className="w-full items-center" onLayout={event => setWidth(event.nativeEvent.layout.width)}>
      {!width ? null : chief ? (
        <View className="flex-row items-center">
          <View className="shrink-0" style={{ width: nodeW }}>{node(chief, true)}</View>
          {slots > 0 ? <Connector count={slots} /> : null}
          {slots > 0 ? column : null}
        </View>
      ) : slots > 0 ? column : null}
    </View>
  );
}

function MembersSkeleton() {
  return (
    <View className="gap-1.5">
      <View className="h-3 w-24 rounded bg-surface-tertiary" />
      <View className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-2">
        {[0, 1, 2, 3].map(index => (
          <View key={index} style={{ minHeight: CARD_MIN_HEIGHT }} className="flex-row items-center gap-3 rounded-xl border border-line bg-surface px-3.5 py-3">
            <View className="h-10 w-10 shrink-0 rounded-full bg-surface-tertiary" />
            <View className="min-w-0 flex-1 gap-2">
              <View className="h-3.5 w-24 rounded bg-surface-tertiary" />
              <View className="h-2.5 w-32 rounded bg-surface-tertiary" />
              <View className="h-2.5 w-20 rounded bg-surface-tertiary" />
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}
