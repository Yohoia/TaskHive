// Attachment client, after the original's upload module (web entry module 1117: uploadAttachment,
// the image compressor, uploadingMarker/attachmentMarker, attachmentPreviewUrls), its preview
// client (module 1210: useAttachmentPreview/useAttachmentText with a 480s meta cache and a 512KB
// text cap), the composer hook (module 1170 useAttachmentUpload), the web file picker (module 1171
// pickFiles) and paste/drop (module 1172 usePasteOrDrop). The composer's text is the single source
// of truth for what's attached: `![name](uploading:<tmp>)` while in flight, then
// `![name](attachment:<key>)` (packages/core/src/attachments.ts reads both).
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  IMAGE_EXT, MAX_ATTACHMENTS_PER_MESSAGE, ATTACHMENT_ACCEPT, UPLOAD_ASIS_MAX_BYTES, UPLOAD_JPEG_QUALITY, UPLOAD_MAX_EDGE,
  extForMime, maxBytesForExt, megabytes, resolveUploadMimeType,
} from '../../../packages/types/src/attachments';
import { attachmentDisplayName, attachmentMarkerCount, hasPendingUploads, isImagePick, markerKind, parseAttachmentMarkers, type AttachmentMarker } from '../../../packages/core/src/attachments';
import { api } from './api';
import { fetchModels, type TeamModel } from './stores';
import { useT } from './i18n';
import { toast } from './toast';

export class AttachmentTooLargeError extends Error { constructor(readonly maxBytes: number) { super('attachment_too_large'); } }
export class AttachmentTypeError extends Error {}

// Local object URLs for what this page picked, so a tile and a fresh bubble show at once.
export const attachmentPreviewUrls = new Map<string, string>();
export const localAttachmentUrl = (token: string): string | undefined => attachmentPreviewUrls.get(token);
export const uploadingMarker = (name: string, id: string) => `![${name}](uploading:${id})`;
export const attachmentMarker = (name: string, key: string) => `![${name}](attachment:${key})`;

export interface PickedFile { uri: string; mimeType?: string; fileName?: string; size?: number; blob?: Blob }
const fromFile = (file: File): PickedFile => ({ uri: URL.createObjectURL(file), mimeType: file.type || undefined, fileName: file.name || undefined, size: file.size, blob: file });

// Module 1117 `h`: GIFs go whole; a small image within the long edge goes as is; anything else is
// drawn onto a white canvas at ≤1568px and re-encoded as JPEG.
async function compress(file: PickedFile): Promise<Blob> {
  const type = file.mimeType ?? 'image/jpeg';
  const original = async () => file.blob ?? (await fetch(file.uri)).blob();
  if (type === 'image/gif') return original();
  let img: HTMLImageElement;
  try { img = await new Promise((ok, fail) => { const el = new Image(); el.onload = () => ok(el); el.onerror = () => fail(new Error('image decode failed')); el.src = file.uri; }); }
  catch { return original(); }
  const width = img.naturalWidth || img.width, height = img.naturalHeight || img.height;
  if (width <= 0 || height <= 0) return original();
  const edge = Math.max(width, height);
  if (IMAGE_EXT[type] && edge <= UPLOAD_MAX_EDGE) { const blob = await original(); if (blob.size <= UPLOAD_ASIS_MAX_BYTES) return blob; }
  const scale = Math.min(1, UPLOAD_MAX_EDGE / edge);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return original();
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return (await new Promise<Blob | null>(ok => canvas.toBlob(ok, 'image/jpeg', UPLOAD_JPEG_QUALITY))) ?? original();
}
interface Prepared { blob: Blob; fileName: string; mimeType: string; ext: string }
async function prepare(file: PickedFile): Promise<Prepared> {
  if (isImagePick(file)) {
    const blob = await compress(file);
    const mimeType = blob.type || file.mimeType || 'image/jpeg';
    const ext = IMAGE_EXT[mimeType];
    if (!ext) throw new AttachmentTypeError(mimeType);
    return { blob, fileName: `${attachmentDisplayName(file.fileName?.replace(/\.[^.]+$/, ''), 'image')}.${ext}`, mimeType, ext };
  }
  const mimeType = resolveUploadMimeType(file.fileName, file.mimeType);
  const ext = extForMime(mimeType);
  if (!mimeType || !ext) throw new AttachmentTypeError(file.mimeType ?? file.fileName ?? 'unknown');
  return { blob: file.blob ?? (await (await fetch(file.uri)).blob()), fileName: file.fileName?.trim() || `${attachmentDisplayName(file.fileName)}.${ext}`, mimeType, ext };
}

