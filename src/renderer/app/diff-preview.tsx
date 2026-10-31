// A file preview opened from a changes diff, after the original's /diff-preview route (entry
// module 1414): the stashed preview under `?key=` renders by kind (Markdown, else source text)
// under the file name. Reading a file straight from the repository (`projectId` + `path` with
// no stash) needs a repository file service the local server does not have, so it shows the
// original's error state.
import { useMemo } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useT } from '../lib/i18n';
import { stashedDiffPreview } from '../lib/builds';
import { CenteredState } from '../components/project/CenteredState';
import { ScreenHeader } from '../components/project/ScreenHeader';
import { SpecMarkdown } from '../components/todo/SpecMarkdown';

export default function DiffPreviewPage() {
  const { t } = useT();
  const { key, path } = useLocalSearchParams<{ key?: string; projectId?: string; path?: string; ref?: string; from?: string }>();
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
      ) : (
        <CenteredState icon="alertTriangle" title={t('file_viewer.error')} />
      )}
    </View>
  );
}
