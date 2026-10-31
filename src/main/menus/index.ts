// Reuses the recovered desktop menu's structure and native Electron roles, without cloud entries.
import { app, Menu, shell } from 'electron'
import { appHref } from '../../shared/appUrl'
import { getMainWindow, navigateTo, quitShortcut } from '../windows/window'
import { QUIT_ACCELERATOR } from '../utils/quitGuard'
export function installMenu(): void {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'TaskHive', submenu: [
      { role: 'about' }, { type: 'separator' },
      { label: '设置…', accelerator: 'CmdOrCtrl+,', click: () => navigateTo(appHref('/settings')) },
      ...(process.platform === 'darwin' ? [
        { role: 'services' as const }, { type: 'separator' as const },
        { role: 'hide' as const }, { role: 'hideOthers' as const }, { role: 'unhide' as const },
      ] : []),
      { type: 'separator' },
      { label: '退出 TaskHive', accelerator: QUIT_ACCELERATOR, click: (_item, _win, event) => event.triggeredByAccelerator ? quitShortcut() : app.quit() },
    ] },
    { role: 'editMenu' },
    { label: '显示', submenu: [
      { role: 'reload' },
      ...(!app.isPackaged ? [{ role: 'toggleDevTools' as const }] : []),
      { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
      { type: 'separator' }, { role: 'togglefullscreen' },
    ] },
    { role: 'windowMenu' },
    { role: 'help', submenu: [
      { label: '打开本地数据目录', click: () => void shell.openPath(app.getPath('userData')) },
      { label: '返回工作区', click: () => { getMainWindow()?.show(); navigateTo(appHref('/')) } },
    ] },
  ]))
}
