// The workspace's side panel, after the original's useSidePanel + SidePanelLayout + ResizeDivider
// (entry modules 1455/1223): the board is the side panel next to the Chief conversation. The
// layout measures its own container (never the window): ≥ 800px wide the panes sit side by side;
// a desktop-width window that is tall or narrow stacks them (board below); with no room for two
// panes the board pages horizontally with the conversation as its first page. The board's share
// is dragged on the divider (dragging past the far end folds the conversation, below half the
// minimum closes the board) and persists with the open and fold flags under the original's keys.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { useFocusEffect } from 'expo-router';
import Svg, { Path, Rect } from 'react-native-svg';
import { getItem, setItem } from '../lib/storage';
import { useGlobalHotkey } from '../lib/hotkeys';

const COMPACT_LAYOUT_WIDTH = 800;
const MAIN_MIN_WIDTH = 280;
const SIDE_MIN_WIDTH = 320;
const MAIN_MIN_HEIGHT = 220;
const SIDE_MIN_HEIGHT = 220;
const STACK_MIN_WIDTH = 400;
const STACK_MIN_HEIGHT = 640;

const roomToStack = (width: number, height: number) => !(width < STACK_MIN_WIDTH || height < STACK_MIN_HEIGHT) && (width < COMPACT_LAYOUT_WIDTH || height > width);

function storedRatio(key: string): number | null {
  const value = Number(getItem(key));
  return Number.isFinite(value) && value > 0 && value < 1 ? value : null;
}

export type PanelMode = 'beside' | 'stacked' | 'paged';

export interface SidePanel {
  measured: boolean;
  mode: PanelMode;
  open: boolean;
  split: boolean;
  mainFolded: boolean;
  ratio: number;
  bodySize: number;
  setOpen: (open: boolean) => void;
  setMainFolded: (folded: boolean) => void;
  commitSize: (px: number) => void;
  onLayout: (event: LayoutChangeEvent) => void;
}

export function useSidePanel({ openKey, ratioKey, foldKey }: { openKey: string; ratioKey: string; foldKey: string }): SidePanel {
  const { width: windowWidth } = useWindowDimensions();
  const desktopLayout = windowWidth >= 768;
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [openPref, setOpenPref] = useState(() => !['0', 'right'].includes(getItem(openKey) ?? ''));
  // Without room for two panes "open" only says which page shows; it is not persisted.
  const [pagedOpen, setPagedOpen] = useState(false);
  const [ratios, setRatios] = useState(() => ({ beside: storedRatio(ratioKey), stacked: storedRatio(`${ratioKey}.v`) }));
  const [folded, setFolded] = useState(() => getItem(foldKey) === '1');
  const [focused, setFocused] = useState(false);
  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => setFocused(false);
  }, []));

  const beside = size.width >= COMPACT_LAYOUT_WIDTH;
  const stacked = desktopLayout && roomToStack(size.width, size.height);
  const room = beside || stacked;
  const mode: PanelMode = stacked ? 'stacked' : room ? 'beside' : 'paged';
  const bodySize = stacked ? size.height : size.width;
  const open = room ? openPref : pagedOpen;
  const split = open && room;
  const mainFolded = split && folded;
  const ratio = (stacked ? ratios.stacked : ratios.beside) ?? 0.5;

  const setOpen = useCallback((next: boolean) => {
    if (!room) return setPagedOpen(next);
    setItem(openKey, next ? '1' : '0');
    setOpenPref(next);
  }, [room, openKey]);
  const setMainFolded = useCallback((next: boolean) => {
    setItem(foldKey, next ? '1' : '0');
    setFolded(next);
  }, [foldKey]);
  const commitSize = useCallback((px: number) => {
    if (bodySize <= 0) return;
    const next = px / bodySize;
    setRatios(prev => ({ ...prev, [stacked ? 'stacked' : 'beside']: next }));
    setItem(stacked ? `${ratioKey}.v` : ratioKey, String(next));
  }, [bodySize, stacked, ratioKey]);
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize(prev => (prev.width === width && prev.height === height ? prev : { width, height }));
  }, []);

  useGlobalHotkey(focused ? () => setOpen(!open) : null, 'artifactPanel');
  useGlobalHotkey(focused && split ? () => setMainFolded(!folded) : null, 'foldMain');
  useGlobalHotkey(focused && mainFolded ? () => setMainFolded(false) : null, 'back');

  return { measured: size.width > 0 || !desktopLayout, mode, open, split, mainFolded, ratio, bodySize, setOpen, setMainFolded, commitSize, onLayout };
}

