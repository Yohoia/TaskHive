// The empty conversation, after the original's ChiefEmptyState (entry module 1463): a team with
// at most one agent sees "What do you want to do?" with the four goal cards (each prefills a full
// prompt); otherwise the suggested prompts, which differ with and without projects.
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import { useT, type Translate } from '../../lib/i18n';
import type { Member, Project } from '../../lib/stores';
import { Icon, type IconName } from '../icons';

interface Goal { key: string; icon: IconName; label: string; prompt?: string }

function goals(t: Translate): Goal[] {
  return [
    { key: 'import_project', icon: 'folder', label: t('chief.goal_import_project_label'), prompt: t('chief.goal_import_project_prompt') },
    { key: 'skill', icon: 'puzzle', label: t('chief.goal_skill_label'), prompt: t('chief.goal_skill_prompt') },
    { key: 'game', icon: 'sparkles', label: t('chief.goal_game_label'), prompt: t('chief.goal_game_prompt') },
    { key: 'digest', icon: 'document', label: t('chief.goal_digest_label'), prompt: t('chief.goal_digest_prompt') },
  ];
}

function suggestions(t: Translate, fresh: boolean, projects: Project[]): Goal[] {
  if (fresh) return goals(t);
  if (projects.length === 0) {
    return [
      { key: 'explain', icon: 'question', label: t('chief.suggestion_explain') },
      { key: 'setup_agent', icon: 'users', label: t('chief.suggestion_setup_agent') },
      { key: 'guide', icon: 'lightbulb', label: t('chief.suggestion_guide') },
    ];
  }
  return [
    { key: 'setup_agent', icon: 'users', label: t('chief.suggestion_setup_agent') },
    { key: 'create_project', icon: 'folder', label: t('chief.suggestion_create_project') },
    { key: 'overview', icon: 'grid', label: t('chief.suggestion_overview') },
    { key: 'usage', icon: 'usage', label: t('chief.suggestion_usage') },
  ];
}

export function ChiefEmptyState({ onPick, projects, members }: { onPick: (text: string) => void; projects: Project[]; members: Member[] }) {
  const { t } = useT();
  const { width } = useWindowDimensions();
  const desktop = width >= 768;
  const fresh = members.filter(member => member.memberType === 'agent').length <= 1;
  const items = suggestions(t, fresh, projects);
  return (
    <View className="items-center gap-5 px-4 pb-4 pt-10">
      <View className="items-center gap-1">
        <Text className="text-center text-sm font-medium text-content">{t(fresh ? 'chief.goal_title' : 'chief.empty_title')}</Text>
        {fresh ? <Text className="text-center text-xs leading-5 text-content-tertiary">{t('chief.goal_hint')}</Text> : null}
      </View>
      <View className="w-full gap-2" style={desktop ? { flexDirection: 'row', flexWrap: 'wrap' } : undefined}>
        {items.map(item => (
          <View key={item.key} style={desktop ? { flexGrow: 1, flexBasis: '40%', minWidth: 220 } : undefined}>
            <Pressable
              accessibilityRole="button"
              onPress={() => onPick(item.prompt ?? item.label)}
              className="flex-row items-center gap-2.5 rounded-xl border border-line bg-surface-secondary p-3 active:bg-surface-tertiary"
            >
              <View className="h-6 w-6 items-center justify-center rounded-md bg-surface-tertiary">
                <Icon name={item.icon} size={13} className="text-content-secondary" />
              </View>
              <Text className="flex-1 text-xs leading-5 text-content">{item.label}</Text>
            </Pressable>
          </View>
        ))}
      </View>
    </View>
  );
}
