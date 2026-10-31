// /team/settings (original team settings route, entry module 1607): tabs Info / Plan / Members /
// Machines synced with `?tab=` (`?team=` switches team first). Info holds the name (admins edit
// inline), the copyable team ID, the created time, the plan and the agent avatar style grid
// (saved on click). Plan explains the local build instead of billing and shows the team's usage
// from /api/teams/:id/plan; Members is the full member grid; Machines lists registered machines
// (none locally — the empty state says why).
import { useCallback, useEffect, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { PageShell } from '../../components/PageShell';
import { Button, ListRow, Tabs, useTabParam } from '../../components/ui';
import { Icon, type IconName } from '../../components/icons';
import { CopyIconButton, ErrorNotice, IconButton, InfoList, InfoRow, LocalNote } from '../../components/settings/rows';
import { AvatarStyleGrid } from '../../components/team/AvatarStyleGrid';
import { TeamMembers } from '../../components/team/TeamMembers';
import { DEFAULT_AVATAR_STYLE } from '../../../../packages/types/src/avatar';
import { api } from '../../lib/api';
import { localizeApiError } from '../../lib/apiErrors';
import { fetchTeamPlan, patchTeam, type TeamPlan } from '../../lib/settings';
import { useStore } from '../../lib/store';
import { fetchModels, loadTeams, membersStore, sessionStore, switchTeam, teamsStore, type Team, type TeamModel } from '../../lib/stores';
import { toast } from '../../lib/toast';
import { bcp47, useT, type MessageKey } from '../../lib/i18n';

const TABS = [
  { key: 'general', labelKey: 'team.info_tab' },
  { key: 'plan', labelKey: 'team.plan_label' },
  { key: 'members', labelKey: 'team.members_tab' },
  { key: 'machines', labelKey: 'team.machines_tab' },
] as const satisfies readonly { key: string; labelKey: MessageKey }[];
type TeamTab = (typeof TABS)[number]['key'];

export default function TeamSettingsPage() {
  const { t } = useT();
  const params = useLocalSearchParams<{ team?: string | string[] }>();
  const { teams, teamId } = useStore(teamsStore);
  const team = teams.find(candidate => candidate.id === teamId) ?? null;
  const [tab, setTab] = useTabParam<TeamTab>(TABS.map(({ key }) => key));
  const [models, setModels] = useState<TeamModel[]>([]);
  const [error, setError] = useState<string | null>(null);

  const wantedTeam = Array.isArray(params.team) ? params.team[0] : params.team;
  useEffect(() => {
    if (wantedTeam && wantedTeam !== teamId && teams.some(candidate => candidate.id === wantedTeam)) switchTeam(wantedTeam);
  }, [wantedTeam, teamId, teams]);
  useEffect(() => { setError(null); }, [teamId]);
  useFocusEffect(useCallback(() => {
    if (teamId) void fetchModels(teamId).then(setModels);
  }, [teamId]));

  return (
    <PageShell title={t('team.settings')}>
      <View className="mt-4 gap-4">
        <Tabs value={tab} tabs={TABS.map(({ key, labelKey }) => ({ key, label: t(labelKey) }))} onChange={setTab} />
        {error ? <ErrorNotice message={error} /> : null}
        {team ? (
          tab === 'general' ? <GeneralTab team={team} onError={setError} />
            : tab === 'plan' ? <PlanTab team={team} />
              : tab === 'members' ? <TeamMembers key={team.id} teamId={team.id} models={models} layout="list" />
                : <MachinesTab teamId={team.id} />
        ) : null}
      </View>
    </PageShell>
  );
}

function useIsAdmin(): boolean {
  const members = useStore(membersStore);
  const userId = useStore(sessionStore).session?.esUserId;
  return members.some(member => member.memberType === 'user' && member.actorId === userId && member.role === 'admin');
}

function GeneralTab({ team, onError }: { team: Team; onError: (message: string | null) => void }) {
  const { t, locale } = useT();
  const isAdmin = useIsAdmin();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(team.name);
  const [saving, setSaving] = useState(false);
  const [pendingStyle, setPendingStyle] = useState<string | null>(null);

  useEffect(() => { setName(team.name); }, [team.name]);
  useEffect(() => { setPendingStyle(null); }, [team.id]);

  const saveName = async () => {
    if (!name.trim()) return;
    setSaving(true);
    onError(null);
    try {
      await patchTeam(team.id, { name: name.trim() });
      setEditing(false);
      await loadTeams();
    } catch (cause) {
      onError(localizeApiError(t, cause));
    } finally {
      setSaving(false);
    }
  };

  const saveStyle = async (style: string) => {
    setPendingStyle(style);
    try {
      await patchTeam(team.id, { avatarStyle: style });
      await loadTeams();
    } catch (cause) {
      setPendingStyle(null);
      toast.error(localizeApiError(t, cause));
    }
  };

  return (
    <View className="gap-4">
      <InfoList>
        <InfoRow label={t('team.name_label')}>
          {editing && isAdmin ? (
            <View className="min-w-0 flex-1 flex-row items-center gap-2">
              <TextInput
                value={name}
                onChangeText={setName}
                autoFocus
                onSubmitEditing={() => void saveName()}
                className="h-9 min-w-0 flex-1 rounded-md border border-line bg-surface-inset px-3 text-sm text-content"
              />
              <Button small onPress={() => { setEditing(false); setName(team.name); }}>{t('common.cancel')}</Button>
              <Button small variant="primary" disabled={saving || !name.trim()} onPress={() => void saveName()}>{t('common.save')}</Button>
            </View>
          ) : (
            <View className="shrink flex-row items-center gap-1.5">
              <Text className="shrink text-sm font-medium text-content" numberOfLines={1}>{name}</Text>
              {isAdmin ? <IconButton icon="pencil" size={12} label={t('common.edit')} onPress={() => setEditing(true)} /> : null}
            </View>
          )}
        </InfoRow>
        <InfoRow label={t('team.id_label')}>
          <View className="min-w-0 shrink flex-row items-center gap-1.5">
            <Text selectable className="shrink text-xs text-content-tertiary" numberOfLines={1}>{team.id}</Text>
            <CopyIconButton text={team.id} />
          </View>
        </InfoRow>
        <InfoRow label={t('team.created_label')}>
          <Text className="shrink text-sm text-content" numberOfLines={1}>{new Date(team.createdAt).toLocaleString(bcp47(locale))}</Text>
        </InfoRow>
        <InfoRow label={t('team.plan_label')} divided={false}>
          <Text className="text-sm font-medium text-content">{t('local_plan')}</Text>
        </InfoRow>
      </InfoList>
      <View className="gap-1.5">
        <Text className="text-[11px] font-medium uppercase tracking-wide text-content-tertiary">{t('team.avatar_style_label')}</Text>
        <View className="rounded-xl border border-line bg-surface-secondary px-4 py-3">
          <AvatarStyleGrid
            value={pendingStyle ?? team.avatarStyle ?? DEFAULT_AVATAR_STYLE}
            seed={team.id}
            name={team.name}
            disabled={!isAdmin}
            onChange={style => void saveStyle(style)}
          />
        </View>
        <LocalNote>{t('team_avatar_local')}</LocalNote>
      </View>
    </View>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${Math.round(value * 10) / 10} ${units[unit]}`;
}

function UsageRow({ icon, label, value, sub, divided = true }: { icon: IconName; label: string; value: string; sub: string; divided?: boolean }) {
  return (
    <View className={`flex-row items-start gap-3 bg-surface-secondary px-4 py-3 ${divided ? 'border-b border-line' : ''}`}>
      <View className="h-7 w-7 items-center justify-center rounded-lg bg-amber-500/10 text-amber-500 dark:text-amber-400">
        <Icon name={icon} size={18} strokeWidth={1.75} />
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row items-center gap-2">
          <Text className="flex-1 text-sm font-medium text-content">{label}</Text>
          <Text className="text-xs tabular-nums text-content-secondary">{value}</Text>
        </View>
        <Text className="text-xs text-content-tertiary">{sub}</Text>
      </View>
    </View>
  );
}

function PlanTab({ team }: { team: Team }) {
  const { t } = useT();
  const [plan, setPlan] = useState<TeamPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    fetchTeamPlan(team.id)
      .then(data => { if (alive) setPlan(data); })
      .catch(cause => { if (alive) setError(localizeApiError(t, cause)); });
    return () => { alive = false; };
  }, [team.id, t]);
  const unlimited = t('team_unlimited');
  return (
    <View className="gap-4">
      {error ? <ErrorNotice message={error} /> : null}
      <View className="overflow-hidden rounded-xl border border-line">
        <View className="flex-row items-start gap-3 bg-surface-secondary px-4 py-3">
          <View className="h-7 w-7 items-center justify-center rounded-lg bg-indigo-500/10 text-indigo-500">
            <Icon name="person" size={18} strokeWidth={1.75} />
          </View>
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="text-sm font-medium text-content">{t('local_plan')}</Text>
            <Text className="text-xs text-content-secondary">{t('team.plan_desc_free')}</Text>
            <Text className="mt-0.5 text-xs text-content-tertiary">{t('team_plan_local')}</Text>
          </View>
        </View>
      </View>
      <View className="overflow-hidden rounded-xl border border-line">
        <UsageRow icon="person" label={t('team.plan_agents')} value={`${plan?.usage.agents ?? 0} / ${unlimited}`} sub={t('team.plan_agents_sub')} />
        <UsageRow icon="machine" label={t('team.plan_machines')} value={`${plan?.usage.machines ?? 0} / ${unlimited}`} sub={t('team.plan_machines_sub')} />
        <UsageRow icon="database" label={t('team.storage_label')} value={`${formatBytes(plan?.usage.storageBytes ?? 0)} / ${unlimited}`} sub={t('onboarding.hosted_res_storage_sub')} divided={false} />
      </View>
    </View>
  );
}

interface MachineRow { id: string; name?: string; hostname?: string; online?: boolean }

function MachinesTab({ teamId }: { teamId: string }) {
  const { t } = useT();
  const router = useRouter();
  const [machines, setMachines] = useState<MachineRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    api<MachineRow[]>(`/api/teams/${encodeURIComponent(teamId)}/machines`)
      .then(rows => { if (alive) setMachines(rows); })
      .catch(cause => { if (alive) { setMachines([]); setError(localizeApiError(t, cause)); } });
    return () => { alive = false; };
  }, [teamId, t]);
  if (machines === null) return null;
  return (
    <View className="gap-1.5">
      {error ? <ErrorNotice message={error} /> : null}
      <Text className="text-[11px] font-medium uppercase tracking-wide text-content-tertiary">{`${machines.length} ${t('team.machines_count')}`}</Text>
      {machines.length === 0 ? (
        <View className="items-center gap-2 rounded-xl border border-line bg-surface-secondary px-6 py-10">
          <View className="text-content-dim"><Icon name="machine" size={20} /></View>
          <Text className="max-w-sm text-center text-xs leading-5 text-content-tertiary">{t('machine_empty')}</Text>
        </View>
      ) : (
        <View className="rounded-xl border border-line bg-surface-secondary px-4 py-1">
          {machines.map(machine => (
            <ListRow
              key={machine.id}
              title={machine.name ?? machine.hostname ?? machine.id}
              subtitle={machine.hostname}
              onPress={() => router.push(`/resources/machines/${machine.id}`)}
              right={machine.online === false ? <Text className="text-[11px] text-content-dim">{t('team.machine_offline_badge')}</Text> : undefined}
            />
          ))}
        </View>
      )}
    </View>
  );
}
