// DiceBear source and options match original module 1084: stable actor seed, 128px SVG,
// avatarFraming per style, default style fallback; no network or copied vendor bundle.
import { createAvatar, type Style, type StyleOptions } from '@dicebear/core';
import { notionists, lorelei, openPeeps, avataaars, bottts, thumbs, pixelArt, shapes, glass, identicon } from '@dicebear/collection';
import { avatarFraming } from '../../../packages/core/src/avatar';
import { DEFAULT_AVATAR_STYLE } from '../../../packages/types/src/avatar';
const generator = <T extends object>(style: Style<T>) => (seed: string, id: string) => createAvatar(style, { seed, size: 128, ...avatarFraming(id) } as StyleOptions<T>).toString();
const styles = {
  notionists: generator(notionists), lorelei: generator(lorelei), openPeeps: generator(openPeeps),
  avataaars: generator(avataaars), bottts: generator(bottts), thumbs: generator(thumbs),
  pixelArt: generator(pixelArt), shapes: generator(shapes), glass: generator(glass), identicon: generator(identicon),
};
const cache = new Map<string, string>();
export function avatarXml(style: string, seed: string): string {
  const id = Object.hasOwn(styles, style) ? style as keyof typeof styles : DEFAULT_AVATAR_STYLE;
  const key = `${id}|${seed}`;
  const cached = cache.get(key); if (cached) return cached;
  const xml = styles[id](seed, id).replace(/shape-rendering="auto"/g, 'shape-rendering="geometricPrecision"');
  if (cache.size >= 256) cache.delete(cache.keys().next().value!);
  cache.set(key, xml); return xml;
}
