// Local adaptation of recovered desktop/src/shared/appUrl.ts.
export const APP_MOUNT = '/app'
let appUrl = 'http://127.0.0.1:4317/app'
export function configureAppUrl(url: string): void {
  const candidate = new URL(url)
  if (candidate.protocol !== 'http:' || candidate.hostname !== '127.0.0.1') throw new Error('Expected loopback HTTP server')
  appUrl = `${candidate.origin}${APP_MOUNT}`
}
export function getAppUrl(): string { return appUrl }
export function getAppOrigin(): string { return new URL(appUrl).origin }
export function appHref(path: string): string {
  return new URL(path.replace(/^\//, ''), `${appUrl}/`).toString()
}
export function isAppPath(pathname: string): boolean { return pathname === APP_MOUNT || pathname.startsWith(`${APP_MOUNT}/`) }
