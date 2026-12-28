// Watches one tab's web contents for a page that failed on its certificate, and puts the sheet over the tab. The
// sheet belongs to that failure only: a new navigation of the tab, or other web contents taking the tab's place,
// takes it, or its place in the queue, away.
import type { WebContents } from 'electron'
import type { requestSlot } from '../overlays/tab-slots.js'
import type { ShellWindow } from '../shell/window-registry.js'
import { CERT_ERROR_OVERLAY } from './auth-names.js'
import { isCertError } from './cert-error-text.js'

export interface CertErrorDeps {
  readonly findTab: (contents: WebContents) => { window: ShellWindow, tabId: string } | null
  readonly ask: typeof requestSlot
  /** Another sheet explains this failure (HTTPS-only upgraded the address and the upgrade failed), so this one stays out. */
  readonly claimed?: (contentsId: number, url: string, code: number) => boolean
  /** Whether a load of `host` that began at `since` may have failed on a verdict the network service kept from before the name table moved, which the sheet then says. */
  readonly kept?: (host: string, since: number) => boolean
}

/** Each watched web contents, with what takes its sheet away. */
const watched = new WeakMap<WebContents, () => void>()

/** A host to name: the failing address's host, read here, or nothing when the address is not one. */
export function hostOfFailure (url: string): string | undefined {
  try {
    const { protocol, host } = new URL(url)
    return protocol === 'https:' && host !== '' ? host : undefined
  } catch {
    return undefined
  }
}

/** The host without its port, as the certificate check names it. */
const hostnameOf = (host: string): string => host.replace(/:\d+$/, '')

/** Other web contents took the tab's place (a first visit let in as an app, a sleeping tab): this one's sheet is about a page the tab no longer shows. */
export function forgetCertErrors (contents: WebContents): void {
  watched.get(contents)?.()
}

export function watchCertErrors (contents: WebContents, deps: CertErrorDeps): void {
  if (watched.has(contents)) return
  let pending: { cancel: () => void } | undefined
  const withdraw = (): void => {
    pending?.cancel()
    pending = undefined
  }
  watched.set(contents, withdraw)
  let navigationStart = 0
  contents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) { withdraw(); navigationStart = Date.now() }
  })
  contents.on('did-fail-load', (_event, code, _description, url, isMainFrame) => {
    const host = isMainFrame && isCertError(code) ? hostOfFailure(url) : undefined
    const found = host === undefined ? null : deps.findTab(contents)
    if (host === undefined || found === null || deps.claimed?.(contents.id, url, code) === true) return
    withdraw()
    const kept = deps.kept?.(hostnameOf(host), navigationStart) === true
    pending = deps.ask({
      window: found.window,
      tabId: found.tabId,
      slot: 'center',
      overlay: CERT_ERROR_OVERLAY,
      payload: kept ? { host, code, kept } : { host, code },
      closed: () => { pending = undefined }
    })
  })
}
