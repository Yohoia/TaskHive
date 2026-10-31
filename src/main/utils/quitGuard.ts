import type { Input } from 'electron'
import type { ShellLocale } from './locale'

// ⌘Q / Ctrl+Q sits next to ⌘W and ⌘A, and quitting stops this computer's tasks: as Telegram Desktop
// does, one press only shows a hint, and the app quits on a second press while the hint is up. The
// menu item clicked with the mouse still quits at once. Windows has no quit shortcut (Alt+F4 closes
// the window, which asks already).
export const QUIT_ACCELERATOR = process.platform === 'win32' ? undefined : 'CmdOrCtrl+Q'
export const QUIT_HINT_MS = 2_000

export function isQuitShortcut(input: Input, platform = process.platform): boolean {
  if (platform === 'win32' || input.type !== 'keyDown' || input.key.toLowerCase() !== 'q') return false
  if (input.alt || input.shift) return false
  return platform === 'darwin' ? input.meta && !input.control : input.control && !input.meta
}

// Whether this press quits: a fresh press while the previous one's hint is still up. A held key's
// repeats neither quit nor rearm.
export function pressQuit(armedAt: number | null, now: number, repeat: boolean): { quit: boolean; armedAt: number | null } {
  const armed = armedAt !== null && now - armedAt < QUIT_HINT_MS
  if (repeat) return { quit: false, armedAt }
  return armed ? { quit: true, armedAt: null } : { quit: false, armedAt: now }
}

export function quitHintText(locale: ShellLocale, platform = process.platform): string {
  const key = platform === 'darwin' ? '⌘Q' : 'Ctrl+Q'
  switch (locale) {
    case 'zh': return `再按一次 ${key} 退出 Todos`
    case 'zh-TW': return `再按一次 ${key} 結束 Todos`
    case 'ja': return `もう一度 ${key} を押すと Todos を終了します`
    default: return `Press ${key} again to quit Todos`
  }
}
