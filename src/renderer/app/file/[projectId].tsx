// The deep file view (original route 1430): the header shows the requested `path`; the body is the
// file source, which for a project without a repository is the original's "not linked" state.
import { Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useT } from '../../lib/i18n';
import { CenteredState } from '../../components/project/CenteredState';
import { ScreenHeader } from '../../components/project/ScreenHeader';

export default function FilePage() {
  const { t } = useT();
  const { path } = useLocalSearchParams<{ projectId: string; path?: string }>();
  return (
    <View className="flex-1 bg-surface">
      <ScreenHeader title={<Text className="min-w-0 flex-1 text-xs text-content-secondary" numberOfLines={1} ellipsizeMode="head">{path ?? ''}</Text>} />
      <CenteredState icon="alertTriangle" title={t('file_viewer.repo_not_linked')} />
    </View>
  );
}
