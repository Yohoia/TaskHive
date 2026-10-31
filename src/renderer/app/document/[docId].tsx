// A Build document on its own page, after the original's document route (entry module 1422):
// `?kind=changes` (or a changes document) shows the changes diff of /api/documents/:id/diff;
// anything else renders the document's Markdown under its kind's title, with "vN" once it has
// been revised. A missing document shows "Document not found".
import { ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { ChangesBody } from '../../components/todo/ChangesDiff';
import { SpecMarkdown } from '../../components/todo/SpecMarkdown';
import { CenteredState } from '../../components/project/CenteredState';
import { ScreenHeader } from '../../components/project/ScreenHeader';
import { useChangesDiff, useDocument, type DocumentDoc } from '../../lib/builds';
import { useT, type TKey } from '../../lib/i18n';

const COLUMN = { width: '100%' as const, maxWidth: 768, alignSelf: 'center' as const };

export default function DocumentPage() {
  const params = useLocalSearchParams<{ docId: string; kind?: string; projectId?: string; buildId?: string }>();
  const kind = params.kind || undefined;
  const { doc, notFound } = useDocument(kind === 'changes' ? null : params.docId);
  const shown = kind ?? doc?.kind ?? null;
  return shown === 'changes'
    ? <ChangesPage docId={params.docId} projectId={params.projectId} buildId={params.buildId} />
    : <DocumentView doc={doc} kind={shown} notFound={notFound} />;
}

function DocumentView({ doc, kind, notFound }: { doc: DocumentDoc | null; kind: string | null; notFound: boolean }) {
  const { t } = useT();
  return (
    <View className="flex-1 bg-surface">
      <ScreenHeader title={kind ? t(`document.${kind}` as TKey) : ''}>
        {doc && doc.version > 1 ? <Text className="text-[11px] text-content-dim">v{doc.version}</Text> : null}
      </ScreenHeader>
      {doc ? (
        <ScrollView className="flex-1" contentContainerStyle={{ padding: 16, paddingBottom: 24 }}>
          <View style={COLUMN}><SpecMarkdown content={doc.content} /></View>
        </ScrollView>
      ) : notFound ? (
        <CenteredState icon="document" title={t('document.not_found')} />
      ) : (
        <View className="gap-3 p-4" style={COLUMN}>
          {['w-2/3', 'w-full', 'w-3/4'].map(size => <View key={size} className={`h-4 animate-pulse rounded bg-surface-tertiary ${size}`} />)}
        </View>
      )}
    </View>
  );
}

function ChangesPage({ docId, projectId, buildId }: { docId: string; projectId?: string; buildId?: string }) {
  const { t } = useT();
  const state = useChangesDiff(docId);
  return (
    <View className="flex-1 bg-surface">
      <ScreenHeader title={t('document.changes')} />
      <ChangesBody state={state} projectId={projectId} />
    </View>
  );
}
