import * as path from 'node:path'
import { app, net } from 'electron'

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

// Include fallbacks for node environments that aren't Electron
const platformFetch: Fetch =
  // Prefer Node's fetch until net.fetch crash is fixed
  // https://github.com/electron/electron/pull/45050
  globalThis.fetch ||
  net?.fetch ||
  (() => {
    throw new Error(
      'electron-chrome-web-store: Missing fetch API. Please upgrade Electron or Node.',
    )
  })

// Orivon patch: the host supplies the fetch, so the update check, the CRX
// download and the icon read leave by the browser's own route.
let hostFetch: Fetch | undefined
export function setFetch(next: Fetch | undefined): void {
  hostFetch = next
}
export const fetch: Fetch = async (url, init) => await (hostFetch ?? platformFetch)(url, init)

export const getChromeVersion = () => process.versions.chrome || '131.0.6778.109'

export function compareVersions(version1: string, version2: string) {
  const v1 = version1.split('.').map(Number)
  const v2 = version2.split('.').map(Number)

  // Orivon patch: `?? 0` -- the root tsconfig's noUncheckedIndexedAccess
  // makes a plain index access `number | undefined`; a version string with
  // fewer parts is missing components, which is exactly what should compare
  // as lower, the same as `0`. A Chrome version has up to four parts.
  for (let i = 0; i < 4; i++) {
    if ((v1[i] ?? 0) > (v2[i] ?? 0)) return 1
    if ((v1[i] ?? 0) < (v2[i] ?? 0)) return -1
  }
  return 0
}

export const getDefaultExtensionsPath = () => path.join(app.getPath('userData'), 'Extensions')
