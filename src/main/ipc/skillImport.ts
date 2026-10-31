import { homedir } from 'node:os'
import { BrowserWindow, dialog, ipcMain, type OpenDialogOptions } from 'electron'
import { DESKTOP_IPC, type DesktopSkillRoot } from '@tds/types/desktop'
import { fromApp } from './index'
import { readSkillFiles, scanDefaultRoots, scanSkillRoot } from '../services/skillScan'

// Only a skill some scan in this run listed may be read: the page names the dir, the shell decides
// whether it was ever offered.
const offered = new Set<string>()

function offer(root: DesktopSkillRoot): DesktopSkillRoot {
  for (const s of root.skills) offered.add(s.dir)
  return root
}

export function installSkillImportIpc(): void {
  ipcMain.handle(DESKTOP_IPC.skillImportScanDefaults, async (e) => {
    if (!fromApp(e)) throw new Error('rejected')
    return (await scanDefaultRoots(homedir())).map(offer)
  })
  ipcMain.handle(DESKTOP_IPC.skillImportPick, async (e) => {
    if (!fromApp(e)) throw new Error('rejected')
    const options: OpenDialogOptions = { properties: ['openDirectory', 'showHiddenFiles'] }
    const win = BrowserWindow.fromWebContents(e.sender)
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    const dir = result.canceled ? undefined : result.filePaths[0]
    return dir ? offer(await scanSkillRoot(dir)) : null
  })
  ipcMain.handle(DESKTOP_IPC.skillImportRead, async (e, dir: unknown) => {
    if (!fromApp(e) || typeof dir !== 'string' || !offered.has(dir)) throw new Error('rejected')
    return readSkillFiles(dir)
  })
}
