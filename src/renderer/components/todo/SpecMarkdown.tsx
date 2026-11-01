// Spec rendering for the todo detail page. The original renders specs with its ContentMarkdown
// (entry module 1311, built on react-native-marked + marked), which this renderer does not ship;
// this is a small block/inline subset — headings, lists, task items, quotes, fenced code, rules,
// bold/italic/code/links — whose task checkboxes are counted exactly like the original's
// findTaskMarkers (lib/todos.ts), so toggling item n rewrites marker n of the source. Chip markers
// (`[label](todo:|project:|doc:id)`) render as RefChip, attachment markers as AttachmentChip, after a backtick-wrapped marker is unwrapped
// like the original's normalizeContentMarkdown (index.ts:3453).
import { Fragment, type ReactNode } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { Icon } from '../icons';
import { AttachmentChip } from '../attachments/Attachments';
import { unwrapCodeWrappedMarkers } from '../../../../packages/types/src/markers';
import { CHIP_SCHEMES, RefChip } from './RefChip';

type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'rule' }
  | { kind: 'quote'; text: string }
  | { kind: 'item'; marker: string; depth: number; text: string; task: { index: number; checked: boolean } | null }
  | { kind: 'para'; text: string };

const FENCE_OPEN = /^[ \t]*(`{3,}|~{3,})/;
const HEADING = /^[ \t]{0,3}(#{1,6})[ \t]+(.*?)[ \t#]*$/;
const RULE = /^[ \t]{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const ITEM = /^([ \t]*)((?:>[ \t]*)*)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/;
const TASK = /^\[([ xX])\](?=[ \t\r]|$)[ \t]?/;
const QUOTE = /^[ \t]*>[ \t]?(.*)$/;

function parse(source: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let fence: { close: RegExp; lines: string[] } | null = null;
  let taskIndex = 0;
  const flush = () => {
    if (para.length) blocks.push({ kind: 'para', text: para.join('\n') });
    para = [];
  };
  for (const line of source.split('\n')) {
    if (fence) {
      if (fence.close.test(line)) { blocks.push({ kind: 'code', text: fence.lines.join('\n') }); fence = null; }
      else fence.lines.push(line);
      continue;
    }
    const open = FENCE_OPEN.exec(line)?.[1];
    if (open) {
      flush();
      fence = { close: new RegExp(`^[ \\t]*${open[0]}{${open.length},}[ \\t\\r]*$`), lines: [] };
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    const heading = HEADING.exec(line);
    if (heading) { flush(); blocks.push({ kind: 'heading', level: heading[1].length, text: heading[2] }); continue; }
    if (RULE.test(line)) { flush(); blocks.push({ kind: 'rule' }); continue; }
    const item = ITEM.exec(line);
    if (item) {
      flush();
      const task = TASK.exec(item[4]);
      blocks.push({
        kind: 'item',
        marker: /\d/.test(item[3]) ? item[3] : '•',
        depth: Math.floor(item[1].replace(/\t/g, '  ').length / 2),
        text: task ? item[4].slice(task[0].length) : item[4],
        task: task ? { index: taskIndex++, checked: task[1] !== ' ' } : null,
      });
      continue;
    }
    const quote = QUOTE.exec(line);
    if (quote) { flush(); blocks.push({ kind: 'quote', text: quote[1] }); continue; }
    para.push(line);
  }
  if (fence) blocks.push({ kind: 'code', text: fence.lines.join('\n') });
  flush();
  return blocks;
}

const INLINE = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|!?\[[^\]]*\]\([^)\s]+\)|\*[^*\s][^*]*\*)/g;

function inline(text: string): ReactNode[] {
  return text.split(INLINE).map((part, index) => {
    if (!part) return null;
    if ((part.startsWith('**') && part.endsWith('**')) || (part.startsWith('__') && part.endsWith('__'))) {
      return <Text key={index} className="font-semibold text-content">{part.slice(2, -2)}</Text>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 1) {
      return <Text key={index} className="rounded bg-surface-tertiary px-1 font-mono text-[13px] text-content">{part.slice(1, -1)}</Text>;
    }
    const link = /^!?\[([^\]]*)\]\(([^)\s]+)\)$/.exec(part);
    if (link) {
      const href = link[2];
      // `![name](attachment:key)` reads as an inline chip that opens the viewer (ContentMarkdown
      // rewrites the image marker to a link, entry:155121–155126).
      if (part.startsWith('!') && href.startsWith('attachment:')) return <AttachmentChip key={index} token={href.slice('attachment:'.length)} name={link[1]} />;
      const chip = /^([a-z]+):([A-Za-z0-9_-]+)$/.exec(href);
      if (chip && CHIP_SCHEMES.has(chip[1]) && !part.startsWith('!')) return <RefChip key={index} scheme={chip[1]} id={chip[2]} label={link[1]} />;
      const web = /^https?:\/\//.test(href);
      return (
        <Text key={index} className={web ? 'text-accent hover:underline' : 'text-content'} onPress={web ? () => void Linking.openURL(href) : undefined}>
          {link[1] || href}
        </Text>
      );
    }
    if (part.length > 2 && part.startsWith('*') && part.endsWith('*')) return <Text key={index} className="italic">{part.slice(1, -1)}</Text>;
    return <Fragment key={index}>{part}</Fragment>;
  });
}

const HEADING_CLASS = ['', 'text-lg font-semibold', 'text-base font-semibold', 'text-sm font-semibold', 'text-sm font-semibold', 'text-sm font-medium', 'text-sm font-medium'];

export function SpecMarkdown({ content, onToggleTask }: { content: string; onToggleTask?: (index: number, checked: boolean) => void }) {
  const blocks = parse(unwrapCodeWrappedMarkers(content).trim());
  return (
    <View className="w-full gap-2">
      {blocks.map((block, index) => {
        switch (block.kind) {
          case 'heading':
            return <Text key={index} className={`${HEADING_CLASS[block.level]} mt-1 leading-6 text-content`}>{inline(block.text)}</Text>;
          case 'code':
            return (
              <View key={index} className="rounded-md border border-line bg-surface-secondary px-3 py-2">
                <Text className="font-mono text-xs leading-5 text-content" selectable>{block.text}</Text>
              </View>
            );
          case 'rule':
            return <View key={index} className="my-1 border-t border-line" />;
          case 'quote':
            return <Text key={index} className="border-l-2 border-line-strong pl-3 text-sm leading-6 text-content-secondary">{inline(block.text)}</Text>;
          case 'item':
            return (
              <View key={index} className="flex flex-row items-start gap-2" style={{ paddingLeft: block.depth * 16 }}>
                {block.task ? (
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: block.task.checked, disabled: !onToggleTask }}
                    disabled={!onToggleTask}
                    onPress={() => block.task && onToggleTask?.(block.task.index, !block.task.checked)}
                    className={`mt-[3px] h-4 w-4 items-center justify-center rounded border ${block.task.checked ? 'border-accent bg-accent' : 'border-line-strong bg-surface-inset'}`}
                  >
                    {block.task.checked ? <Icon name="check" size={11} color="#ffffff" /> : null}
                  </Pressable>
                ) : (
                  <Text className="w-4 text-center text-sm leading-6 text-content-tertiary">{block.marker}</Text>
                )}
                <Text className={`min-w-0 flex-1 text-sm leading-6 ${block.task?.checked ? 'text-content-tertiary line-through' : 'text-content-secondary'}`} selectable>
                  {inline(block.text)}
                </Text>
              </View>
            );
          case 'para':
            return <Text key={index} className="text-sm leading-6 text-content-secondary" selectable>{inline(block.text)}</Text>;
        }
      })}
    </View>
  );
}
