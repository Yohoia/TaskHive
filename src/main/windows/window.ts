// Local adaptation of recovered desktop/src/main/window.ts. The titlebar geometry, bounds,
// fullscreen handoff, theme persistence and two-press quit behavior retain the original UX.
import { join } from 'node:path'
import { app, BrowserWindow, ipcMain, shell, screen } from 'electron'
import { DESKTOP_IPC } from '@tds/types/desktop'
import { getAppOrigin, getAppUrl, appHref, isAppPath } from '../../shared/appUrl'
import { fromApp } from '../ipc'
import { readWindowState, surfaceColor, writeWindowState } from '../utils/windowState'
import { isShellLocale, rememberLocale } from '../utils/locale'
import { isQuitShortcut, pressQuit, QUIT_HINT_MS, quitHintText } from '../utils/quitGuard'
import type { ShellLocale } from '../utils/locale'

let win: BrowserWindow | null = null
let quitting = false
let quitArmedAt: number | null = null
let locale: ShellLocale = 'zh'
const TITLEBAR_INSET = process.platform === 'darwin' ? 44 : 0
const TITLEBAR_LEFT = process.platform === 'darwin' ? 78 : 0
export function getMainWindow(): BrowserWindow | null { return win }
export function markQuitting(): void { quitting = true }
export function showMainWindow(): void { if (!win) createMainWindow(); win?.show(); win?.focus() }
export function navigateTo(href: string): void {
  let target: URL
  try { target = new URL(href, `${getAppUrl()}/`) } catch { return }
  if (target.origin !== getAppOrigin() || !isAppPath(target.pathname)) return
  showMainWindow()
  if (win?.webContents.isLoading()) void win.loadURL(target.href)
  else win?.webContents.send(DESKTOP_IPC.navigate, target.href)
}
export function quitShortcut(repeat = false): void {
  const result = pressQuit(quitArmedAt, Date.now(), repeat)
  quitArmedAt = result.armedAt
  if (result.quit) app.quit()
  else win?.webContents.send(DESKTOP_IPC.quitHint, quitHintText(locale).replace(/Todos/g, 'TaskHive'), QUIT_HINT_MS)
}
export function createMainWindow(): BrowserWindow {
  if (win) return win
  const state = readWindowState()
  const bounds = state.bounds && screen.getAllDisplays().some(({ workArea }) =>
    state.bounds!.x < workArea.x + workArea.width && state.bounds!.x + state.bounds!.width > workArea.x &&
    state.bounds!.y < workArea.y + workArea.height && state.bounds!.y + state.bounds!.height > workArea.y)
    ? state.bounds : {}
  win = new BrowserWindow({
    width: 1280, height: 850, ...bounds, minWidth: 768, minHeight: 600,
    title: 'TaskHive', show: false, backgroundColor: surfaceColor(state.theme),
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 14, y: 16 } } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'), partition: 'persist:taskhive-local',
      contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true,
      additionalArguments: [
        `--tds-desktop-version=${app.getVersion()}`,
        `--tds-titlebar-inset=${TITLEBAR_INSET}`, `--tds-titlebar-left=${TITLEBAR_LEFT}`,
      ],
    },
  })
  const current = win
  const wc = current.webContents
  current.once('ready-to-show', () => current.show())
  wc.once('did-finish-load', () => current.show())
  current.on('close', (event) => {
    writeWindowState({ bounds: current.getNormalBounds() })
    if (!quitting && process.platform === 'darwin') { event.preventDefault(); current.hide() }
  })
  current.on('closed', () => { win = null })
  let saveBounds: ReturnType<typeof setTimeout> | undefined
  const rememberBounds = () => {
    if (saveBounds) clearTimeout(saveBounds)
    saveBounds = setTimeout(() => { if (!current.isDestroyed()) writeWindowState({ bounds: current.getNormalBounds() }) }, 300)
  }
  current.on('resize', rememberBounds)
  current.on('move', rememberBounds)
  current.on('enter-full-screen', () => wc.send(DESKTOP_IPC.fullScreen, true))
  current.on('leave-full-screen', () => wc.send(DESKTOP_IPC.fullScreen, false))
  wc.on('before-input-event', (event, input) => {
    if (isQuitShortcut(input)) { event.preventDefault(); quitShortcut(input.isAutoRepeat) }
  })
  const openExternal = (raw: string) => {
    try { const url = new URL(raw); if (url.protocol === 'https:' || url.protocol === 'http:') void shell.openExternal(url.href) } catch {}
  }
  wc.setWindowOpenHandler(({ url }) => {
    try { if (new URL(url).origin === getAppOrigin()) navigateTo(url); else openExternal(url) } catch {}
    return { action: 'deny' }
  })
  wc.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== getAppOrigin()) { event.preventDefault(); openExternal(url) }
  })
  wc.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
  wc.session.setPermissionCheckHandler(() => false)
  void current.loadURL(getAppUrl())
  return current
}
export function installWindowIpc(): void {
  ipcMain.on(DESKTOP_IPC.openExternal, (event, raw: unknown) => {
    if (!fromApp(event) || typeof raw !== 'string') return
    try { const url = new URL(raw); if (['https:', 'http:'].includes(url.protocol)) void shell.openExternal(url.href) } catch {}
  })
  ipcMain.on(DESKTOP_IPC.theme, (event, theme: unknown) => {
    if (!fromApp(event) || (theme !== 'dark' && theme !== 'light')) return
    writeWindowState({ theme }); win?.setBackgroundColor(surfaceColor(theme))
  })
  ipcMain.on(DESKTOP_IPC.locale, (event, next: unknown) => {
    if (!fromApp(event) || !isShellLocale(next)) return
    locale = next; void rememberLocale(event.sender.session, getAppOrigin(), next)
  })
  ipcMain.on(DESKTOP_IPC.online, (event) => { if (fromApp(event)) void event.sender.session.closeAllConnections() })
}
