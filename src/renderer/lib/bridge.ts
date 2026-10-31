// window.__TDS_DESKTOP__ — the preload's whitelist bridge (packages/types/src/desktop.ts, bridge
// v3). Absent when the same build runs in a plain browser tab.
import type { DesktopBridge } from '../../../packages/types/src/desktop';

export function desktopBridge(): DesktopBridge | null {
  if (typeof window === 'undefined') return null;
  return ((window as unknown as Record<string, unknown>).__TDS_DESKTOP__ as DesktopBridge | undefined) ?? null;
}

export function inDesktopShell(): boolean {
  return desktopBridge() !== null;
}
