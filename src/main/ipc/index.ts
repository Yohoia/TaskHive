// Adapted from recovered ipc.ts; only the main frame of the local app may invoke the bridge.
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron'
import { getAppOrigin, isAppPath } from '../../shared/appUrl'
export function fromApp(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  try {
    const frame = event.senderFrame
    const url = new URL(frame?.url ?? '')
    return frame === event.sender.mainFrame && url.origin === getAppOrigin() && isAppPath(url.pathname)
  } catch { return false }
}
