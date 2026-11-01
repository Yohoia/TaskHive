// A file preview opened from a changes diff, after the original's /diff-preview route (entry
// module 1414): the stashed preview under `?key=` renders by kind (Markdown, else source text)
// under the file name; with no stash, `projectId` + `path` (+ `ref`) read the file straight from
// the repository through FileSource (module 1417); with neither, the original's error state.
import { useMemo } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useT } from '../lib/i18n';
import { stashedDiffPreview } from '../lib/builds';
import { fileCanPreview } from '../lib/repository';
import { CenteredState } from '../components/project/CenteredState';
import { ScreenHeader } from '../components/project/ScreenHeader';
import { SpecMarkdown } from '../components/todo/SpecMarkdown';
import { FileSource } from '../components/repository/FileSource';

export default function DiffPreviewPage() {
  const { t } = useT();
  const { key, projectId, path, ref } = useLocalSearchParams<{ key?: string; projectId?: string; path?: string; ref?: string; from?: string }>();
  const preview = useMemo(() => stashedDiffPreview(key), [key]);
  const file = preview?.path ?? path ?? '';
  return (
    <View className="flex-1 bg-surface">
      <ScreenHeader title={file.split('/').pop() || file} />
      {preview ? (
        <ScrollView className="flex-1" contentContainerStyle={{ padding: 16, paddingBottom: 24 }}>
          <View style={{ width: '100%', maxWidth: 768, alignSelf: 'center' }}>
            {preview.kind === 'markdown'
              ? <SpecMarkdown content={preview.content} />
              : <Text selectable className="font-mono text-xs leading-5 text-content-secondary">{preview.content}</Text>}
          </View>
        </ScrollView>
      ) : projectId && path ? (
        <FileSource projectId={projectId} path={path} gitRef={ref || undefined} preview={fileCanPreview(path)} />
      ) : (
        <CenteredState icon="alertTriangle" title={t('file_viewer.error')} />
      )}
    </View>
  );
}
