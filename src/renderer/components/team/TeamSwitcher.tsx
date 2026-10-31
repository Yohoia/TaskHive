// The team page's title (original TeamSwitcherTitle, entry module ~1602): the current team's name
// with a chevron; pressing it lists the teams (plan · created date) to switch to, plus
// "Create team" when allowed.
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Icon } from '../icons';
import { useStore } from '../../lib/store';
import { switchTeam, teamsStore } from '../../lib/stores';
import { bcp47, useT } from '../../lib/i18n';

export function TeamSwitcherTitle({ allowCreate = false }: { allowCreate?: boolean }) {
  const { t, locale } = useT();
  const router = useRouter();
  const { teams, teamId } = useStore(teamsStore);
  const [open, setOpen] = useState(false);
  const current = teams.find(team => team.id === teamId) ?? null;
  const created = (at: number) => new Date(at).toLocaleDateString(bcp47(locale), { year: 'numeric', month: 'numeric', day: 'numeric' });

  return (
    <View className="relative z-20 shrink">
      <Pressable accessibilityRole="button" disabled={teams.length === 0} onPress={() => setOpen(prev => !prev)} className="shrink flex-row items-center gap-1.5">
        <Text className="shrink text-sm font-medium text-content" numberOfLines={1}>{current?.name ?? t('team_switcher.select_team')}</Text>
        <View className="text-content-dim"><Icon name="chevronDown" size={12} /></View>
      </Pressable>
      {open ? (
        <>
          <Pressable accessibilityRole="none" onPress={() => setOpen(false)} className="fixed inset-0 z-40" />
          <View accessibilityRole="menu" className="absolute left-0 top-full z-50 mt-2 w-72 rounded-lg border border-line bg-surface-elevated py-1 shadow-lg">
            <Text className="px-3 pb-1 pt-1.5 text-[11px] font-medium text-content-tertiary">{t('team_switcher.select_team')}</Text>
            {teams.map(team => (
              <Pressable
                key={team.id}
                accessibilityRole="menuitem"
                accessibilityState={{ selected: team.id === teamId }}
                onPress={() => {
                  setOpen(false);
                  if (team.id === teamId) return;
                  switchTeam(team.id);
                }}
                className="flex-row items-center gap-2.5 px-3 py-2 hover:bg-surface-hover"
              >
                <View className={`h-6 w-6 items-center justify-center rounded-md ${team.id === teamId ? 'bg-indigo-500' : 'bg-surface-tertiary'}`}>
                  <Text className={`text-[11px] font-semibold ${team.id === teamId ? 'text-white' : 'text-content-secondary'}`}>{team.name.slice(0, 1).toUpperCase()}</Text>
                </View>
                <View className="min-w-0 flex-1">
                  <Text className="text-sm text-content" numberOfLines={1}>{team.name}</Text>
                  <Text className="text-[11px] text-content-tertiary" numberOfLines={1}>{`${t('local_plan')} · ${t('team_switcher.created_on', { date: created(team.createdAt) })}`}</Text>
                </View>
                {team.id === teamId ? <View className="text-indigo-500"><Icon name="check" size={12} /></View> : null}
              </Pressable>
            ))}
            {allowCreate ? (
              <Pressable
                accessibilityRole="menuitem"
                onPress={() => { setOpen(false); router.push('/team/new'); }}
                className="mt-1 flex-row items-center gap-2.5 border-t border-line px-3 py-2 hover:bg-surface-hover"
              >
                <View className="h-6 w-6 items-center justify-center rounded-md border border-dashed border-line-strong text-content-dim">
                  <Icon name="plus" size={12} />
                </View>
                <Text className="text-sm text-content">{t('new_team.title')}</Text>
              </Pressable>
            ) : null}
          </View>
        </>
      ) : null}
    </View>
  );
}
