import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { ipcMain, shell } from 'electron'
import { DESKTOP_IPC, type DesktopLocalPathInfo, type DesktopLocalPathOpenResult } from '@tds/types/desktop'
import { fromApp } from './index'
import { localPathCandidates, revealsInstead } from '../utils/localPath'

// Every call resolves the page's text afresh: what to do with a path is decided here, never taken
// from an earlier answer the page holds.
async function resolve(text: unknown) {
  if (typeof text !== 'string') return null
  for (const path of localPathCandidates(text, homedir())) {
    const st = await stat(path).catch(() => null)
    if (st) return { path, st, reveal: revealsInstead(path, st, process.platform) }
  }
  return null
}

export function installLocalPathIpc(): void {
  ipcMain.handle(DESKTOP_IPC.localPathStat, async (e, text: unknown): Promise<DesktopLocalPathInfo | null> => {
    if (!fromApp(e)) return null
    const hit = await resolve(text)
    if (!hit) return null
    return { path: hit.path, kind: hit.st.isDirectory() ? 'dir' : 'file', action: hit.reveal ? 'reveal' : 'open' }
  })
  ipcMain.handle(DESKTOP_IPC.localPathOpen, async (e, text: unknown): Promise<DesktopLocalPathOpenResult> => {
    if (!fromApp(e)) return 'failed'
    const hit = await resolve(text)
    if (!hit) return 'missing'
    if (hit.reveal) {
      shell.showItemInFolder(hit.path)
      return 'revealed'
    }
    return (await shell.openPath(hit.path)) === '' ? 'opened' : 'failed'
  })
  ipcMain.handle(DESKTOP_IPC.localPathReveal, async (e, text: unknown) => {
    if (!fromApp(e)) return false
    const hit = await resolve(text)
    if (!hit) return false
    shell.showItemInFolder(hit.path)
    return true
  })
}
