// Uses the original renderer libraries: react-native-marked + marked (entry module 1311).
// The original exact package versions were not recovered; local versions are pinned in package.json.
// Only app-specific task sentinels, reference chips, attachment links and safe navigation extend
// the library renderer; GFM parsing, nested lists, tables and inline formatting stay in the library.
import { useMemo, type ReactNode } from 'react';
import { Linking, Pressable, Text, View, type ImageStyle, type TextStyle } from 'react-native';
import { Renderer, useMarkdown, type MarkedStyles } from 'react-native-marked';
import { Icon } from '../icons';
import { AttachmentChip } from '../attachments/Attachments';
import { unwrapCodeWrappedMarkers } from '../../../../packages/types/src/markers';
import { CHIP_SCHEMES, RefChip } from './RefChip';
import { markTaskItems } from '../../lib/todos';
import { useTokens, useTheme } from '../../theme/tokens';

class ContentRenderer extends Renderer {
  constructor(private toggle?: (index: number, checked: boolean) => void) { super(); }
  codespan(text: string, styles?: TextStyle): ReactNode {
    const task = /^\ue001([x-])(\d+)$/.exec(text);
    if (!task) return super.codespan(text, styles);
    const checked = task[1] === 'x';
    return <Pressable key={this.getKey()} accessibilityRole="checkbox" accessibilityState={{ checked, disabled: !this.toggle }} aria-checked={checked}
      disabled={!this.toggle} onPress={() => this.toggle?.(Number(task[2]), !checked)}
      className={`h-4 w-4 items-center justify-center rounded border ${checked ? 'border-accent bg-accent' : 'border-line-strong bg-surface-inset'}`}>
      {checked ? <Icon name="check" size={11} color="#ffffff" /> : null}
    </Pressable>;
  }
  link(children: string | ReactNode[], href: string, styles?: TextStyle, title?: string): ReactNode {
    if (href.startsWith('attachment:')) return <AttachmentChip key={this.getKey()} token={href.slice(11)} name={typeof children === 'string' ? children : title ?? ''} />;
    const chip = /^([a-z]+):([A-Za-z0-9_-]+)$/.exec(href);
    if (chip && CHIP_SCHEMES.has(chip[1])) return <RefChip key={this.getKey()} scheme={chip[1]} id={chip[2]} label={typeof children === 'string' ? children : title ?? ''} />;
    const safe = /^(https?:|mailto:)/i.test(href);
    return <Text key={this.getKey()} accessibilityRole={safe ? 'link' : undefined} style={styles}
      onPress={safe ? () => void Linking.openURL(href) : undefined}>{children}</Text>;
  }
  image(uri: string, alt?: string, style?: ImageStyle, title?: string): ReactNode {
    if (uri.startsWith('attachment:')) return <AttachmentChip key={this.getKey()} token={uri.slice(11)} name={alt ?? ''} />;
    // Same-origin images and image data URLs can render; remote images are blocked by the desktop
    // network policy and should not silently leak conversation contents to external image hosts.
    if (/^(data:image\/(png|jpeg|gif|webp);|\/(?!\/))/.test(uri)) return super.image(uri, alt, style, title);
    return <Text key={this.getKey()} style={{ fontSize: 13 }}>{alt ?? title ?? uri}</Text>;
  }
  linkImage(href: string, imageUrl: string, alt?: string, style?: ImageStyle, title?: string): ReactNode {
    const safe = /^(https?:|mailto:)/i.test(href);
    return <Pressable key={this.getKey()} accessibilityRole={safe ? 'link' : undefined} disabled={!safe}
      onPress={safe ? () => void Linking.openURL(href) : undefined}>{this.image(imageUrl, alt, style, title)}</Pressable>;
  }
  // The library's default table sizes itself to the entire window; conversations live in a
  // narrower column. Keep marked's parsed cells and render them within that column.
  table(header: ReactNode[][], rows: ReactNode[][][]): ReactNode {
    return <View key={this.getKey()} className="my-2 overflow-hidden rounded border border-line">
      {[header, ...rows].map((row, index) => <View key={index} className={`flex-row ${index === 0 ? 'bg-surface-secondary' : 'border-t border-line'}`}>
        {row.map((cell, column) => <View key={column} className={`min-w-0 flex-1 p-2 ${column ? 'border-l border-line' : ''}`}>
          <Text selectable className={`text-sm leading-6 text-content-secondary ${index === 0 ? 'font-semibold' : ''}`}>{cell}</Text>
        </View>)}
      </View>)}
    </View>;
  }
  html(text: string, styles?: TextStyle): ReactNode { return this.text(text, styles); }
}

export function SpecMarkdown({ content, onToggleTask }: { content: string; onToggleTask?: (index: number, checked: boolean) => void }) {
  const tokens = useTokens(); const { resolved } = useTheme();
  const renderer = useMemo(() => new ContentRenderer(onToggleTask), [onToggleTask]);
  const styles = useMemo<MarkedStyles>(() => ({
    text: { color: tokens.textSecondary, fontSize: 14, lineHeight: 24, fontFamily: 'Inter' },
    paragraph: { marginTop: 0, marginBottom: 8 },
    h1: { color: tokens.textPrimary, fontSize: 20, lineHeight: 28, fontWeight: '600', marginVertical: 8 },
    h2: { color: tokens.textPrimary, fontSize: 18, lineHeight: 26, fontWeight: '600', marginVertical: 8 },
    h3: { color: tokens.textPrimary, fontSize: 16, lineHeight: 24, fontWeight: '600' },
    h4: { color: tokens.textPrimary, fontSize: 14, fontWeight: '600' },
    h5: { color: tokens.textPrimary, fontSize: 14 }, h6: { color: tokens.textPrimary, fontSize: 14 },
    link: { color: tokens.accent }, strong: { fontWeight: '600' },
    code: { backgroundColor: tokens.surfaceSecondary, padding: 12, borderRadius: 6, marginVertical: 8 },
    codeText: { color: tokens.textPrimary, fontFamily: 'JetBrains Mono', fontSize: 12, lineHeight: 20 },
    codespan: { color: tokens.textPrimary, backgroundColor: tokens.surfaceTertiary, fontFamily: 'JetBrains Mono', fontSize: 13 },
    blockquote: { borderLeftColor: tokens.borderStrong, borderLeftWidth: 2, paddingLeft: 12, marginVertical: 8, backgroundColor: 'transparent' },
    hr: { borderColor: tokens.borderDefault, borderWidth: 0.5 },
    list: { marginVertical: 4 }, li: { color: tokens.textSecondary, fontSize: 14, lineHeight: 24 },
    table: { borderColor: tokens.borderDefault, borderWidth: 1 },
    tableRow: { borderColor: tokens.borderDefault, borderBottomWidth: 1 }, tableCell: { padding: 8 },
  }), [tokens]);
  const value = useMemo(() => markTaskItems(unwrapCodeWrappedMarkers(content).trim()), [content]);
  const elements = useMarkdown(value, { renderer, styles, colorScheme: resolved });
  return <View className="w-full" testID="content-markdown">{elements}</View>;
}
