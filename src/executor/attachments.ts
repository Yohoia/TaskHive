// Attachments reaching the model, after the original machine (machine-dist.js src/lib/images.ts
// ~6054: downloadImages → `{type:'image', data, mimeType}` handed to pi's session.prompt/steer
// ~25270/25327; withImageFiles/attachmentsDir ~6091/9645 for files on disk). The original server
// lists a message's image markers on the step (MachineStep.images, index.ts:4501) and documents
// reach the agent through the `attachment` tool's short-lived URL (llms-full.txt Chief tools,
// "attachment"); locally the executor reads the stored file itself:
// - images ride as pi image content parts. pi swaps them for "(image omitted: model does not
//   support images)" when the model's `input` lacks 'image' (pi-ai transform-messages.ts:12),
//   the placeholder AgentModel.image documents (index.ts:85);
// - documents are copied to <dataDir>/pi/attachments/<conversationId>/ (outside the worktree, so a
//   checkpoint never commits them) and listed with their paths; the `attachment` tool returns a
//   text document's content or an image part, for turns without a read tool (the Chief).
// Only keys in the step's own team namespace resolve; anything else is reported unavailable.
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { ATTACHMENT_KEY_RE, ATTACHMENT_MARKER_RE, isImageMime, mimeByFileName } from '../../packages/types/src/attachments';

export interface AttachmentScope { root: string; teamId: string; dir: string }
export interface ImagePart { type: 'image'; data: string; mimeType: string }
interface Resolved { key: string; name: string; mimeType: string; path: string | null; image: boolean }

// A marker's key → the stored file, only inside the scope's team directory.
function locate(scope: AttachmentScope, key: string): string | null {
  const match = ATTACHMENT_KEY_RE.exec(key);
  if (!match || match[1] !== scope.teamId) return null;
  const base = resolve(scope.root);
  const path = resolve(base, key.slice('attachments/'.length));
  return path.startsWith(base + sep) && existsSync(path) ? path : null;
}
function resolveMarkers(scope: AttachmentScope, text: string): Resolved[] {
  const seen = new Map<string, Resolved>();
  for (const [, name, key] of text.matchAll(ATTACHMENT_MARKER_RE)) {
    if (seen.has(key)) continue;
    const mimeType = mimeByFileName(key) ?? 'application/octet-stream';
    seen.set(key, { key, name: name || 'file', mimeType, path: locate(scope, key), image: isImageMime(mimeType) });
  }
  return [...seen.values()];
}
// A readable copy per conversation: `<token>-<display name>` keeps it unique and recognisable.
function copyFor(scope: AttachmentScope, item: Resolved): string {
  const token = item.key.slice(item.key.lastIndexOf('/') + 1, item.key.lastIndexOf('.'));
  const ext = item.key.slice(item.key.lastIndexOf('.'));
  const stem = item.name.replace(/[^\w.\- ]+/g, '_').replace(/\.[A-Za-z0-9]{1,5}$/, '').slice(0, 40) || 'file';
  const target = join(scope.dir, `${token}-${stem}${ext}`);
  if (!existsSync(target) || statSync(target).size !== statSync(item.path!).size) { mkdirSync(scope.dir, { recursive: true }); copyFileSync(item.path!, target); }
  return target;
}
const imagePart = (item: Resolved): ImagePart => ({ type: 'image', data: readFileSync(item.path!).toString('base64'), mimeType: item.mimeType });

// The text a turn sends plus its image parts. Markers stay in the text (they are how the user
// wrote it, and the `attachment` tool takes their key); a short list names what is attached.
export function prepareInput(scope: AttachmentScope | undefined, text: string): { text: string; images: ImagePart[] } {
  if (!scope) return { text, images: [] };
  const items = resolveMarkers(scope, text);
  if (!items.length) return { text, images: [] };
  const images: ImagePart[] = []; const lines: string[] = [];
  for (const item of items) {
    if (!item.path) { lines.push(`- ${item.name} (${item.key}): unavailable — the file is missing or belongs to another team.`); continue; }
    try {
      if (item.image) { images.push(imagePart(item)); lines.push(`- ${item.name} (${item.key}): image, attached to this message.`); }
      else lines.push(`- ${item.name} (${item.key}): ${item.mimeType}, local copy at ${copyFor(scope, item)}`);
    } catch { lines.push(`- ${item.name} (${item.key}): unavailable — the file could not be read.`); }
  }
  return { text: `${text}\n\nAttachments:\n${lines.join('\n')}`, images };
}

// pi user message content for a steer: plain text, or text plus image parts.
export function userContent(scope: AttachmentScope | undefined, text: string): string | ({ type: 'text'; text: string } | ImagePart)[] {
  const input = prepareInput(scope, text);
  return input.images.length ? [{ type: 'text', text: input.text }, ...input.images] : input.text;
}

const TEXT_MAX = 512 * 1024; // the client's useAttachmentText cap (web entry module 1210 `k`)
const TEXT_MIME = /^(text\/|application\/(json|xml|x-yaml))/;
// The `attachment` tool (llms-full.txt: "Takes an attachment reference … (`attachments/<team>/<file>`)
// and returns a direct download URL valid for ~10 minutes"). Locally there is no URL to hand out:
// it returns the content a client would fetch — the text of a text document, the image itself —
// or, for PDF/Office files, the local copy's path, since no converter ships with this build.
export function attachmentTool(scope: AttachmentScope) {
  return {
    name: 'attachment',
    label: 'Attachment',
    description: 'Open an attachment referenced in a todo spec or a message as ![name](attachment:<key>). Pass the key (attachments/<team>/<file>). Returns a text document\'s content, an image as an image, and for other documents the path of a local copy.',
    parameters: { type: 'object', properties: { key: { type: 'string', description: 'The attachment key, attachments/<team>/<file>.' } }, required: ['key'], additionalProperties: false } as never,
    async execute(_id: string, params: { key?: unknown }) {
      const key = typeof params?.key === 'string' ? params.key.replace(/^attachment:/, '').trim() : '';
      const path = locate(scope, key);
      const text = (value: string) => ({ content: [{ type: 'text' as const, text: value }], details: {} });
      if (!path) return text(`Attachment ${key || '(none)'} is not available: the key is invalid, missing, or belongs to another team.`);
      const mimeType = mimeByFileName(key) ?? 'application/octet-stream';
      const item: Resolved = { key, name: key.slice(key.lastIndexOf('/') + 1), mimeType, path, image: isImageMime(mimeType) };
      if (item.image) return { content: [{ type: 'text' as const, text: `Attachment ${key} [${mimeType}]` }, imagePart(item)], details: {} };
      const copy = copyFor(scope, item);
      if (!TEXT_MIME.test(mimeType)) return text(`Attachment ${key} [${mimeType}, ${statSync(path).size} bytes] is a binary document; its local copy is at ${copy}. No text extraction is available in this build.`);
      const body = readFileSync(path, 'utf8');
      return text(`Attachment ${key} [${mimeType}], local copy at ${copy}:\n\n${body.length > TEXT_MAX ? `${body.slice(0, TEXT_MAX)}\n\n[truncated — read the local copy for the rest]` : body}`);
    },
  };
}
