// Anchored action menu — the shell's slice of the original's ActionSheet (entry module 1094):
// right-click / long-press menus on topic rows and board cards, and the menus anchored under a
// trigger (team switcher, topic filter, rail popovers). One host renders the open menu.
import type { ReactNode } from 'react';
import { Modal as RNModal, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { createStore, useStore } from '../lib/store';
import { Icon, type IconName } from './icons';

export interface ActionItem {
  label: string;
  icon?: IconName;
  prefix?: ReactNode;
  hint?: string;
  subtitle?: string;
  selected?: boolean;
  danger?: boolean;
  disabled?: boolean;
  // Items of a later section are set off by a rule.
  section?: string;
  onPress: () => void;
}

export interface ActionMenuRequest {
  x: number;
  y: number;
  title?: string;
  width?: number;
  items: ActionItem[];
}

const menuStore = createStore<ActionMenuRequest | null>(null);

export function openActionMenu(request: ActionMenuRequest): void {
  menuStore.set(request);
}

export function closeActionMenu(): void {
  menuStore.set(null);
}

// Anchor below the pressed element (web: its bounding box), else at the press point.
export function anchorBelow(event: { currentTarget?: unknown; target?: unknown; nativeEvent?: { pageX?: number; pageY?: number } }): { x: number; y: number } {
  for (const node of [event.currentTarget, event.target]) {
    const rect = (node as { getBoundingClientRect?: () => DOMRect } | null)?.getBoundingClientRect?.();
    if (rect && rect.width > 0) return { x: rect.left, y: rect.bottom + 4 };
  }
  return { x: event.nativeEvent?.pageX ?? 16, y: (event.nativeEvent?.pageY ?? 52) + 4 };
}

export function ActionMenuHost() {
  const request = useStore(menuStore);
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  if (!request) return null;
  const width = request.width ?? 220;
  const left = Math.max(8, Math.min(request.x, windowWidth - width - 8));
  const top = Math.max(8, Math.min(request.y, windowHeight - 120));
  return (
    <RNModal visible transparent animationType="none" onRequestClose={closeActionMenu}>
      <Pressable accessibilityRole="none" onPress={closeActionMenu} className="absolute inset-0" />
      <View
        accessibilityRole="menu"
        className="absolute rounded-lg border border-line bg-surface-elevated py-1 shadow-lg"
        style={{ left, top, width, maxHeight: windowHeight - top - 8 }}
      >
        {request.title ? (
          <Text className="px-3 pb-1 pt-1.5 text-[11px] font-medium text-content-tertiary" numberOfLines={1}>{request.title}</Text>
        ) : null}
        <ScrollView>
          {request.items.map((item, index) => (
            <View key={`${item.label}-${index}`}>
              {index > 0 && item.section && item.section !== request.items[index - 1].section ? <View className="my-1 border-t border-line" /> : null}
              <Pressable
                accessibilityRole="menuitem"
                accessibilityState={{ disabled: item.disabled, selected: item.selected }}
                disabled={item.disabled}
                onPress={() => { closeActionMenu(); item.onPress(); }}
                className={`mx-1 flex-row items-center gap-2 rounded-md px-2 py-1.5 ${item.disabled ? 'opacity-40' : 'hover:bg-surface-hover'}`}
              >
                {item.prefix ?? (item.icon ? <Icon name={item.icon} size={14} className={item.danger ? 'text-red-500' : 'text-content-tertiary'} /> : null)}
                <View className="min-w-0 flex-1">
                  <Text className={`text-xs font-medium ${item.danger ? 'text-red-500' : 'text-content-secondary'}`} numberOfLines={1}>{item.label}</Text>
                  {item.subtitle ? <Text className="text-[11px] text-content-tertiary" numberOfLines={1}>{item.subtitle}</Text> : null}
                </View>
                {item.hint ? <Text className="text-[11px] text-content-tertiary">{item.hint}</Text> : null}
                {item.selected ? <Icon name="check" size={12} className="text-indigo-500" /> : null}
              </Pressable>
            </View>
          ))}
        </ScrollView>
      </View>
    </RNModal>
  );
}
