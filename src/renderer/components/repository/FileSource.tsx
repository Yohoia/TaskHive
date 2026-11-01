// One repository file at a ref (web entry module 1417 FileSource, previews from 1415 FilePreview
// and 1382 RawFilePreview, kinds from 1381). Text comes from GET /file; images, media, PDFs and
// HTML load from the token-guarded raw route. The raw route serves repository HTML/SVG sandboxed
// (server repository.ts rawPolicy), and the iframe adds its own sandbox. Not rebuilt here: syntax
// highlighting (the original's FileCode parsers), relative links/images inside Markdown, and the
// sheet/Word renderers, which are offered as a download instead.
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { texToMarkdown } from '../../../../packages/types/src/tex-markdown';
import { useT } from '../../lib/i18n';
import { toast } from '../../lib/toast';
import {
  FILE_ERROR_KEYS, downloadRepoFile, fetchRepoFile, fileErrorOf, formatBytes, isImagePath, previewKind, rawPreviewKind, useRawFileUrl,
  type FileLoad, type PreviewKind,
} from '../../lib/repository';
import { CenteredState } from '../project/CenteredState';
import { SpecMarkdown } from '../todo/SpecMarkdown';
import { Button } from '../ui';
import { Icon, type IconName } from '../icons';
import { Skeleton } from './FileBrowser';

const STATE_ICONS: Partial<Record<keyof typeof FILE_ERROR_KEYS, IconName>> = { not_found: 'file', repo_not_linked: 'gitBranch', error: 'alertTriangle', symlink_outside_repository: 'alertTriangle' };

export function FileSource({ projectId, path, gitRef, sizeBytes, preview = false }: {
  projectId: string; path: string; gitRef?: string; sizeBytes?: number | null; preview?: boolean;
}) {
  const { t } = useT();
  const [load, setLoad] = useState<FileLoad>({ status: 'loading' });
  const image = isImagePath(path);
  const kind = previewKind(path);
  const raw = rawPreviewKind(path);
  const rawUrl = useRawFileUrl(projectId, path, gitRef, image || raw != null || (preview && kind === 'html'));
  useEffect(() => {
    if (!projectId || !path || image || raw) return;
    let gone = false;
    setLoad({ status: 'loading' });
    fetchRepoFile(projectId, path, gitRef).then(content => { if (!gone) setLoad({ status: 'ok', content }); }, error => { if (!gone) setLoad({ status: fileErrorOf(error) }); });
    return () => { gone = true; };
  }, [projectId, path, gitRef, image, raw]);
  const download = () => { downloadRepoFile(projectId, gitRef ?? '', path).catch(() => toast.error(t('file_browser.download_failed'))); };

  const media = image ? 'image' as const : raw === 'pdf' || raw === 'video' || raw === 'audio' ? raw : null;
  if (media) {
    if (rawUrl.status === 'ok') return <RawPreview uri={rawUrl.uri} kind={media} title={path} />;
    if (rawUrl.status === 'error') return <CenteredState icon="alertTriangle" title={t('file_viewer.error')} />;
    return <View className="flex-1 items-center justify-center" style={{ minHeight: 320 }}><Text className="text-indigo-500">…</Text></View>;
  }
  if (raw) return <Unpreviewable name={path.split('/').pop() || path} reason={t('file_viewer.no_preview')} sizeBytes={sizeBytes} onDownload={download} />;
  if (load.status === 'loading') return <Skeleton widths={['w-11/12', 'w-2/3', 'w-3/4']} />;
  if (load.status === 'ok') {
    if (preview && kind && canPreviewSide(kind, load.content)) return <FilePreview kind={kind} content={load.content} htmlUri={rawUrl.status === 'ok' ? rawUrl.uri : null} path={path} />;
    return <FileCode content={load.content} />;
  }
  if (load.status === 'binary' || load.status === 'too_large') {
    return <Unpreviewable name={path.split('/').pop() || path} reason={t(FILE_ERROR_KEYS[load.status])} sizeBytes={sizeBytes} onDownload={download} />;
  }
  return <CenteredState icon={STATE_ICONS[load.status] ?? 'alertTriangle'} title={t(FILE_ERROR_KEYS[load.status])} />;
}

// canPreviewSide (module 1415): an .svg only previews when it really is SVG markup.
function canPreviewSide(kind: PreviewKind, content: string): boolean {
  if (!content) return false;
  if (kind !== 'svg') return true;
  const head = content.trimStart();
  return head.startsWith('<svg') || head.startsWith('<?xml');
}

