// What Chromium tells a site and Electron leaves out (`./user-agent.ts` holds the rules). Electron sends the client
// hints on every request but a page's and a frame's own, so the installer in `./shell-installers.ts` gives those two
// kinds theirs, in the sessions websites run in. It asks for one language only, so every session is told the whole list
// as it is made (../index.ts). Tied to Electron.
import type { App, Session } from 'electron'
import { reapplyToSessionsAfterNetworkServiceRestart } from '../sessions/network-service-runner.js'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import { forEachWebsiteSession } from '../sessions/website-sessions.js'
import type { ShellInstaller } from './shell-installers.js'
import { acceptLanguages, clientHintHeaders, withClientHints } from './user-agent.js'

/** Among the request-header handlers, where order does not matter: none of the others writes these names. */
const HINTS_ORDER = 30
const DOCUMENTS = { urls: ['http://*/*', 'https://*/*'], types: ['mainFrame' as const, 'subFrame' as const] }
const WEB_ADDRESS = (url: string): boolean => /^https?:\/\//.test(url)

/** Call before the app is ready: the locale is read as each session is made, by when it is known. */
export function tellSessionsTheLanguages (app: App): void {
  const tell = (target: Session): void => { target.setUserAgent(app.userAgentFallback, acceptLanguages(app.getLocale(), app.getPreferredSystemLanguages())) }
  app.on('session-created', tell)
  // A new network service starts with Electron's one language. A session with an identity of its own (the name lookups') keeps it.
  reapplyToSessionsAfterNetworkServiceRestart('accept language', (target) => { if (target.getUserAgent() === app.userAgentFallback) tell(target) })
}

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
