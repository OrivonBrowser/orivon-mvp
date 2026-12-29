// What the About section reads of this build: the versions it runs on, the platform and whether it is a developer or a
// store install. Read when asked, so a page cannot put anything of its own in it.
import { app, session } from 'electron'
import { devModeEnabled } from '../dev/dev-mode.js'
import { isStoreInstall } from '../os/windows-store.js'
import type { InternalDomain } from './internal-ipc.js'

/** Facts about this build, for the About section. */
export function aboutDomain (): InternalDomain {
  return {
    pages: ['settings'],
    handle: () => ({
      version: app.getVersion(),
      electron: process.versions.electron,
      chromium: process.versions.chrome,
      node: process.versions.node,
      platform: process.platform,
      userAgent: session.defaultSession.getUserAgent(),
      developerMode: devModeEnabled(),
      updatesFromStore: isStoreInstall()
    })
  }
}
