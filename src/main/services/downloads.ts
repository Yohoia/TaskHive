import { join } from 'node:path'
import { app, type Session } from 'electron'

// Every download — a plan, repo file, attachment or image — asks where to save, starting in
// ~/Downloads; the Dock bounces when it is there.
export function installDownloads(ses: Session): void {
  ses.on('will-download', (_event, item) => {
    item.setSaveDialogOptions({ defaultPath: join(app.getPath('downloads'), item.getFilename() || 'download') })
    item.once('done', (_e, state) => {
      if (state === 'completed') app.dock?.downloadFinished(item.getSavePath())
    })
  })
}
