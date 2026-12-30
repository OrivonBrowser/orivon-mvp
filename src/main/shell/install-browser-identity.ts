// Registered in `./shell-installers.ts`: what Chromium tells a site and Electron leaves out, in the sessions websites run
// in (`./user-agent.ts` holds the rules). Electron sends the client hints on every request but a page's and a frame's
// own, so those two kinds get them here; only they reach the handler's filter. Tied to Electron.
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import { forEachWebsiteSession } from '../sessions/website-sessions.js'
import type { ShellInstaller } from './shell-installers.js'
import { clientHintHeaders, withClientHints } from './user-agent.js'

/** Among the request-header handlers, where order does not matter: none of the others writes these names. */
const HINTS_ORDER = 30
const DOCUMENTS = { urls: ['http://*/*', 'https://*/*'], types: ['mainFrame' as const, 'subFrame' as const] }
const WEB_ADDRESS = (url: string): boolean => /^https?:\/\//.test(url)

export const installBrowserIdentity: ShellInstaller = {
  name: 'browser-identity',
  install: () => {
    const hints = clientHintHeaders(process.versions.chrome, process.platform)
    forEachWebsiteSession((target) => {
      webRequestOwnerFor(target).onBeforeSendHeaders(HINTS_ORDER, DOCUMENTS, WEB_ADDRESS, (details, current) => {
        // Another handler's filter can widen the listener to every type: the type is read again here.
        if (details.resourceType !== 'mainFrame' && details.resourceType !== 'subFrame') return current
        const requestHeaders = withClientHints(current.requestHeaders, details.url, hints)
        return requestHeaders === current.requestHeaders ? current : { ...current, requestHeaders }
      })
    })
  }
}
