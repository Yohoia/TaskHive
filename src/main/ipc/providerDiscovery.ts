// Recovered IPC wiring, with narrow imports because the recovered @tds/core barrel is absent.
import { ipcMain } from 'electron'
import { discoverModels } from '../../../packages/core/src/providerDiscovery'
import { verifyProviderEndpoint } from '../../../packages/core/src/providerVerify'
import { DESKTOP_IPC } from '@tds/types/desktop'
import { fromApp } from './index'
import { isDiscoverRequest, isVerifyRequest } from '../services/providerDiscovery'
export function installProviderDiscoveryIpc(): void {
  ipcMain.handle(DESKTOP_IPC.discoverModels, (e, r: unknown) => {
    if (!fromApp(e) || !isDiscoverRequest(r)) throw new Error('rejected')
    return discoverModels(r)
  })
  ipcMain.handle(DESKTOP_IPC.verifyProvider, (e, r: unknown) => {
    if (!fromApp(e) || !isVerifyRequest(r)) throw new Error('rejected')
    return verifyProviderEndpoint(r)
  })
}
