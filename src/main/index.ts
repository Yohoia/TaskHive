import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, dialog, session } from 'electron'
import { configureAppUrl, getAppOrigin } from '../shared/appUrl'
import { createMainWindow, markQuitting, showMainWindow, installWindowIpc } from './windows/window'
import { installMenu } from './menus'
import { installLocalPathIpc } from './ipc/localPath'
import { installSkillImportIpc } from './ipc/skillImport'
import { installProviderDiscoveryIpc } from './ipc/providerDiscovery'
import { installLocalServices } from './services/localServices'
import { installDownloads } from './services/downloads'
import { initializeRuntimeEnvironment } from '../runtime/shellEnv'

app.setName('TaskHive')
app.setPath('userData', process.env.TASKHIVE_USER_DATA ?? join(app.getPath('appData'), 'TaskHive'))
let localServer: { url: string; close(): Promise<void> } | undefined
let shutdownStarted = false
let shutdownFinished = false

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { if (localServer) showMainWindow() })
  app.on('activate', () => { if (localServer) showMainWindow() })
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
  app.on('before-quit', (event) => {
    markQuitting()
    if (!localServer || shutdownFinished) return
    event.preventDefault()
    if (shutdownStarted) return
    shutdownStarted = true
    void localServer.close().catch(console.error).finally(() => { shutdownFinished = true; app.quit() })
  })
  void app.whenReady().then(async () => {
    await initializeRuntimeEnvironment()
    // Dynamic file URL preserves the server's ESM boundary inside the bundled CJS Electron main.
    const { startLocalServer } = await import(pathToFileURL(join(__dirname, '../server/index.js')).href)
    const startedServer: { url: string; close(): Promise<void> } = await startLocalServer({
      port: Number(process.env.TASKHIVE_PORT ?? 4317),
      dataDir: process.env.TASKHIVE_DATA_DIR ?? join(app.getPath('userData'), 'data'),
      rendererDir: join(__dirname, '../renderer'),
    })
    localServer = startedServer
    configureAppUrl(startedServer.url)
    // TaskHive-only: a staged backup restore (server backup.ts) asks for a relaunch; the swap runs in
    // the next process before its store opens. before-quit closes this server first.
    globalThis.__taskhiveRelaunch = () => { app.relaunch(); app.quit() }
    const ses = session.fromPartition('persist:taskhive-local')
    // Automatic renderer traffic stays local. User-requested provider probes use the main-process
    // discovery bridge and external links open in the user's browser.
    ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
      callback({ cancel: new URL(details.url).origin !== getAppOrigin() })
    })
    installWindowIpc()
    installLocalServices()
    installLocalPathIpc()
    installSkillImportIpc()
    installProviderDiscoveryIpc()
    installDownloads(ses)
    installMenu()
    createMainWindow()
  }).catch((error) => {
    console.error(error)
    // The local server binds a fixed port; the usual cause is another TaskHive (the packaged app
    // or `npm start`) already running, which a bare EADDRINUSE would not tell the user.
    const port = Number(process.env.TASKHIVE_PORT ?? 4317)
    const message = (error as { code?: string })?.code === 'EADDRINUSE'
      ? `本地端口 ${port} 已被占用。通常是另一个 TaskHive（安装的应用或用 npm start 启动的开发版）正在运行，请先退出它再打开。`
      : error instanceof Error ? error.message : String(error)
    dialog.showErrorBox('TaskHive 无法启动', message)
    app.quit()
  })
}
