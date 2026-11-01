// The conversation notice a turn that touched memory ends with, after the original's memory
// SystemRow (web-beautified entry ~180785–180812): "🧠 {memory} updated: n added, n changed, n
// removed", where {memory} is a link to the agent's memory tab.
import { Text } from 'react-native';
import { useRouter } from 'expo-router';
import { useT } from '../../lib/i18n';
import type { MemoryChangedNotice } from '../../lib/memory';

// The payload, when a system message is a memory_changed notice (parseSystemMessage, index.ts:3626).
export function memoryNoticeOf(content: string): MemoryChangedNotice | null {
  try { const p = JSON.parse(content); return p?.kind === 'memory_changed' && typeof p.agentId === 'string' ? p : null; } catch { return null; }
}

export function MemoryNoticeLine({ notice }: { notice: MemoryChangedNotice }) {
  const { t } = useT();
  const router = useRouter();
  const summary = [
    notice.created ? t('chat.memory_part_added', { n: notice.created }) : '',
    notice.updated ? t('chat.memory_part_changed', { n: notice.updated }) : '',
    notice.deleted ? t('chat.memory_part_removed', { n: notice.deleted }) : '',
  ].filter(Boolean).join(t('chat.memory_part_join'));
  const [before, after = ''] = t('chat.memory_changed', { summary }).split('{memory}');
  return (
    <Text className="text-center text-[11px] text-content-dim">
      {before}
      <Text className="underline" onPress={() => router.push({ pathname: '/resources/agents/[id]', params: { id: notice.agentId, tab: 'memory' } })}>{t('chat.memory_link')}</Text>
      {after}
    </Text>
  );
}
