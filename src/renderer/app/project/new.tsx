import { ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { DrawerButton } from '../../components/AppDrawer';
import { NewProjectForm } from '../../components/project/NewProjectForm';
import { useStore } from '../../lib/store';
import { teamsStore } from '../../lib/stores';
import { useT } from '../../lib/i18n';

export default function NewProjectPage() {
  const { t } = useT(); const router = useRouter(); const { teamId } = useStore(teamsStore);
  return <ScrollView className="flex-1 bg-surface"><View className="w-full self-center px-6 pb-16 pt-6" style={{ maxWidth: 560 }}>
    <View className="mb-4 flex-row items-center gap-2"><DrawerButton /><Text className="text-2xl font-semibold leading-8 text-content">{t('sidebar.new_project')}</Text></View>
    {teamId ? <NewProjectForm teamId={teamId} onCreated={project => router.replace({ pathname: '/project/[id]', params: { id: project.id, name: project.name } })} /> : null}
  </View></ScrollView>;
}
