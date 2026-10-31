// The line under a Chief reply and its tool list, after the original's TurnStatus / TurnTrailer /
// ThinkingBlocks (web entry module 1126, entry:129136–129475) with tracePreview, redactHome and the
// spinner frames of module 726 (entry:71261, 71420–71441). Streaming: spinner, elapsed time and the
// latest status (stage / retry) or trace preview; a chevron opens the turn's thinking and tool calls
// (`$ tool detail`, the running one indigo with its own timer). Finished: "Done 12s", "Stopped by …"
// or the amber cut note. Tool blocks exist only while the turn streams (persisted messages carry none).
// The braille spinner is drawn as text, not the original's dot grid.
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { formatDuration } from '../../lib/builds';
import type { TurnBlock } from '../../lib/conversation';
import { useT, type Translate } from '../../lib/i18n';
import { Icon } from '../icons';

const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const SPINNER_INTERVAL_MS = 80;
const PREVIEW_MAX = 100;
const LINE = { fontSize: 12, lineHeight: 20 };

export const redactHome = (text: string): string => text.replace(/\/(?:Users|home)\/[^/\s]+|\/root\b/g, '~');
export function tracePreview(blocks: TurnBlock[], label: string): string {
  for (let index = blocks.length - 1; index >= 0; index--) {
    const block = blocks[index];
    if (block.type === 'tool') {
      if (!block.toolName && !block.detail) continue;
      return [label, block.toolName, redactHome(block.detail)].filter(Boolean).join(' ');
    }
    const line = block.text.replace(/<!--[\s\S]*?-->/g, '').split('\n').map(row => row.trim()).filter(Boolean).at(-1);
    if (line) return line.length > PREVIEW_MAX ? `…${line.slice(-PREVIEW_MAX)}` : line;
  }
  return '';
}

function useTick(active: boolean, ms = 1000): void {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setTick(tick => tick + 1), ms);
    return () => clearInterval(timer);
  }, [active, ms]);
}
function Spinner() {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setFrame(index => (index + 1) % SPINNER_FRAMES.length), SPINNER_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);
  return <Text className="font-mono text-content-tertiary" style={LINE}>{SPINNER_FRAMES[frame]}</Text>;
}
function Elapsed({ startedAt, className = 'text-content-tertiary', style = LINE }: { startedAt: number; className?: string; style?: { fontSize: number; lineHeight: number } }) {
  useTick(true);
  return <Text className={`tabular-nums ${className}`} style={style}>{formatDuration(Date.now() - startedAt)}</Text>;
}

export interface TurnEnd { durationMs?: number; isError?: boolean; stopReason?: string; stopError?: string; cancelledBy?: { name: string } | null }
function cutNote(t: Translate, end: TurnEnd): string {
  if (end.stopReason === 'length') return t('chat.turn_cut_length');
  return end.stopError ? t('chat.turn_cut_error_why', { why: end.stopError }) : t('chat.turn_cut_error');
}
// TurnStatus for a finished turn; null on an error bubble, which speaks for itself.
export function TurnStatus({ end }: { end: TurnEnd }) {
  const { t } = useT();
  const duration = end.durationMs != null ? formatDuration(end.durationMs) : null;
  if (end.isError) return null;
  if (end.stopReason === 'cancelled') {
    return <Text className="text-content-tertiary" style={LINE}>{end.cancelledBy ? t('chat.turn_stopped_by', { name: end.cancelledBy.name }) : t('chat.turn_stopped')}{duration ? ` · ${duration}` : ''}</Text>;
  }
  if (end.stopReason) return <Text className="text-amber-600 dark:text-amber-400" style={LINE}>{cutNote(t, end)}{duration ? ` · ${duration}` : ''}</Text>;
  return <Text className="text-content-tertiary" style={LINE}>{t('chat.done')}{duration ? ` ${duration}` : ''}</Text>;
}