// Grant first (POST /api/uploads/grant), then the multipart `file` POST answering `201 {key}`.
export async function uploadAttachment(teamId: string, file: PickedFile): Promise<{ key: string }> {
  const prepared = await prepare(file);
  const maxBytes = maxBytesForExt(prepared.ext);
  if (prepared.blob.size > maxBytes) throw new AttachmentTooLargeError(maxBytes);
  const target = await api<{ uploadUrl: string; grant: string | null }>('/api/uploads/grant', {
    method: 'POST', body: { kind: 'attachment', teamId, fileName: prepared.fileName.slice(0, 255), mimeType: prepared.mimeType, size: prepared.blob.size },
  }).catch(error => { throw error?.status === 413 ? new AttachmentTooLargeError(maxBytes) : error?.status === 415 ? new AttachmentTypeError(prepared.mimeType) : error; });
  const form = new FormData(); form.append('file', prepared.blob, prepared.fileName);
  const res = await fetch(target.uploadUrl, { method: 'POST', body: form, headers: target.grant ? { Authorization: `Bearer ${target.grant}` } : undefined });
  const body = await res.json().catch(() => null) as { key?: string; error?: string; maxBytes?: number } | null;
  if (res.status === 413) throw new AttachmentTooLargeError(body?.maxBytes ?? maxBytes);
  if (res.status === 415) throw new AttachmentTypeError(prepared.mimeType);
  if ((res.status !== 201 && res.status !== 200) || !body?.key) throw new Error(body?.error ?? `HTTP ${res.status}`);
  return { key: body.key };
}

