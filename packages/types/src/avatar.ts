// Narrow recovery of the avatar style registry from the evidence barrel `index.ts:1145–1151`.
// Consumed by packages/core/src/avatar.ts.

export const AVATAR_STYLES = [
  'notionists', 'lorelei', 'openPeeps', 'avataaars', 'bottts',
  'thumbs', 'pixelArt', 'shapes', 'glass', 'identicon',
] as const
export type AvatarStyle = (typeof AVATAR_STYLES)[number]
export const DEFAULT_AVATAR_STYLE: AvatarStyle = 'notionists'
