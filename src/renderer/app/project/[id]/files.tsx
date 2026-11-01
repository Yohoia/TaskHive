// Project files (original route 1486): the project's ProjectFilesView (module 1487), a skeleton
// until the project is known. A project without a linked repository shows the original's "not
// linked" state, with the way to link one (project settings).
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { api } from '../../../lib/api';
import { useT } from '../../../lib/i18n';
import { useStore } from '../../../lib/store';
import { projectsStore, type Project } from '../../../lib/stores';
import { CenteredState } from '../../../components/project/CenteredState';
import { ScreenHeader } from '../../../components/project/ScreenHeader';
import { ProjectFilesView } from '../../../components/repository/ProjectFilesView';
import { Skeleton } from '../../../components/repository/FileBrowser';
import { Button } from '../../../components/ui';

export default function ProjectFilesPage() {
  const { t } = useT();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const projects = useStore(projectsStore);
  const [fetched, setFetched] = useState<Project | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (!id) return;
    api<Project>(`/api/projects/${encodeURIComponent(id)}`).then(setFetched, () => setMissing(true));
  }, [id]);
  // The store copy follows live project events (a rebind); the fetched copy covers a cold start.
  const project = projects.find(row => row.id === id) ?? fetched;
  const title = t('file_browser.title');
  if (!project) {
    return (
      <View className="flex-1 bg-surface">
        <ScreenHeader title={title} />
        {missing ? <CenteredState icon="alertTriangle" title={t('branch_sync.project_not_found')} /> : <Skeleton widths={['w-2/3', 'w-1/2', 'w-3/4', 'w-1/3']} />}
      </View>
    );
  }
  if (!project.localPath) {
    return (
      <View className="flex-1 bg-surface">
        <ScreenHeader title={title} />
        <CenteredState icon="gitBranch" title={t('file_viewer.repo_not_linked')} body={t('project_repo_local_note')}
          action={<Button small onPress={() => router.push(`/project/${project.id}/settings`)}>{t('project.connect_repo_cta')}</Button>} />
      </View>
    );
  }
  return <ProjectFilesView key={`${project.id}:${project.localPath}`} project={project} />;
}
