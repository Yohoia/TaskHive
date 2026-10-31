// Small pieces the chief settings and schedules pages share, after the original's list module
// (web-beautified entry module 1095: ListCard/ListRow); PhasePill and AgentAvatar are re-exported
// from their single implementations.
import { Children, type ReactElement, type ReactNode, cloneElement, isValidElement } from 'react';
import { Pressable, View } from 'react-native';
import { Select } from '../ui';

// Rows inside a ListCard get a divider under every row but the last. The card does not clip
// (a row's dropdown has to overflow it), so the outer rows carry the rounding, and earlier rows
// stack above later ones so an open dropdown covers the rows below.
type RowSlot = { divided?: boolean; first?: boolean; last?: boolean; layer?: number };
export function ListCard({ children, className = '' }: { children: ReactNode; className?: string }) {
  const rows = Children.toArray(children).filter(isValidElement) as ReactElement<RowSlot>[];
  return (
    <View className={`rounded-xl border border-line ${className}`}>
      {rows.map((row, index) => cloneElement(row, { divided: index < rows.length - 1, first: index === 0, last: index === rows.length - 1, layer: rows.length - index }))}
    </View>
  );
}

export function ListRow({ children, onPress, divided, first, last, layer, className = '' }: RowSlot & {
  children: ReactNode; onPress?: () => void; className?: string;
}) {
  const base = `flex flex-row items-center gap-3 bg-surface-secondary px-4 py-3 ${divided ? 'border-b border-line' : ''} ${first ? 'rounded-t-xl' : ''} ${last ? 'rounded-b-xl' : ''} ${className}`;
  const style = layer ? { zIndex: layer } : undefined;
  return onPress ? (
    <Pressable accessibilityRole="button" onPress={onPress} style={style} className={`${base} hover:bg-surface-hover active:bg-surface-hover`}>{children}</Pressable>
  ) : (
    <View style={style} className={base}>{children}</View>
  );
}

// A vertical stack whose earlier children sit above later ones, so a Select's open list is not
// painted over by the fields below it (every RNW View is its own zIndex-0 layer).
export function LayeredStack({ children, className = '' }: { children: ReactNode; className?: string }) {
  const items = Children.toArray(children).filter(isValidElement);
  return (
    <View className={className}>
      {items.map((item, index) => <View key={item.key ?? index} style={{ zIndex: items.length - index }}>{item}</View>)}
    </View>
  );
}

// The shared Select sized for the right-hand side of a ListRow.
export function RowSelect<T extends string>(props: Parameters<typeof Select<T>>[0]) {
  return (
    <View className="-mb-3 w-56 max-w-[60%]">
      <Select {...props} />
    </View>
  );
}

export { PhasePill } from '../todo/PhasePill';
export { AgentAvatar } from '../team/AgentAvatar';
