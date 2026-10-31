// AppDrawer — the shell around every route, after the original's AppDrawer (entry module 1219):
// on wide windows (≥ 768px, "docked") the sidebar sits beside the page, collapses to the 52px
// rail and expands again (⌘B, the header buttons; `tds.sidebar-open`), and its width is dragged
// between 200 and 400px from its edge (`tds.sidebar-width`; dragging below 100px collapses it).
// Narrow windows get an overlay drawer instead, opened from the page header and closed by the
// scrim or any navigation. The desktop shell's title-bar inset is honoured through the
// --tds-titlebar-inset padding in global.css.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';
import { usePathname } from 'expo-router';
import { getItem, setItem } from '../lib/storage';
import { useGlobalHotkey } from '../lib/hotkeys';
import { useT } from '../lib/i18n';
import { Icon } from './icons';

export const SIDEBAR_WIDTH = 240;
export const RAIL_WIDTH = 52;
const OPEN_KEY = 'tds.sidebar-open';
const WIDTH_KEY = 'tds.sidebar-width';
const COLLAPSE_BELOW = 100;
const clampWidth = (value: number) => Math.min(400, Math.max(200, Math.round(value)));

export interface DrawerApi {
  docked: boolean;
  expanded: boolean;
  open: () => void;
  close: () => void;
  collapse: () => void;
  expand: () => void;
  toggleExpand: () => void;
}

const DrawerContext = createContext<DrawerApi | null>(null);

export function useDrawer(): DrawerApi {
  const value = useContext(DrawerContext);
  if (!value) throw new Error('useDrawer must be used inside AppDrawer');
  return value;
}

// The page-header button that opens the overlay drawer on narrow windows (nothing when docked).
export function DrawerButton() {
  const { t } = useT();
  const { docked, open } = useDrawer();
  if (docked) return null;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={t('sidebar.expand_sidebar')} onPress={open} className="h-7 w-7 items-center justify-center rounded-md active:bg-surface-hover">
      <Icon name="menu" size={16} className="text-content-secondary" />
    </Pressable>
  );
}

function storedWidth(): number {
  const value = Number(getItem(WIDTH_KEY));
  return value > 0 ? clampWidth(value) : SIDEBAR_WIDTH;
}

export function AppDrawer({ sidebar, children }: { sidebar: ReactNode | null; children: ReactNode }) {
  const { width: windowWidth } = useWindowDimensions();
  const docked = windowWidth >= 768;
  const pathname = usePathname();
  const [expandedPref, setExpandedPref] = useState(() => getItem(OPEN_KEY) !== '0');
  const [width, setWidth] = useState(storedWidth);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const setExpanded = useCallback((next: boolean) => {
    setItem(OPEN_KEY, next ? '1' : '0');
    setExpandedPref(next);
  }, []);

  // Any navigation closes the overlay drawer.
  useEffect(() => {
    if (!docked) setDrawerOpen(false);
  }, [pathname, docked]);

  const expanded = !docked || expandedPref;
  const api = useMemo<DrawerApi>(() => ({
    docked,
    expanded,
    open: () => setDrawerOpen(true),
    close: () => setDrawerOpen(false),
    collapse: () => setExpanded(false),
    expand: () => setExpanded(true),
    toggleExpand: () => setExpanded(!expandedPref),
  }), [docked, expanded, expandedPref, setExpanded]);

  useGlobalHotkey(docked && sidebar ? () => setExpanded(!expandedPref) : null, 'sidebar');

  if (docked) {
    return (
      <DrawerContext.Provider value={api}>
        <View className="app-root flex h-full w-full flex-row bg-surface">
          {sidebar ? (
            <>
              <View className="sidebar h-full shrink-0 border-r border-line bg-surface" style={{ width: expanded ? width : RAIL_WIDTH }}>
                {sidebar}
              </View>
              <ResizeHandle
                startWidth={expanded ? width : RAIL_WIDTH}
                expanded={expanded}
                onResize={next => setWidth(next)}
                onExpandedChange={setExpanded}
                onEnd={next => setItem(WIDTH_KEY, String(next))}
              />
            </>
          ) : null}
          <View className="page-column min-w-0 flex-1">{children}</View>
        </View>
      </DrawerContext.Provider>
    );
  }

  return (
    <DrawerContext.Provider value={api}>
      <View className="app-root flex h-full w-full flex-col bg-surface">
        <View className="page-column min-w-0 flex-1">{children}</View>
        {sidebar ? (
          <>
            <Pressable
              accessibilityRole="none"
              onPress={() => setDrawerOpen(false)}
              pointerEvents={drawerOpen ? 'auto' : 'none'}
              className="fixed inset-0 z-30 bg-black/50 transition-opacity duration-200"
              style={{ opacity: drawerOpen ? 1 : 0 }}
            />
            <View
              className={`sidebar fixed bottom-0 left-0 top-0 z-40 flex-col bg-surface transition-transform duration-200 ${drawerOpen ? 'shadow-2xl' : ''}`}
              style={{ width: SIDEBAR_WIDTH, transform: [{ translateX: drawerOpen ? 0 : -SIDEBAR_WIDTH }] }}
            >
              {sidebar}
            </View>
          </>
        ) : null}
      </View>
    </DrawerContext.Provider>
  );
}

// The 9px drag strip on the sidebar's edge; the 1px rule lights up indigo while hovered/dragged.
function ResizeHandle({ startWidth, expanded, onResize, onExpandedChange, onEnd }: {
  startWidth: number; expanded: boolean; onResize: (width: number) => void;
  onExpandedChange: (expanded: boolean) => void; onEnd: (width: number) => void;
}) {
  const drag = useRef<{ pointerId: number; startX: number; startWidth: number; expanded: boolean; width: number } | null>(null);
  const [hover, setHover] = useState(false);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!dragging) return;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    return () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [dragging]);

  const finish = (event: PointerEvent) => {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
    setHover(false);
    onEnd(state.width);
  };

  return (
    <div
      style={{ width: 9, marginLeft: -5, marginRight: -4, zIndex: 1, flexShrink: 0, display: 'flex', justifyContent: 'center', cursor: 'col-resize', touchAction: 'none' }}
      onPointerLeave={() => setHover(false)}
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth, expanded, width: expanded ? startWidth : SIDEBAR_WIDTH };
        setDragging(true);
      }}
      onPointerMove={event => {
        const state = drag.current;
        if (!state) {
          if (!hover) setHover(true);
          return;
        }
        if (event.pointerId !== state.pointerId) return;
        if (event.buttons === 0) return finish(event);
        const next = state.startWidth + event.clientX - state.startX;
        const wide = next >= COLLAPSE_BELOW;
        if (wide) {
          state.width = clampWidth(next);
          onResize(state.width);
        }
        if (wide !== state.expanded) {
          state.expanded = wide;
          onExpandedChange(wide);
        }
      }}
      onPointerUp={finish}
      onPointerCancel={finish}
    >
      <div style={{ width: 1, background: hover || dragging ? 'rgb(99 102 241 / 0.5)' : 'transparent' }} />
    </div>
  );
}