function FilePreview({ kind, content, htmlUri, path }: { kind: PreviewKind; content: string; htmlUri: string | null; path: string }) {
  const svg = useMemo(() => (kind === 'svg' ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(content)}` : ''), [kind, content]);
  if (kind === 'svg') return <RawPreview uri={svg} kind="image" title={path} />;
  if (kind === 'html') return htmlUri ? <RawPreview uri={htmlUri} kind="html" title={path} /> : <Skeleton />;
  if (kind === 'csv') return <CsvTable content={content} delimiter={/\.tsv$/i.test(path) ? '\t' : ','} />;
  return (
    <ScrollView className="flex-1" contentContainerStyle={{ padding: 16, paddingBottom: 24 }}>
      <View style={{ width: '100%', maxWidth: 768, alignSelf: 'center' }}>
        <SpecMarkdown content={kind === 'tex' ? texToMarkdown(content) : content} />
      </View>
    </ScrollView>
  );
}

// Browser elements: react-native-web renders these as-is (the app is web-only).
function RawPreview({ uri, kind, title }: { uri: string; kind: 'image' | 'pdf' | 'video' | 'audio' | 'html'; title: string }) {
  const frame = { width: '100%', height: '100%', border: 0, flex: 1, minHeight: 320, background: 'transparent' } as const;
  return (
    <View className="flex-1 items-center justify-center p-4" style={{ minHeight: 320 }}>
      {kind === 'image' ? <img src={uri} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'scale-down' }} />
        : kind === 'video' ? <video src={uri} controls style={{ maxWidth: '100%', maxHeight: '100%' }} />
        : kind === 'audio' ? <audio src={uri} controls />
        : kind === 'html' ? <iframe src={uri} title={title} sandbox="allow-scripts" style={{ ...frame, background: '#fff' }} />
        : <iframe src={uri} title={title} style={frame} />}
    </View>
  );
}

// FileCode (module 1308) without its highlighter: a line-number gutter and the text, scrolling
// both ways. One Text per column keeps a 1 MB file cheap to lay out.
function FileCode({ content }: { content: string }) {
  const lines = useMemo(() => content.replace(/\n$/, '').split('\n'), [content]);
  const numbers = useMemo(() => lines.map((_, index) => index + 1).join('\n'), [lines]);
  const gutter = (Math.max(2, String(lines.length).length) + 2) * 7.2;
  return (
    <ScrollView className="flex-1" contentContainerStyle={{ paddingVertical: 8 }}>
      <View className="flex flex-row">
        <Text className="select-none text-right font-mono text-[12px] leading-5 text-content-dim" style={{ width: gutter, paddingRight: 12 }}>{numbers}</Text>
        <ScrollView horizontal className="flex-1">
          <Text selectable className="pr-4 font-mono text-[12px] leading-5 text-content-secondary">{lines.join('\n')}</Text>
        </ScrollView>
      </View>
    </ScrollView>
  );
}

// A table for .csv/.tsv (the original's CsvPreview, module 1253, without its sorting): RFC 4180
// quoting, first row as the header, up to 1000 rows.
function CsvTable({ content, delimiter }: { content: string; delimiter: string }) {
  const rows = useMemo(() => {
    const out: string[][] = []; let row: string[] = []; let cell = ''; let quoted = false;
    for (let i = 0; i < content.length && out.length < 1000; i++) {
      const ch = content[i];
      if (quoted) { if (ch === '"' && content[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch; }
      else if (ch === '"' && !cell) quoted = true;
      else if (ch === delimiter) { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && content[i + 1] === '\n') i++; row.push(cell); out.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if (cell || row.length) { row.push(cell); out.push(row); }
    return out;
  }, [content, delimiter]);
  return (
    <ScrollView className="flex-1">
      <ScrollView horizontal contentContainerStyle={{ padding: 12 }}>
        <View className="overflow-hidden rounded-md border border-line">
          {rows.map((cells, index) => (
            <View key={index} className={`flex flex-row ${index === 0 ? 'bg-surface-secondary' : 'border-t border-line'}`}>
              {cells.map((value, column) => <Text key={column} className={`w-40 px-2 py-1 text-xs ${index === 0 ? 'font-medium text-content' : 'text-content-secondary'}`} numberOfLines={1}>{value}</Text>)}
            </View>
          ))}
        </View>
      </ScrollView>
    </ScrollView>
  );
}

// UnpreviewableFile (module 1387): the name, why it has no preview, its size and a download.
function Unpreviewable({ name, reason, sizeBytes, onDownload }: { name: string; reason: string; sizeBytes?: number | null; onDownload: () => void }) {
  const { t } = useT();
  return (
    <CenteredState
      icon="file"
      title={name}
      body={sizeBytes != null ? `${reason} · ${formatBytes(sizeBytes)}` : reason}
      action={<Button small onPress={onDownload}><Icon name="download" size={13} /><Text className="text-xs font-medium text-content-secondary">{t('file_browser.download')}</Text></Button>}
    />
  );
}
