// An inline entity chip for a `[label](scheme:id)` marker in rendered Markdown, after the original's
// ContentMarkdown chip (web entry module 1311: `Ge` picks the label/icon per scheme, `Ce` draws the
// pill, `Ne` keeps it on one line inside the text run; entry:155259–155545). Todo chips show the
// seq number behind the todo-mention icon, project chips the project badge and name, doc chips the
// document icon and its label. The data comes from the conversation's `chips` (ChipRefs) through
// ChipsContext; without it the marker's own label is shown. Pressing opens the entity's page.
// Not reproduced: the desktop hover cards (TodoRefCard / ProjectRefCard) and the per-entity fetch.
import { createContext, useContext } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { todoRefSeq } from '../../../../packages/types/src/markers';
import { documentLabel, type DocumentDoc } from '../../lib/builds';
import { useT } from '../../lib/i18n';
import type { ChipRefs } from '../../lib/stores';
import { Icon } from '../icons';
import { ProjectAvatar } from '../ProjectAvatar';

export const ChipsContext = createContext<ChipRefs | null>(null);
export const CHIP_SCHEMES = new Set(['todo', 'project', 'doc']);

// MARKDOWN_BASE.web 14px text: the chip's line box is round(1.2 × 14) and the pill 2px taller.
const CHIP_LINE = Math.round(1.2 * 14);
const CHIP_HEIGHT = CHIP_LINE + 2;

export function RefChip({ scheme, id, label }: { scheme: string; id: string; label: string }) {
  const { t } = useT();
  const router = useRouter();
  const chips = useContext(ChipsContext);
  const todo = scheme === 'todo' ? chips?.todos[id] : undefined;
  const project = scheme === 'project' ? chips?.projects[id] : undefined;
  const doc = scheme === 'doc' ? chips?.docs[id] : undefined;
  const text = scheme === 'todo' ? (todo ? String(todo.seqNum) : todoRefSeq(label) ?? '…')
    : scheme === 'project' ? project?.name ?? label
    : doc ? documentLabel(t, doc as Pick<DocumentDoc, 'kind' | 'version'>) : label;
  const icon = scheme === 'project'
    ? <ProjectAvatar name={text || '·'} iconUrl={project?.iconUrl} size={14} rounded={3} />
    : <Icon name={scheme === 'todo' ? 'todoMention' : 'document'} size={13} className="text-indigo-500" />;
  const open = () => router.push(scheme === 'todo' ? `/todo/${id}` : scheme === 'project' ? `/project/${id}` : `/document/${id}`);
  return (
    <Text style={{ fontSize: 14, lineHeight: 24, whiteSpace: 'nowrap' } as never}>
      {'​'}
      <Pressable accessibilityRole="link" accessibilityLabel={todo ? `#${todo.seqNum} ${todo.title}` : text} onPress={open} style={{ userSelect: 'text' } as never}>
        <View className="flex-row items-center" style={{ gap: 3, height: CHIP_HEIGHT, paddingVertical: 1, maxWidth: 200 }}>
          {icon}
          <Text numberOfLines={1} className="shrink text-accent" style={{ fontSize: 14, lineHeight: CHIP_LINE }}>{text}</Text>
        </View>
      </Pressable>
    </Text>
  );
}
