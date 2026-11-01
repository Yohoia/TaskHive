// Attachment glyphs, geometry verbatim from the original icon module (web entry module 962:
// ATTACHMENT_KIND_ICONS `J = { image: Y, pdf: K, sheet: Q, slides: X, text: $, file: T }`
// ~112333–112460, DownloadIcon ~109939, PaperclipIcon = T). Kept beside the attachment components
// because the PDF glyph mixes stroked and filled paths, which components/icons.tsx does not model.
import Svg, { Circle, Line, Path, Polyline, Rect } from 'react-native-svg';
import { cssInterop } from 'nativewind';
import type { AttachmentKind } from '../../../../packages/types/src/attachments';

cssInterop(Svg, { className: 'style' });

interface GlyphProps { size?: number; className?: string; strokeWidth?: number }
const PAGE = 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z';
const FOLD = 'M14 2v6h6';
const PDF_LETTERS = [
  'M5.7 13.4h3.8v1h-3.8z', 'M5.7 13.4h1v6h-1z', 'M8.5 13.4h1v3h-1z', 'M5.7 15.4h3.8v1h-3.8z',
  'M10.1 13.4h1v6h-1z', 'M10.1 13.4h3.8v1h-3.8z', 'M12.9 13.4h1v6h-1z', 'M10.1 18.4h3.8v1h-3.8z',
  'M14.5 13.4h1v6h-1z', 'M14.5 13.4h3.8v1h-3.8z', 'M14.5 15.9h3v1h-3z',
].join('');

function Frame({ size, className, strokeWidth = 2, children }: GlyphProps & { size: number; children: React.ReactNode }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className}>
      {children}
    </Svg>
  );
}
export const PaperclipIcon = ({ size = 16, ...rest }: GlyphProps) => (
  <Frame size={size} {...rest}><Path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" /></Frame>
);
export const DownloadIcon = ({ size = 18, ...rest }: GlyphProps) => (
  <Frame size={size} {...rest}><Path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><Polyline points="7 10 12 15 17 10" /><Line x1="12" y1="15" x2="12" y2="3" /></Frame>
);
const ImageGlyph = ({ size = 16, ...rest }: GlyphProps) => (
  <Frame size={size} {...rest}><Rect x="3" y="3" width="18" height="18" rx="2" ry="2" /><Circle cx="8.5" cy="8.5" r="1.5" /><Polyline points="21 15 16 10 5 21" /></Frame>
);
const PdfGlyph = ({ size = 16, ...rest }: GlyphProps) => (
  <Frame size={size} {...rest}><Path d={PAGE} /><Path d={FOLD} /><Path d={PDF_LETTERS} fill="currentColor" stroke="none" /></Frame>
);
const SheetGlyph = ({ size = 16, ...rest }: GlyphProps) => (
  <Frame size={size} {...rest}><Path d={PAGE} /><Path d={FOLD} /><Rect x="7" y="12.5" width="10" height="7" rx="1" /><Path d="M7 16h10M12 12.5v7" /></Frame>
);
const SlidesGlyph = ({ size = 16, ...rest }: GlyphProps) => (
  <Frame size={size} {...rest}><Path d={PAGE} /><Path d={FOLD} /><Path d="M8 14h.01M11 14h6M8 18h.01M11 18h6" /></Frame>
);
const TextGlyph = ({ size = 11, ...rest }: GlyphProps) => (
  <Frame size={size} {...rest}><Path d={PAGE} /><Path d={FOLD} /><Path d="M8 13h8M8 17h8" /></Frame>
);
export const ATTACHMENT_KIND_ICONS: Record<AttachmentKind, (props: GlyphProps) => React.JSX.Element> = {
  image: ImageGlyph, pdf: PdfGlyph, sheet: SheetGlyph, slides: SlidesGlyph, text: TextGlyph, file: PaperclipIcon,
};
