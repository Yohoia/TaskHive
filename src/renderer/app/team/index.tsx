// /team (original team route, entry module 1601): the team switcher as the title, "Settings" on the
// right, and the agents of the team (TeamMembers agentsOnly — people live under team settings →
// Members). `?team=` switches team; any `?tab=` other than members belongs to /team/settings. The
// model catalog refreshes on focus, since the Stack keeps this page mounted while providers change.
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { TeamSwitcherTitle } from '../../components/team/TeamSwitcher';
import { TeamMembers } from '../../components/team/TeamMembers';
import { useStore } from '../../lib/store';
import { fetchModels, switchTeam, teamsStore, type TeamModel } from '../../lib/stores';
import { useT } from '../../lib/i18n';
import { DrawerButton } from '../../components/AppDrawer';

const firstParam = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value);

export default function TeamPage() {
  const { t } = useT();
  const router = useRouter();
  const params = useLocalSearchParams<{ team?: string | string[]; tab?: string | string[] }>();
  const { teams, teamId } = useStore(teamsStore);
  const [models, setModels] = useState<TeamModel[]>([]);

  const wantedTeam = firstParam(params.team);
  useEffect(() => {
    if (wantedTeam && wantedTeam !== teamId && teams.some(team => team.id === wantedTeam)) switchTeam(wantedTeam);
  }, [wantedTeam, teamId, teams]);
  const tab = firstParam(params.tab);
  useEffect(() => {
    if (!tab || tab === 'members') return;
    router.replace({ pathname: '/team/settings', params: wantedTeam ? { tab, team: wantedTeam } : { tab } });
  }, [tab, wantedTeam, router]);

  useFocusEffect(useCallback(() => {
    if (!teamId) return;
    let alive = true;
    void fetchModels(teamId).then(rows => { if (alive) setModels(rows); });
    return () => { alive = false; };
  }, [teamId]));

  return (
    <View className="flex-1 bg-surface">
      <View className="z-20 h-12 flex-row items-center justify-between border-b border-line px-4">
        <View className="flex flex-row items-center gap-2"><DrawerButton /><TeamSwitcherTitle allowCreate /></View>
        <Pressable accessibilityRole="button" onPress={() => router.push('/team/settings')} className="rounded px-2 py-1 hover:bg-surface-hover">
          <Text className="text-xs font-medium text-indigo-500">{t('team.settings')}</Text>
        </Pressable>
      </View>
      <ScrollView className="flex-1" contentContainerStyle={{ flexGrow: 1, paddingTop: 16, paddingHorizontal: 16, paddingBottom: 24 }}>
        <View className="mx-auto w-full max-w-3xl grow">
          {teamId ? <TeamMembers key={teamId} teamId={teamId} models={models} agentsOnly /> : null}
        </View>
      </ScrollView>
    </View>
  );
}
