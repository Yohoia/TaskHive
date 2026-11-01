// The deep file view (original route 1430): the header shows the requested `path` (head-truncated)
// and, for a previewable kind, the preview toggle; the body is FileSource (module 1417) on the
// project's default branch. An unlinked project answers `repo_not_linked`, shown as the
// original's "not linked" state.
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useT } from '../../lib/i18n';
import { fileCanPreview } from '../../lib/repository';
import { CenteredState } from '../../components/project/CenteredState';
import { ScreenHeader } from '../../components/project/ScreenHeader';
import { FileSource } from '../../components/repository/FileSource';
import { Icon } from '../../components/icons';

export default function FilePage() {
  const { t } = useT();
  const { projectId, path, ref } = useLocalSearchParams<{ projectId: string; path?: string; ref?: string }>();
  const [preview, setPreview] = useState(() => fileCanPreview(path));
  useEffect(() => { setPreview(fileCanPreview(path)); }, [path]);
  return (
    <View className="flex-1 bg-surface">
      <ScreenHeader title={<Text className="min-w-0 flex-1 text-xs text-content-secondary" numberOfLines={1} ellipsizeMode="head">{path ?? ''}</Text>}>
        {fileCanPreview(path) ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t('document.diff_show_preview')} accessibilityState={{ selected: preview }} onPress={() => setPreview(value => !value)}
            className={`h-7 w-7 items-center justify-center rounded-md hover:bg-surface-hover ${preview ? 'bg-surface-secondary text-content' : 'text-content-secondary'}`}>
            <Icon name="eye" size={14} />
          </Pressable>
        ) : null}
      </ScreenHeader>
      {projectId && path
        ? <FileSource key={`${ref ?? ''}:${path}`} projectId={projectId} path={path} gitRef={ref || undefined} preview={preview} />
        : <CenteredState icon="alertTriangle" title={t('file_viewer.error')} />}
    </View>
  );
}
