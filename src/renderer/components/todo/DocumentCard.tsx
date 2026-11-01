// Shared document marker renderer, extracted from BuildConversation's original-style card.
import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { markdownExcerpt } from '../../../../packages/core/src/markdownExcerpt';
import { documentLabel, useDocument } from '../../lib/builds';
import { useT } from '../../lib/i18n';
import { Icon } from '../icons';
import { QuestionCard } from './QuestionCard';
import { ConfirmCard, InputCard } from './ChiefCards';
// superseded: a later user message exists, so a Chief card under this message has expired.
export function DocumentCard({ id, onOpen, conversationId, turnBusy, superseded }: { id: string; onOpen?: (docId: string) => void; conversationId: string; turnBusy?: boolean; superseded?: boolean }) {
  const { t } = useT();
  const router = useRouter();
  const { doc, notFound } = useDocument(id);
  if (!doc && !notFound) {
    return (
      <View className="gap-1.5 rounded-lg py-1.5">
        <View className="h-2.5 w-full animate-pulse rounded bg-surface-tertiary" />
        <View className="h-2.5 w-3/5 animate-pulse rounded bg-surface-tertiary" />
      </View>
    );
  }
  if (doc?.kind === 'question') return <QuestionCard id={id} conversationId={conversationId} turnBusy={turnBusy} />;
  if (doc?.kind === 'confirm') return <ConfirmCard id={id} conversationId={conversationId} turnBusy={turnBusy} superseded={superseded} />;
  if (doc?.kind === 'input') return <InputCard id={id} conversationId={conversationId} turnBusy={turnBusy} superseded={superseded} />;
  const excerpt = markdownExcerpt(doc?.content ?? '');
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => (onOpen ? onOpen(id) : router.push({ pathname: '/document/[docId]', params: doc ? { docId: id, kind: doc.kind } : { docId: id } }))}
      className="rounded-lg py-1.5 hover:bg-surface-hover"
    >
      <View className="flex-row items-center gap-1.5">
        <Icon name="document" size={13} className="text-content-secondary" />
        <Text className="flex-1 text-xs font-medium text-content-secondary" numberOfLines={1}>{documentLabel(t, doc)}</Text>
        <Icon name="arrowUpRight" size={12} className="text-content-dim" />
      </View>
      <Text className="mt-1.5 text-xs leading-5 text-content-tertiary" numberOfLines={2}>{notFound ? t('document.not_found') : excerpt || t('document.plan')}</Text>
    </Pressable>
  );
}

