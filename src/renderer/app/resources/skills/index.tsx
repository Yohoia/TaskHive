// Skills, after the original's skills list (web-beautified entry module 1585): search and sort over
// the team's skills, cards with file count, last update and the agents that carry the skill by
// default. Adding goes to the import page.
import { useCallback, useMemo, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { PageShell } from '../../../components/PageShell';
import { Button, EmptyState, LoadingRow, Select } from '../../../components/ui';
import { Icon } from '../../../components/icons';
import { useStore } from '../../../lib/store';
import { loadMembers, loadSkills, membersStore, skillsStore, teamsStore, type AgentActor } from '../../../lib/stores';
import { relativeTime } from '../../../lib/relTime';
import { useT, type TKey } from '../../../lib/i18n';
import { SKILL_SORT_KEYS, filterSkills, type SkillSort } from '../../../lib/resources';

export default function SkillsPage() {
  const { t, locale } = useT();
  const router = useRouter();
  const { teamId } = useStore(teamsStore);
  const skills = useStore(skillsStore);
  const members = useStore(membersStore);
  const [loaded, setLoaded] = useState(false);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SkillSort>('default');

  useFocusEffect(useCallback(() => {
    if (!teamId) return;
    void Promise.all([loadSkills(teamId), loadMembers(teamId)]).then(() => setLoaded(true));
  }, [teamId]));

  const usedBy = useMemo(() => {
    const map = new Map<string, AgentActor[]>();
    for (const member of members) {
      const actor = member.memberType === 'agent' ? (member.actor as AgentActor | null) : null;
      for (const skillId of actor?.skills ?? []) map.set(skillId, [...(map.get(skillId) ?? []), actor!]);
    }
    return map;
  }, [members]);
  const shown = useMemo(() => filterSkills(skills, query.trim().toLowerCase(), sort), [skills, query, sort]);
  const add = () => router.push('/resources/skills/import');

  return (
    <PageShell title={t('sidebar.skills')}>
      <View className="mt-4 flex flex-row justify-end">
        <Button small variant="primary" onPress={add}>{t('sidebar.add')}</Button>
      </View>
      <View className="mt-3 gap-4">
        {!loaded ? (
          <LoadingRow label={t('loading')} />
        ) : skills.length === 0 ? (
          <>
            <EmptyState icon="puzzle" title={t('resources.empty')} body={t('resources.skills_intro')} />
            <View className="items-center gap-2">
              <Button variant="primary" onPress={add}>{t('resources.add_skill')}</Button>
              <Text className="text-xs text-content-dim">{t('new_skill.chief_hint')}</Text>
            </View>
          </>
        ) : (
          <>
            <View className="z-10 flex flex-row items-start gap-2">
              <View className="flex-1 flex-row items-center gap-2 rounded-md border border-line bg-surface-inset px-3">
                <Icon name="search" size={14} />
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  placeholder={t('resources.search_skills')}
                  placeholderTextColor="rgb(var(--text-dim) / 1)"
                  className="min-w-0 flex-1 py-2 text-sm text-content"
                />
              </View>
              <View className="w-36">
                <Select
                  value={sort}
                  options={SKILL_SORT_KEYS.map(key => ({ value: key, label: t(`resources.sort_${key}` as TKey) }))}
                  onChange={value => setSort((value || 'default') as SkillSort)}
                />
              </View>
            </View>
            {shown.length === 0 ? (
              <Text className="py-8 text-center text-sm text-content-tertiary">{t('resources.no_results')}</Text>
            ) : (
              <View className="flex flex-row flex-wrap gap-2">
                {shown.map(skill => {
                  const agents = usedBy.get(skill.id) ?? [];
                  const count = skill.files?.length ?? 0;
                  const updated = Number.isFinite(skill.updatedAt) ? skill.updatedAt : Number.isFinite(skill.createdAt) ? skill.createdAt : null;
                  return (
                    <Pressable
                      key={skill.id}
                      accessibilityRole="button"
                      onPress={() => router.push(`/resources/skills/${skill.id}`)}
                      className="min-w-[240px] flex-1 flex-row items-start gap-3 rounded-xl border border-line bg-surface px-3.5 py-3 hover:border-line-strong"
                    >
                      <View className="h-10 w-10 items-center justify-center rounded-xl bg-amber-500/10">
                        <Icon name="puzzle" size={18} className="text-amber-500" />
                      </View>
                      <View className="min-w-0 flex-1 gap-1">
                        <Text className="text-sm font-medium text-content" numberOfLines={1}>{skill.name}</Text>
                        {skill.description ? <Text className="text-xs leading-4 text-content-tertiary" numberOfLines={2}>{skill.description}</Text> : null}
                        <View className="mt-0.5 flex flex-row items-center gap-3">
                          {count > 0 ? (
                            <Text className="text-[10px] text-content-dim">{t(count === 1 ? 'resources.file_count_one' : 'resources.file_count', { count })}</Text>
                          ) : null}
                          {updated !== null ? (
                            <Text className="text-[10px] text-content-dim" numberOfLines={1}>
                              {relativeTime(updated, locale)}
                            </Text>
                          ) : null}
                          <View className="flex-1" />
                          {agents.length > 0 ? (
                            <View className="flex flex-row">
                              {agents.slice(0, 4).map((agent, index) => (
                                <View
                                  key={agent.id}
                                  accessibilityLabel={agent.displayName}
                                  className={`h-5 w-5 items-center justify-center rounded-full border border-surface bg-accent/15 ${index > 0 ? '-ml-1.5' : ''}`}
                                >
                                  <Text className="text-[9px] font-semibold text-accent">{(agent.displayName || '?').slice(0, 1).toUpperCase()}</Text>
                                </View>
                              ))}
                              {agents.length > 4 ? <Text className="ml-1 text-[10px] text-content-dim">+{agents.length - 4}</Text> : null}
                            </View>
                          ) : null}
                        </View>
                        {agents.length > 0 ? (
                          <Text className="text-[10px] text-content-dim" numberOfLines={1}>{agents.map(agent => agent.displayName).join(', ')}</Text>
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </>
        )}
      </View>
    </PageShell>
  );
}