// ── Preview meta (module 1210) ──────────────────────────────────────────────────────────────────
export interface AttachmentMetaResponse { mode: string; downloadUrl: string; sizeBytes?: number; createdAt?: number; token?: string; fileName?: string }
export interface AttachmentMeta { status: 'loading' | 'ok' | 'error'; mode?: string; url?: string; rawUrl?: string; sizeBytes?: number; createdAt?: number; retry?: () => void }
const META_TTL_MS = 480_000;
const inflight = new Map<string, { at: number; result: Promise<AttachmentMetaResponse> }>();
const settled = new Map<string, { at: number; value: AttachmentMetaResponse }>();
const cacheKey = (key: string, name?: string) => (name ? `${key}\0${name}` : key);
const encodeKey = (key: string) => key.split('/').map(encodeURIComponent).join('/');
function toMeta(key: string, value: AttachmentMetaResponse): AttachmentMeta {
  return { status: 'ok', mode: value.mode, url: localAttachmentUrl(key) ?? value.downloadUrl, sizeBytes: value.sizeBytes, createdAt: value.createdAt, rawUrl: value.token ? `/api/attachments/raw/${value.token}/${encodeKey(key)}` : undefined };
}
function cached(key: string | undefined, name?: string): AttachmentMeta {
  if (!key) return { status: 'ok' };
  const hit = settled.get(cacheKey(key, name));
  return hit && Date.now() - hit.at < META_TTL_MS ? toMeta(key, hit.value) : { status: 'loading' };
}
function fetchMeta(key: string, name?: string): Promise<AttachmentMetaResponse> {
  const id = cacheKey(key, name); const hit = inflight.get(id);
  if (hit && Date.now() - hit.at < META_TTL_MS) return hit.result;
  const params = new URLSearchParams({ key, ...(name ? { name } : {}) });
  const result = api<AttachmentMetaResponse>(`/api/attachments/preview?${params}`);
  result.then(value => { settled.set(id, { at: Date.now(), value }); }, () => { if (inflight.get(id)?.result === result) inflight.delete(id); });
  inflight.set(id, { at: Date.now(), result });
  return result;
}
// Mints the signed URL at the moment of use: an expired one costs one request on the next look.
export function useAttachmentPreview(key: string | undefined, name?: string): AttachmentMeta {
  const [meta, setMeta] = useState<AttachmentMeta>(() => cached(key, name));
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt(n => n + 1), []);
  useEffect(() => {
    const now = cached(key, name); setMeta(now);
    if (!key || now.status === 'ok') return;
    let live = true;
    fetchMeta(key, name).then(value => { if (live) setMeta(toMeta(key, value)); }).catch(() => { if (live) setMeta({ status: 'error', url: localAttachmentUrl(key) }); });
    return () => { live = false; };
  }, [key, name, attempt]);
  return { ...meta, retry };
}
const TEXT_MAX = 524_288;
export type AttachmentText = { status: 'loading' | 'error' } | { status: 'ok'; text: string; truncated?: boolean };
export function useAttachmentText(url: string | undefined): AttachmentText {
  const [state, setState] = useState<AttachmentText>({ status: 'loading' });
  useEffect(() => {
    if (!url) return;
    let live = true; setState({ status: 'loading' });
    fetch(url).then(res => (res.ok ? res.text() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then(text => { if (live) setState(text.length > TEXT_MAX ? { status: 'ok', text: text.slice(0, TEXT_MAX), truncated: true } : { status: 'ok', text }); })
      .catch(() => { if (live) setState({ status: 'error' }); });
    return () => { live = false; };
  }, [url]);
  return state;
}
// A forced download through the browser (Electron's default save flow).
export function downloadUrl(url: string): void {
  const a = document.createElement('a'); a.href = url; a.rel = 'noopener'; a.download = ''; document.body.appendChild(a); a.click(); a.remove();
}

// ── Composer (modules 1170–1172) ────────────────────────────────────────────────────────────────
export function pickFiles(limit: number): Promise<PickedFile[]> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = ATTACHMENT_ACCEPT; input.multiple = true;
    let done = false;
    const finish = (files: PickedFile[]) => { if (done) return; done = true; window.removeEventListener('focus', onFocus); resolve(files); };
    const onFocus = () => setTimeout(() => finish([]), 300);
    input.addEventListener('change', () => finish(Array.from(input.files ?? []).slice(0, limit).map(fromFile)));
    input.addEventListener('cancel', () => finish([]));
    window.addEventListener('focus', onFocus, { once: true });
    input.click();
  });
}

