// Attachment UI, after the original's attachment modules: ComposerAttachments / MessageAttachments
// (web entry module 1209: 56px composer tiles with the upload overlay and remove button; message
// strips with a 200px image or a dashed document row), AttachmentMeta (module 1211: extension ·
// size · age), the inline markdown chip (module ~1311 `lt`: kind glyph + name in the accent
// colour, opening the viewer), and the composer's no-image notice (entry ~181816). Every chip and
// tile opens AttachmentViewer; the signed URL is minted at the moment of use (lib/attachments).
// Not reproduced: the desktop hover card on a document chip and the image annotator.
import { useState } from 'react';
import { ActivityIndicator, Image, Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { attachmentKind, type AttachmentKind } from '../../../../packages/types/src/attachments';
import { markerKind, parseAttachmentMarkers, splitAttachmentSegments, stripAttachmentMarkers, type AttachmentMarker } from '../../../../packages/core/src/attachments';
import { localAttachmentUrl, useAttachmentPreview, type AttachmentMeta as Meta } from '../../lib/attachments';
import { useT } from '../../lib/i18n';
import { relativeTime } from '../../lib/relTime';
import { findTaskMarkers } from '../../lib/todos';
import { Icon } from '../icons';
import { ATTACHMENT_KIND_ICONS, PaperclipIcon } from './AttachmentIcons';
import { AttachmentViewer } from './AttachmentViewer';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}
const KindIcon = ({ kind, size, className }: { kind: AttachmentKind; size: number; className?: string }) => { const Glyph = ATTACHMENT_KIND_ICONS[kind]; return <Glyph size={size} className={className} />; };

export function AttachmentMeta({ token, meta }: { token: string; meta: Meta }) {
  const { locale } = useT();
  const dot = token.lastIndexOf('.');
  const ext = dot === -1 ? '' : token.slice(dot + 1).toUpperCase();
  const parts = [meta.sizeBytes !== undefined ? formatBytes(meta.sizeBytes) : null, meta.createdAt !== undefined ? relativeTime(meta.createdAt, locale) : null].filter(Boolean) as string[];
  return (
    <View className="flex-row items-center gap-1.5">
      {ext ? <Text className="text-[11px] text-content-dim">{ext}</Text> : null}
      {meta.status === 'loading' ? <View className="h-2.5 w-24 animate-pulse rounded bg-surface-tertiary" /> : parts.map(part => <Text key={part} className="text-[11px] text-content-dim">{`· ${part}`}</Text>)}
    </View>
  );
}

type Open = { token: string; name: string } | null;

// Composer tiles: one per marker in the draft; an `uploading:` tile carries the spinner.
function ComposerTile({ marker, onRemove, onOpen }: { marker: AttachmentMarker; onRemove: (marker: AttachmentMarker) => void; onOpen: (open: Open) => void }) {
  const { t } = useT();
  const local = localAttachmentUrl(marker.token);
  const uploading = marker.scheme === 'uploading';
  const preview = useAttachmentPreview(local || uploading ? undefined : marker.token);
  const url = local ?? preview.url;
  const kind = markerKind(marker);
  return (
    <View className="relative">
      <Pressable accessibilityRole="button" accessibilityLabel={marker.name} disabled={uploading} onPress={() => onOpen({ token: marker.token, name: marker.name })}>
        {kind === 'image' && url
          ? <Image source={{ uri: url }} style={{ width: 56, height: 56, borderRadius: 8 }} className="bg-surface-tertiary" resizeMode="cover" />
          : <View className="items-center justify-center rounded-lg bg-surface-tertiary" style={{ width: 56, height: 56 }}><KindIcon kind={kind} size={20} className="text-content-dim" /></View>}
      </Pressable>
      {uploading ? <View className="absolute inset-0 items-center justify-center rounded-lg bg-black/50"><ActivityIndicator size="small" color="#ffffff" /></View> : null}
      <View className="absolute -right-1.5 -top-1.5">
        <Pressable accessibilityRole="button" accessibilityLabel={t('common.remove')} hitSlop={8} onPress={() => onRemove(marker)} className="h-4 w-4 items-center justify-center rounded-full bg-surface-tertiary">
          <Icon name="x" size={10} className="text-content-secondary" />
        </Pressable>
      </View>
    </View>
  );
}
export function ComposerAttachments({ markers, onRemove }: { markers: AttachmentMarker[]; onRemove: (marker: AttachmentMarker) => void }) {
  const [open, setOpen] = useState<Open>(null);
  if (!markers.length) return null;
  return (
    <View className="flex-row flex-wrap gap-2 pb-2 pt-1.5">
      {markers.map(marker => <ComposerTile key={`${marker.from}-${marker.token}`} marker={marker} onRemove={onRemove} onOpen={setOpen} />)}
      {open ? <AttachmentViewer token={open.token} name={open.name} onClose={() => setOpen(null)} /> : null}
    </View>
  );
}

