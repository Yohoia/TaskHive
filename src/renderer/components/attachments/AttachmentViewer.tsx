// One viewer for every attachment, after the original's AttachmentViewer (web entry module 1252):
// an image opens the full-bleed dark image view (ImageAnnotator mode "view": save, retry on a
// failed load); anything else opens a modal — kind glyph, name and meta, download, close — whose
// body renders by attachmentPreview(): Markdown through the spec renderer, text kinds as source,
// a PDF in a frame from the raw route, and Office formats (no converter ships here) as the
// original's "no preview — download it" card. Esc closes.
// Not reproduced: the annotator's drawing tools, the sheet/Word renderers, CSV tables, the
// Markdown outline and the maximize toggle.
import { useEffect } from 'react';
import { ActivityIndicator, Image, Modal as RNModal, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { attachmentKind, attachmentPreview } from '../../../../packages/types/src/attachments';
import { downloadUrl, useAttachmentPreview, useAttachmentText, type AttachmentMeta as Meta, type AttachmentText } from '../../lib/attachments';
import { useT } from '../../lib/i18n';
import { Icon } from '../icons';
import { Button } from '../ui';
import { SpecMarkdown } from '../todo/SpecMarkdown';
import { ATTACHMENT_KIND_ICONS, DownloadIcon } from './AttachmentIcons';
import { AttachmentMeta, formatBytes } from './Attachments';

function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
}

function ImageView({ meta, name, onClose }: { meta: Meta; name: string; onClose: () => void }) {
  const { t } = useT();
  return (
    <RNModal visible transparent animationType="fade" onRequestClose={onClose}>
      <View className="flex-1 bg-black/90">
        <View className="flex-row items-center gap-2 px-3 py-2">
          <Text className="min-w-0 flex-1 text-sm text-white/80" numberOfLines={1}>{name}</Text>
          {meta.url ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t('image_viewer.save')} onPress={() => downloadUrl(meta.url!)} className="h-8 w-8 items-center justify-center rounded-md hover:bg-white/10">
              <DownloadIcon size={16} className="text-white" />
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="button" accessibilityLabel={t('common.close')} onPress={onClose} className="h-8 w-8 items-center justify-center rounded-md hover:bg-white/10">
            <Icon name="x" size={16} color="#ffffff" />
          </Pressable>
        </View>
        <Pressable accessibilityLabel={t('common.close')} onPress={onClose} className="flex-1 items-center justify-center p-4">
          {meta.status === 'error' && !meta.url ? (
            <View className="items-center gap-3">
              <Text className="text-sm text-white/80">{t('image_viewer.load_failed')}</Text>
              <Button small onPress={() => meta.retry?.()}>{t('common.retry')}</Button>
            </View>
          ) : meta.url ? <Image source={{ uri: meta.url }} style={{ width: '100%', height: '100%' }} resizeMode="contain" />
            : <ActivityIndicator size="large" color="#6366f1" />}
        </Pressable>
      </View>
    </RNModal>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <View className="flex-1 items-center justify-center gap-3 p-6">{children}</View>;
}
function Body({ name, mode, meta, text, onDownload }: { name: string; mode: ReturnType<typeof attachmentPreview>; meta: Meta; text: AttachmentText; onDownload?: () => void }) {
  const { t } = useT();
  if (meta.status === 'error') return <Centered><Icon name="alertTriangle" size={20} className="text-content-dim" /><Text className="text-sm text-content-secondary">{t('file_viewer.error')}</Text></Centered>;
  if (meta.status !== 'ok') return <Centered><ActivityIndicator size="small" color="#6366f1" /></Centered>;
  if (mode === 'pdf' && meta.rawUrl) return <iframe src={meta.rawUrl} title={name} style={{ border: 0, width: '100%', height: '100%', background: '#fff' }} />;
  if (mode === 'markdown' || mode === 'text') {
    if (text.status === 'error') return <Centered><Text className="text-sm text-content-secondary">{t('file_viewer.error')}</Text></Centered>;
    if (text.status !== 'ok') return <Centered><ActivityIndicator size="small" color="#6366f1" /></Centered>;
    return (
      <View className="flex-1">
        <ScrollView className="flex-1" contentContainerStyle={{ padding: 16 }}>
          {mode === 'markdown' ? <SpecMarkdown content={text.text} /> : <Text selectable className="font-mono text-xs leading-5 text-content">{text.text}</Text>}
        </ScrollView>
        {text.truncated ? <Text className="border-t border-line px-4 py-2 text-[11px] text-content-dim">{t('attachment.truncated')}</Text> : null}
      </View>
    );
  }
  return (
    <Centered>
      <Text className="text-sm text-content">{name}</Text>
      <Text className="text-center text-xs text-content-tertiary">{t('attachment.unsupported')}{meta.sizeBytes !== undefined ? ` · ${formatBytes(meta.sizeBytes)}` : ''}</Text>
      {onDownload ? <Button small variant="primary" onPress={onDownload}>{t('attachment.download')}</Button> : null}
    </Centered>
  );
}

export function AttachmentViewer({ token, name, onClose }: { token: string; name: string; onClose: () => void }) {
  const { t } = useT();
  const { width, height } = useWindowDimensions();
  const meta = useAttachmentPreview(token, name);
  const mode = attachmentPreview(token);
  const text = useAttachmentText(mode === 'markdown' || mode === 'text' ? meta.rawUrl : undefined);
  useEscape(onClose);
  if (mode === 'image') return <ImageView meta={meta} name={name} onClose={onClose} />;
  const Glyph = ATTACHMENT_KIND_ICONS[attachmentKind(token)];
  const desktop = width >= 768;
  const download = meta.url ? () => downloadUrl(meta.url!) : undefined;
  return (
    <RNModal visible transparent animationType="fade" onRequestClose={onClose}>
      <View className="flex-1 items-center justify-center bg-scrim">
        <Pressable accessibilityLabel={t('common.close')} onPress={onClose} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />
        <View className={desktop ? 'overflow-hidden rounded-xl border border-line bg-surface-elevated' : 'w-full flex-1 bg-surface-elevated'} style={desktop ? { width: Math.min(1024, width * 0.92), height: height * 0.88 } : undefined}>
          <View className="flex-row items-center gap-2 border-b border-line px-3 py-2">
            <Glyph size={14} className="text-content-secondary" />
            <View className="min-w-0 flex-1">
              <Text className="text-sm text-content" numberOfLines={1}>{name}</Text>
              <AttachmentMeta token={token} meta={meta} />
            </View>
            {download ? (
              <Pressable accessibilityRole="button" accessibilityLabel={t('attachment.download')} onPress={download} className="h-7 w-7 items-center justify-center rounded-md hover:bg-surface-hover">
                <DownloadIcon size={15} className="text-content-secondary" />
              </Pressable>
            ) : null}
            <Pressable accessibilityRole="button" accessibilityLabel={t('common.close')} onPress={onClose} className="h-7 w-7 items-center justify-center rounded-md hover:bg-surface-hover">
              <Icon name="x" size={15} className="text-content-secondary" />
            </Pressable>
          </View>
          <View className="flex-1"><Body name={name} mode={mode} meta={meta} text={text} onDownload={download} /></View>
        </View>
      </View>
    </RNModal>
  );
}