export interface ComposerText { getText: () => string; update: (fn: (text: string) => string) => void }
let uploadSeq = 0;
// Each file gets an `uploading:` placeholder at once, swapped for the finished marker (or removed
// with a toast) when its upload settles; the per-message cap counts both kinds.
export function useAttachmentUpload(teamId: string | null, composer: ComposerText) {
  const { t } = useT();
  const ref = useRef(composer); ref.current = composer;
  const upload = useCallback(async (file: PickedFile, tmp: string, name: string) => {
    const placeholder = uploadingMarker(name, tmp);
    try {
      const { key } = await uploadAttachment(teamId!, file);
      const local = attachmentPreviewUrls.get(tmp); if (local) attachmentPreviewUrls.set(key, local);
      ref.current.update(text => text.replace(placeholder, attachmentMarker(name, key)));
    } catch (error) {
      ref.current.update(text => text.replace(placeholder, ''));
      toast.error(error instanceof AttachmentTooLargeError ? t('chat.attachment_too_large', { limit: megabytes(error.maxBytes) })
        : t(error instanceof AttachmentTypeError ? 'chat.attachment_unsupported' : 'chat.attachment_failed'));
    }
  }, [teamId, t]);
  const attach = useCallback((files: PickedFile[]) => {
    if (!teamId || !files.length) return;
    for (const file of files) {
      if (attachmentMarkerCount(ref.current.getText()) >= MAX_ATTACHMENTS_PER_MESSAGE) { toast.error(t('chat.attachment_limit')); break; }
      const tmp = `${++uploadSeq}-${Date.now().toString(36)}`;
      const name = attachmentDisplayName(file.fileName, isImagePick(file) ? 'image' : 'file');
      if (isImagePick(file)) attachmentPreviewUrls.set(tmp, file.uri);
      ref.current.update(text => `${text}${!text.length || text.endsWith('\n') || text.endsWith(' ') ? '' : ' '}${uploadingMarker(name, tmp)}`);
      void upload(file, tmp, name);
    }
  }, [teamId, upload, t]);
  const pick = useCallback(() => {
    if (!teamId) return;
    const room = MAX_ATTACHMENTS_PER_MESSAGE - attachmentMarkerCount(ref.current.getText());
    if (room <= 0) { toast.error(t('chat.attachment_limit')); return; }
    void pickFiles(room).then(attach);
  }, [teamId, attach, t]);
  return { attach, pick };
}

// A composer holding draft text in React state: the hook reads the latest text through a ref that
// every update keeps in step, so back-to-back swaps never see a stale value.
export function useComposerText(value: string, setValue: (next: string) => void): ComposerText {
  const latest = useRef(value); latest.current = value;
  return useRef<ComposerText>({
    getText: () => latest.current,
    update: fn => { latest.current = fn(latest.current); setValue(latest.current); },
  }).current;
}

// Past this a paste becomes `pasted-text.md` (llms-full.txt:1108, changelog "A long paste
// becomes an attachment").
const PASTE_ATTACH_CHARS = 10_000;
// Paste and drop on the input's DOM node (module 1172); `enabled` gates both.
export function usePasteOrDrop(target: RefObject<unknown>, attach: (files: PickedFile[]) => void, enabled: boolean): void {
  const attachRef = useRef(attach); attachRef.current = attach;
  const enabledRef = useRef(enabled); enabledRef.current = enabled;
  useEffect(() => {
    let off: (() => void) | undefined; let gone = false;
    const take = (event: Event, files: File[]) => {
      if (!files.length) return false;
      event.preventDefault(); event.stopPropagation();
      if (enabledRef.current) attachRef.current(files.map(fromFile));
      return true;
    };
    const bind = () => {
      const node = target.current as HTMLElement | null;
      if (!node || typeof node.addEventListener !== 'function') return false;
      const onPaste = (event: ClipboardEvent) => {
        const data = event.clipboardData;
        const files = Array.from(data?.files ?? []);
        const items = files.length ? files : Array.from(data?.items ?? []).map(item => (item.kind === 'file' ? item.getAsFile() : null)).filter((f): f is File => !!f);
        if (take(event, items)) return;
        const text = data?.getData('text/plain') ?? '';
        if (text.length > PASTE_ATTACH_CHARS && enabledRef.current) take(event, [new File([text], 'pasted-text.md', { type: 'text/markdown' })]);
      };
      const onDragOver = (event: DragEvent) => event.preventDefault();
      const onDrop = (event: DragEvent) => { take(event, Array.from(event.dataTransfer?.files ?? [])); };
      node.addEventListener('paste', onPaste as EventListener); node.addEventListener('dragover', onDragOver as EventListener); node.addEventListener('drop', onDrop as EventListener);
      off = () => { node.removeEventListener('paste', onPaste as EventListener); node.removeEventListener('dragover', onDragOver as EventListener); node.removeEventListener('drop', onDrop as EventListener); };
      return true;
    };
    if (!bind()) { const frame = requestAnimationFrame(() => { if (!gone) bind(); }); return () => { gone = true; cancelAnimationFrame(frame); off?.(); }; }
    return () => { gone = true; off?.(); };
  }, [target]);
}

