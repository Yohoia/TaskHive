// Local-only implementations of the recovered preload IPC contract.
import { join } from 'node:path'
import { mkdirSync, appendFileSync } from 'node:fs'
import { app, BrowserWindow, dialog, ipcMain, Notification, shell } from 'electron'
import { DESKTOP_IPC } from '@tds/types/desktop'
import type { DesktopMachineState, DesktopNotification, DesktopUpdateSnapshot } from '@tds/types/desktop'
import { fromApp } from '../ipc'
import { getMainWindow, navigateTo } from '../windows/window'
import { inspectFolder, isGitMissing } from './localImport'
import { getAppOrigin } from '../../shared/appUrl'

const activeNotifications = new Set<Notification>()
export function installLocalServices(): void {
  const logPath = join(app.getPath('userData'), 'logs', 'desktop.log')
  mkdirSync(join(logPath, '..'), { recursive: true })
  appendFileSync(logPath, `${new Date().toISOString()} TaskHive local desktop started\n`)
  const requestMachine = async (path: string, body?: unknown) => {
    const response = await fetch(`${getAppOrigin()}/api/machine/${path}`, { method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(10000) })
    const value = await response.json()
    if (!response.ok) throw new Error(value.error ?? 'machine_request_failed')
    return value
  }
  const machineState = async (): Promise<DesktopMachineState> => ({ ...await requestMachine('state'), logPath })
  let lastState = ''
  let polling = false
  const refreshMachine = async () => {
    if (polling) return
    polling = true
    try {
      const value = await machineState(); const serialized = JSON.stringify(value)
      if (serialized !== lastState) { lastState = serialized; for (const win of BrowserWindow.getAllWindows()) win.webContents.send(DESKTOP_IPC.machineState, value) }
    } catch { /* server shutdown is handled by the desktop lifecycle */ }
    finally { polling = false }
  }
  const timer = setInterval(() => { void refreshMachine() }, 1000)
  timer.unref()
  app.once('before-quit', () => clearInterval(timer))
  const requireApp = (event: Parameters<typeof fromApp>[0]) => { if (!fromApp(event)) throw new Error('rejected') }
  ipcMain.handle(DESKTOP_IPC.updateGetState, (event): DesktopUpdateSnapshot => { requireApp(event); return { state: 'idle' } })
  ipcMain.on(DESKTOP_IPC.updateCheck, (event) => {
    if (fromApp(event)) event.sender.send(DESKTOP_IPC.updateState, { state: 'idle', manual: true })
  })
  ipcMain.on(DESKTOP_IPC.updateRestart, (event) => { if (fromApp(event)) event.sender.reload() })
  ipcMain.handle(DESKTOP_IPC.machineGetState, (event) => { requireApp(event); return machineState() })
  ipcMain.handle(DESKTOP_IPC.machineIdentity, (event) => { requireApp(event); return requestMachine('identity') })
  for (const [channel, action] of [[DESKTOP_IPC.machineEnroll, 'activate'], [DESKTOP_IPC.machineStart, 'start'], [DESKTOP_IPC.machineTakeOver, 'start'], [DESKTOP_IPC.machineForget, 'forget']] as const) {
    ipcMain.handle(channel, async (event, registration: unknown) => {
      requireApp(event)
      if (action === 'activate' && (!registration || typeof registration !== 'object')) throw new Error('invalid_machine_registration')
      await requestMachine(action, action === 'activate' ? registration : {})
      appendFileSync(logPath, `${new Date().toISOString()} Local machine ${action}\n`)
      await refreshMachine()
    })
  }
  ipcMain.on(DESKTOP_IPC.machineOpenLogs, (event) => { if (fromApp(event)) void shell.openPath(logPath) })
  ipcMain.handle(DESKTOP_IPC.machineOpenWorkspace, (event) => { requireApp(event); return false })
  ipcMain.handle(DESKTOP_IPC.localImportPick, async (event) => {
    requireApp(event)
    const win = BrowserWindow.fromWebContents(event.sender)
    const options = { properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[] }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    const dir = result.canceled ? undefined : result.filePaths[0]
    if (!dir) return null
    try { return await inspectFolder(dir, process.env) }
    catch (error) { throw new Error(isGitMissing(error) ? 'git_missing' : 'inspect_failed') }
  })
  ipcMain.handle(DESKTOP_IPC.localImportPush, (event) => {
    requireApp(event)
    return { ok: false, error: 'push_failed', detail: '本地 Git 导入尚未接入；不会向原版托管服务推送代码。' }
  })
  ipcMain.on(DESKTOP_IPC.notify, (event, candidate: unknown) => {
    if (!fromApp(event) || !Notification.isSupported()) return
    const n = candidate as Partial<DesktopNotification> | null
    if (!n || typeof n.title !== 'string' || typeof n.body !== 'string' || typeof n.href !== 'string') return
    const win = getMainWindow()
    if (win?.isFocused() && win.isVisible()) return
    const note = new Notification({ title: n.title.slice(0, 256), body: n.body.slice(0, 4096) })
    activeNotifications.add(note)
    note.once('click', () => { activeNotifications.delete(note); navigateTo(n.href!) })
    note.once('close', () => activeNotifications.delete(note))
    note.once('failed', () => activeNotifications.delete(note))
    note.show()
  })
  ipcMain.on(DESKTOP_IPC.badge, (event, count: unknown) => {
    if (fromApp(event) && typeof count === 'number' && Number.isFinite(count)) app.setBadgeCount(Math.max(0, Math.floor(count)))
  })
}