// The streaming trailer plus, when opened, the thinking and tool blocks.
export function LiveTrailer({ blocks, startedAt, statusLabel }: { blocks: TurnBlock[]; startedAt: number; statusLabel: string | null }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const preview = statusLabel ?? (tracePreview(blocks, t('chat.trace_tool')) || '...');
  const head = (
    <View className="flex-row items-center" style={{ gap: 5 }}>
      <Spinner />
      <Elapsed startedAt={startedAt} />
    </View>
  );
  return (
    <View>
      <View className="flex-1 flex-row items-center gap-1.5">
        {blocks.length ? (
          <Pressable onPress={() => setOpen(value => !value)} className="flex-row items-center gap-1.5">
            {head}
            <View className="opacity-50" style={open ? undefined : { transform: [{ rotate: '-90deg' }] }}>
              <Icon name="chevronDown" size={10} className="text-content-tertiary" />
            </View>
          </Pressable>
        ) : head}
        {!open && preview ? <Text className="flex-1 text-content-tertiary opacity-40" style={LINE} numberOfLines={1}>{preview}</Text> : null}
      </View>
      {open ? <TurnBlocks blocks={blocks} onCollapse={() => setOpen(false)} /> : null}
    </View>
  );
}

// ThinkingBlocks: thinking as a ruled note; consecutive tool calls share one box.
function TurnBlocks({ blocks, onCollapse }: { blocks: TurnBlock[]; onCollapse: () => void }) {
  const { t } = useT();
  const groups: ({ kind: 'thinking'; at: number; text: string } | { kind: 'tools'; at: number; calls: number[] })[] = [];
  blocks.forEach((block, index) => {
    if (block.type === 'thinking') { const text = block.text.replace(/<!--[\s\S]*?-->/g, '').trim(); if (text) groups.push({ kind: 'thinking', at: index, text }); return; }
    const last = groups.at(-1);
    if (last?.kind === 'tools') last.calls.push(index); else groups.push({ kind: 'tools', at: index, calls: [index] });
  });
  return (
    <View className="mt-1.5 gap-2">
      {groups.map(group => group.kind === 'thinking' ? (
        <View key={group.at} className="border-l-2 border-line pl-3">
          <Text className="text-[11px] leading-4 text-content-dim">{group.text}</Text>
        </View>
      ) : (
        <View key={group.at} className="gap-0.5 rounded-md border border-line bg-surface-secondary px-2.5 py-1.5">
          {group.calls.map(index => {
            const block = blocks[index] as Extract<TurnBlock, { type: 'tool' }>;
            const running = index === blocks.length - 1;
            return (
              <View key={index} className="flex-row items-start gap-1.5">
                <Text className={`font-mono text-[11px] leading-[18px] ${running ? 'text-indigo-400' : 'text-content-dim'}`}>$</Text>
                <Text className={`font-mono text-[11px] font-medium leading-[18px] ${running ? 'text-content' : 'text-content-secondary'}`}>{block.toolName}</Text>
                {block.detail ? <Text className="flex-1 font-mono text-[11px] leading-[18px] text-content-tertiary" numberOfLines={3}>{redactHome(block.detail).replace(/\s*\n\s*/g, ' ')}</Text> : null}
                {running ? (
                  <View className="ml-auto h-[18px] flex-row items-center gap-1.5 pl-1.5">
                    <Elapsed startedAt={block.startedAt} className="font-mono text-content-dim" style={{ fontSize: 11, lineHeight: 18 }} />
                    <View className="h-1 w-1 rounded-full bg-indigo-400" />
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      ))}
      <Pressable onPress={onCollapse} className="flex-row items-center gap-1.5 self-start">
        <Text className="text-content-tertiary" style={LINE}>{t('chat.collapse_message')}</Text>
        <View className="opacity-50" style={{ transform: [{ rotate: '180deg' }] }}>
          <Icon name="chevronDown" size={10} className="text-content-tertiary" />
        </View>
      </Pressable>
    </View>
  );
}