// The composer's image-capability notice (entry ~181750): an image in the draft and an agent
// model whose `input` lacks 'image' (pi then sends its placeholder instead).
export const draftHasImage = (text: string): boolean => parseAttachmentMarkers(text).some(marker => markerKind(marker) === 'image');
export function modelTakesImages(models: { provider?: string; id?: string; modelId?: string; input?: string[] }[] | null, ref: { provider?: string | null; modelId?: string | null } | null): boolean | null {
  if (!models || !ref?.provider || !ref.modelId) return null;
  const model = models.find(row => row.provider === ref.provider && (row.modelId ?? row.id) === ref.modelId);
  return model ? (model.input ?? ['text']).includes('image') : null;
}

// A message composer's attachments. A plain TextInput cannot fold markers into chips the way the
// original's editor does (apps/app/lib/chipText.ts), so the markers live beside the typed text and
// join it on send — the sent content is the same `text ![name](attachment:key)` either way.
export function useComposerAttachments(teamId: string | null, inputRef: RefObject<unknown>, enabled = true) {
  const [attached, setAttached] = useState('');
  const text = useComposerText(attached, setAttached);
  const { attach, pick } = useAttachmentUpload(teamId, text);
  usePasteOrDrop(inputRef, attach, enabled && !!teamId);
  const markers = useMemo(() => parseAttachmentMarkers(attached), [attached]);
  const remove = useCallback((marker: AttachmentMarker) => text.update(value => value.replace(marker.marker, '').replace(/[ \t]{2,}/g, ' ').trim()), [text]);
  const clear = useCallback(() => text.update(() => ''), [text]);
  const compose = useCallback((draft: string) => { const typed = draft.trim(); const files = text.getText().trim(); return `${typed}${typed && files ? ' ' : ''}${files}`; }, [text]);
  return { markers, attach, pick, remove, clear, compose, pending: hasPendingUploads(attached), hasImage: draftHasImage(attached), restore: (value: string) => text.update(() => value), attached };
}

// Whether the agent's model takes images, from the team's model catalog; null while unknown.
export function useModelImageSupport(teamId: string | null, ref: { provider?: string | null; modelId?: string | null } | null): { takes: boolean | null; label: string } {
  const [models, setModels] = useState<TeamModel[] | null>(null);
  useEffect(() => { if (!teamId) return; let live = true; void fetchModels(teamId).then(rows => { if (live) setModels(rows); }); return () => { live = false; }; }, [teamId]);
  const model = models?.find(row => row.provider === ref?.provider && (row.modelId ?? row.id) === ref?.modelId);
  return { takes: modelTakesImages(models as never, ref), label: model?.label ?? model?.name ?? ref?.modelId ?? '' };
}

// The spec editor's attachments: markers stay in the spec where the author put them (the stored
// spec is that text), new ones append at the end, and save waits for in-flight uploads.
export function useSpecAttachments(teamId: string | null, spec: string, setSpec: (next: string) => void, inputRef: RefObject<unknown>, enabled = true) {
  const text = useComposerText(spec, setSpec);
  const { attach, pick } = useAttachmentUpload(teamId, text);
  usePasteOrDrop(inputRef, attach, enabled && !!teamId);
  const markers = useMemo(() => parseAttachmentMarkers(spec), [spec]);
  const remove = useCallback((marker: AttachmentMarker) => text.update(value => value.replace(marker.marker, '')), [text]);
  return { markers, pick, remove, pending: hasPendingUploads(spec) };
}
