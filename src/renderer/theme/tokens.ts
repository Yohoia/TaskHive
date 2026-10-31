// Theme handling as the original's theme module (web-beautified entry module 781): two themes,
// light by default, persisted under `tds-theme`; applying one toggles both the `dark` and `light`
// classes on <html> (NativeWind darkMode:'class'), sets color-scheme, the page background and the
// theme-color meta, and tells the desktop shell (bridge setTheme) so the window chrome matches.
import { useSyncExternalStore } from 'react';
import { getItem, setItem } from '../lib/storage';
import { desktopBridge } from '../lib/bridge';

export type ThemeMode = 'light' | 'dark';
export const THEME_KEY = 'tds-theme';
export const DEFAULT_THEME: ThemeMode = 'light';

const listeners = new Set<() => void>();
let mode: ThemeMode = DEFAULT_THEME;

export function storedTheme(): ThemeMode {
  const value = getItem(THEME_KEY);
  return value === 'light' || value === 'dark' ? value : DEFAULT_THEME;
}

function applyTheme(next: ThemeMode): void {
  mode = next;
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.classList.toggle('dark', next === 'dark');
    root.classList.toggle('light', next === 'light');
    root.style.colorScheme = next;
    const surface = TOKENS[next].surface;
    root.style.backgroundColor = surface;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', surface);
  }
  for (const listener of listeners) listener();
}

// Called once at module load (app/_layout.tsx) so the classes are on <html> before the first
// React paint, like the original's inline boot script.
export function initTheme(): void {
  applyTheme(storedTheme());
}

export function setTheme(next: ThemeMode): void {
  applyTheme(next);
  desktopBridge()?.setTheme(next);
  setItem(THEME_KEY, next);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const currentTheme = () => mode;

export function useTheme(): { mode: ThemeMode; resolved: ThemeMode; setTheme: (mode: ThemeMode) => void } {
  const current = useSyncExternalStore(subscribe, currentTheme, currentTheme);
  return { mode: current, resolved: current, setTheme };
}

// The original theme module's token table (web-beautified entry module 703/779), for the few
// places a className cannot carry the value.
export interface ThemeTokens {
  surface: string;
  surfaceSecondary: string;
  surfaceTertiary: string;
  surfaceInset: string;
  surfaceElevated: string;
  surfaceHover: string;
  textPrimary: string;
  textSecondary: string;
  textTertiary: string;
  textDim: string;
  borderDefault: string;
  borderStrong: string;
  accent: string;
  danger: string;
  scrim: string;
}

const LIGHT: ThemeTokens = {
  surface: '#faf7f2', surfaceSecondary: '#f2ede6', surfaceTertiary: '#e8e2d9',
  surfaceInset: '#f2ede6', surfaceElevated: '#fdfaf6', surfaceHover: '#f2ede6',
  textPrimary: '#1c1917', textSecondary: '#57534e', textTertiary: '#78716c', textDim: '#a8a29e',
  borderDefault: '#e2dbd1', borderStrong: '#cec6bb',
  accent: '#6366f1', danger: '#ef4444', scrim: 'rgba(0,0,0,.6)',
};

const DARK: ThemeTokens = {
  surface: '#18181b', surfaceSecondary: '#1f1f23', surfaceTertiary: '#27272a',
  surfaceInset: '#09090b', surfaceElevated: '#1f1f23', surfaceHover: '#1f1f23',
  textPrimary: '#fafaf9', textSecondary: '#d4d4d8', textTertiary: '#71717a', textDim: '#52525b',
  borderDefault: '#27272a', borderStrong: '#3f3f46',
  accent: '#6366f1', danger: '#ef4444', scrim: 'rgba(0,0,0,.6)',
};

export const TOKENS: Record<'light' | 'dark', ThemeTokens> = { light: LIGHT, dark: DARK };

export function useTokens(): ThemeTokens {
  return TOKENS[useTheme().resolved];
}
