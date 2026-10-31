// Project files (original route 1486, the repository browser). A local project has no repository,
// so the page shows the original's "not linked" state instead of a tree.
import { View } from 'react-native';
import { useT } from '../../../lib/i18n';
import { CenteredState } from '../../../components/project/CenteredState';
import { ScreenHeader } from '../../../components/project/ScreenHeader';

export default function ProjectFilesPage() {
  const { t } = useT();
  return (
    <View className="flex-1 bg-surface">
      <ScreenHeader title={t('file_browser.title')} />
      <CenteredState icon="folder" title={t('file_viewer.repo_not_linked')} body={t('project_repo_local_note')} />
    </View>
  );
}