// A sent attachment at full width: the picture, or a dashed document row with its meta.
function MessageTile({ marker, onOpen }: { marker: AttachmentMarker; onOpen: (open: Open) => void }) {
  const preview = useAttachmentPreview(marker.token);
  const url = localAttachmentUrl(marker.token) ?? preview.url;
  const kind = markerKind(marker);
  const open = () => onOpen({ token: marker.token, name: marker.name });
  if (kind !== 'image' || (preview.status === 'error' && !url)) {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={marker.name} onPress={open} className="flex-row items-center gap-2 rounded-lg border border-dashed border-line bg-surface-secondary px-3 py-5 hover:bg-surface-hover">
        <KindIcon kind={kind} size={16} className="text-content-dim" />
        <View className="min-w-0 flex-1">
          <Text className="text-xs text-content-secondary" numberOfLines={1}>{marker.name}</Text>
          <AttachmentMeta token={marker.token} meta={preview} />
        </View>
      </Pressable>
    );
  }
  return url
    ? <Pressable accessibilityRole="button" accessibilityLabel={marker.name} onPress={open}><Image source={{ uri: url }} style={{ width: '100%', height: 200, borderRadius: 8 }} className="border border-line" resizeMode="cover" /></Pressable>
    : <View className="h-[200px] w-full animate-pulse rounded-lg bg-surface-tertiary" />;
}
export function MessageAttachments({ markers }: { markers: AttachmentMarker[] }) {
  const [open, setOpen] = useState<Open>(null);
  if (!markers.length) return null;
  return (
    <View className="gap-2">
      {markers.map(marker => <MessageTile key={`${marker.from}-${marker.token}`} marker={marker} onOpen={setOpen} />)}
      {open ? <AttachmentViewer token={open.token} name={open.name} onClose={() => setOpen(null)} /> : null}
    </View>
  );
}

// A user bubble: the words without their markers, then the attachments as a strip (the original
// bubble parses markers out of the content and strips them from the text, entry ~166801–166816).
export function UserBubbleBody({ text }: { text: string }) {
  const markers = parseAttachmentMarkers(text);
  const words = markers.length ? stripAttachmentMarkers(text) : text;
  return (
    <>
      {words ? <Text selectable className="text-sm leading-6 text-content">{words}</Text> : null}
      {markers.length ? <View className={words ? 'mt-2' : ''} style={{ width: 280, maxWidth: '100%' }}><MessageAttachments markers={markers} /></View> : null}
    </>
  );
}

// A spec with its attachments where the author placed them (module 1627 splitAttachmentSegments):
// text runs render as Markdown, task indices continuing across runs; marker runs as strips.
export function SpecWithAttachments({ content, render }: { content: string; render: (text: string, taskBase: number) => React.ReactNode; }) {
  let base = 0;
  return (
    <View className="w-full gap-3">
      {splitAttachmentSegments(content).map((segment, index) => {
        if (segment.kind === 'attachments') return <MessageAttachments key={index} markers={segment.markers} />;
        const start = base; base += findTaskMarkers(segment.text).length;
        return <View key={index}>{render(segment.text, start)}</View>;
      })}
    </View>
  );
}

// The inline chip inside rendered Markdown for `![name](attachment:key)`.
export function AttachmentChip({ token, name }: { token: string; name: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Text style={{ fontSize: 14, lineHeight: 24, whiteSpace: 'nowrap' } as never}>
      {'​'}
      <Pressable accessibilityRole="link" accessibilityLabel={name} onPress={() => setOpen(true)} style={{ userSelect: 'text' } as never}>
        <View className="flex-row items-center" style={{ gap: 3, height: 19, paddingVertical: 1, maxWidth: 220 }}>
          <KindIcon kind={attachmentKind(token)} size={13} className="text-indigo-500" />
          <Text numberOfLines={1} className="shrink text-accent" style={{ fontSize: 14, lineHeight: 17 }}>{name || 'file'}</Text>
        </View>
      </Pressable>
      {open ? <AttachmentViewer token={token} name={name} onClose={() => setOpen(false)} /> : null}
    </Text>
  );
}

export function AttachButton({ onPress, disabled }: { onPress: () => void; disabled?: boolean }) {
  const { t } = useT();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={t('chat.attach')} disabled={disabled} onPress={onPress} className={`h-8 w-8 items-center justify-center rounded-lg hover:bg-surface-hover ${disabled ? 'opacity-40' : ''}`}>
      <PaperclipIcon size={18} className="text-content-tertiary" />
    </Pressable>
  );
}

// "{model} doesn't support images" with the two ways out (switch the agent's model / providers).
export function ModelImageNotice({ model, agentId }: { model: string; agentId?: string | null }) {
  const { t } = useT();
  const router = useRouter();
  return (
    <View className="mb-1.5 flex-row items-center rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2">
      <Text className="flex-1 text-xs leading-4 text-amber-500">
        {t('chat.model_no_image', { model })}{' '}
        {agentId ? <><Text className="text-indigo-500" onPress={() => router.push(`/resources/agents/${agentId}`)}>{t('chat.model_no_image_switch')}</Text><Text className="text-content-tertiary">{' · '}</Text></> : null}
        <Text className="text-indigo-500" onPress={() => router.push('/resources/providers')}>{t('chat.model_no_image_fix')}</Text>
      </Text>
    </View>
  );
}