// Chat (main) and board (side); `main` stays mounted while folded so its draft survives.
export function SidePanelLayout({ panel, main, side }: { panel: SidePanel; main: ReactNode; side: ReactNode }) {
  const vertical = panel.mode === 'stacked';
  const sideMin = vertical ? SIDE_MIN_HEIGHT : SIDE_MIN_WIDTH;
  const mainMin = vertical ? MAIN_MIN_HEIGHT : MAIN_MIN_WIDTH;
  const [dragSize, setDragSize] = useState<number | null>(null);
  const [dragFold, setDragFold] = useState<boolean | null>(null);
  const folded = dragFold ?? panel.mainFolded;
  const clampSize = (px: number) => Math.min(Math.max(px, sideMin), Math.max(sideMin, panel.bodySize - mainMin));
  const sizeStyle = dragSize !== null
    ? (folded ? '100%' : dragSize)
    : folded ? '100%' : `${panel.ratio * 100}%`;
  const sideStyle = panel.split
    ? vertical
      ? { height: sizeStyle, minHeight: dragSize === 0 ? 0 : sideMin, maxHeight: folded ? '100%' : `calc(100% - ${mainMin}px)` }
      : { width: sizeStyle, minWidth: dragSize === 0 ? 0 : sideMin, maxWidth: folded ? '100%' : `calc(100% - ${mainMin}px)` }
    : null;
  return (
    <View className={`flex-1 ${vertical ? 'flex-col' : 'flex-row'}`} onLayout={panel.onLayout}>
      <View style={[{ flex: 1 }, vertical ? { minHeight: 0 } : { minWidth: 0 }, folded ? { overflow: 'hidden', visibility: 'hidden', pointerEvents: 'none' } as object : null]}>
        {main}
      </View>
      {panel.split ? (
        <ResizeDivider
          vertical={vertical}
          folded={folded}
          start={() => clampSize(panel.ratio * panel.bodySize)}
          onMove={px => {
            const fold = px > panel.bodySize - mainMin / 2;
            const close = px < sideMin / 2;
            setDragFold(fold);
            setDragSize(close ? 0 : clampSize(px));
          }}
          onEnd={px => {
            const fold = px > panel.bodySize - mainMin / 2;
            const close = px < sideMin / 2;
            setDragSize(null);
            setDragFold(null);
            if (close) return panel.setOpen(false);
            if (fold !== panel.mainFolded) panel.setMainFolded(fold);
            if (!fold) panel.commitSize(clampSize(px));
          }}
        />
      ) : null}
      {panel.split ? (
        <View className="bg-surface" style={[sideStyle as object, { flexShrink: 1 }, dragSize === 0 ? { overflow: 'hidden' } : null]}>
          {side}
        </View>
      ) : null}
    </View>
  );
}

// 9px hit strip around a 1px rule (bg-line; indigo while hovered or dragged). The panel sits on
// the far side, so dragging toward the conversation grows it.
function ResizeDivider({ vertical, folded, start, onMove, onEnd }: {
  vertical: boolean; folded: boolean; start: () => number; onMove: (px: number) => void; onEnd: (px: number) => void;
}) {
  const drag = useRef<{ pointerId: number; at: number; size: number; current: number } | null>(null);
  const [hover, setHover] = useState(false);
  const [dragging, setDragging] = useState(false);
  const cursor = vertical ? 'row-resize' : 'col-resize';

  useEffect(() => {
    if (!dragging) return;
    document.body.style.cursor = cursor;
    document.body.style.userSelect = 'none';
    return () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [dragging, cursor]);

  const pointAt = (event: { clientX: number; clientY: number }) => (vertical ? event.clientY : event.clientX);
  const finish = (event: { pointerId: number }) => {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
    setHover(false);
    onEnd(state.current);
  };

  return (
    <div
      style={{
        zIndex: 1, flexShrink: 0, display: 'flex', touchAction: 'none', cursor,
        ...(vertical ? { height: 9, marginTop: -4, marginBottom: -4, flexDirection: 'row' } : { width: 9, marginLeft: -4, marginRight: -4, flexDirection: 'column' }),
        ...(folded ? (vertical ? { marginBottom: -5 } : { marginRight: -5 }) : null),
      }}
      onPointerLeave={() => setHover(false)}
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const size = start();
        drag.current = { pointerId: event.pointerId, at: pointAt(event), size, current: size };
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
        state.current = state.size - (pointAt(event) - state.at);
        onMove(state.current);
      }}
      onPointerUp={finish}
      onPointerCancel={finish}
    >
      <div
        style={{
          flex: 1,
          ...(vertical ? { height: 1, marginTop: 4 } : { width: 1, marginLeft: 4 }),
          background: hover || dragging ? 'rgb(99 102 241 / 0.5)' : folded ? 'transparent' : 'rgb(var(--border-default) / 1)',
        }}
      />
    </div>
  );
}

// The original's PanelIcon (module 1441): a framed panel on one side, filled while open.
export function PanelIcon({ open, side = 'right', size = 16 }: { open: boolean; side?: 'right' | 'bottom'; size?: number }) {
  const shape = side === 'right'
    ? { line: 'M15 3v18', fill: 'M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4z' }
    : { line: 'M3 15h18', fill: 'M3 15h18v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={open ? 'text-content' : 'text-content-tertiary'}>
      <Rect x="3" y="3" width="18" height="18" rx="2" />
      <Path d={shape.line} />
      {open ? <Path d={shape.fill} fill="currentColor" /> : null}
    </Svg>
  );
}
