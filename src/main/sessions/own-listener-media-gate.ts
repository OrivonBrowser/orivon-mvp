// The Electron half of ADR-0069. The Content-Security-Policy of a page that holds a `tcp.listen`
// grant admits `http://localhost:*` and `http://127.0.0.1:*` for `<img>`, `<audio>` and `<video>`,
// because CSP cannot name a port the page has not been given yet. This gate is what narrows that to
// the ports the page's own listeners hold: a loopback image or media request from such a page to any
// other port is cancelled before it connects. A request the page makes itself may also go where its
// connect grants say, as its `connect-src` does. The decision is pure and lives in
// ../../broker/policy/own-listener-media.ts, which also says why T12 reads the same afterwards.
//
// Installed on every session a website runs in, where a granted origin's page runs, and on each session an app is
// served from (a cache-served origin's own partition). Both register through the web-request owner,
// never a raw `session.webRequest.onBeforeRequest`, which would replace a sibling's listener.

import { webContents } from 'electron'
import type { OnBeforeRequestListenerDetails, Session, WebFrameMain, WebRequestFilter } from 'electron'
import type { Broker } from '../../broker/broker-contracts.js'
import { isLoopbackUrl, ownListenerMediaVerdict, requestingDocumentOf } from '../../broker/policy/own-listener-media.js'
import type { ConnectGrants } from '../../broker/policy/own-listener-media.js'
import { forEachAppSession, holdsListenGrant } from '../../loader/electron/serve.js'
import { createCancelLog } from '../diagnostics/cancel-log.js'
import { forEachWebsiteSession } from './website-sessions.js'
import type { Pattern } from '../../contracts/index.js'
import type { Subsystem } from '../registry.js'
import { webRequestOwnerFor } from './web-request-owner.js'

/**
 * Only the two resource types the widened CSP admits, and only the loopback spellings a listener
 * answers on: an ordinary page's traffic never reaches this process. Another loopback address
 * (`127.0.0.2`) needs no entry, because the page's policy already refuses it.
 */
export const OWN_LISTENER_MEDIA_FILTER: WebRequestFilter = {
  urls: ['http://localhost/*', 'http://127.0.0.1/*', 'http://[::1]/*', 'https://localhost/*', 'https://127.0.0.1/*', 'https://[::1]/*'],
  types: ['image', 'media']
}

/**
 * The frame a request belongs to, or undefined: the `frame` getter throws once the frame is gone. A
 * request the browser itself makes for a page (its tab icon) has no frame but names the page's
 * contents, and belongs to that page's main frame.
 */
export function frameOf (details: OnBeforeRequestListenerDetails): WebFrameMain | null | undefined {
  try {
    if (details.frame !== null && details.frame !== undefined) return details.frame
    return details.webContentsId === undefined ? undefined : webContents.fromId(details.webContentsId)?.mainFrame
  } catch {
    return undefined
  }
}

/**
 * The requests a page's `connect-src` governs. They come here, though the filter names two other types, because the
 * session's one listener takes the union of every handler's.
 */
const CONNECT_TYPES: ReadonlySet<string> = new Set(['xhr', 'ping', 'webSocket'])

/** The origin's live connect grants. A read that fails throws, and the gate then cancels. */
async function connectGrantsOf (broker: Broker, origin: string): Promise<ConnectGrants> {
  const grants = await broker.app.grants(origin)
  const of = (capability: string): readonly Pattern[] => grants.find((grant) => grant.capability === capability)?.patterns ?? []
  return { tcp: of('tcp.connect'), https: of('https.connect') }
}

/** Registers the gate on `target`: cancels what `ownListenerMediaVerdict` cancels, of everything but the tab's own navigations. */
export function installOwnListenerMediaGate (target: Session, broker: () => Broker | undefined): void {
  const cancelled = createCancelLog('[own-listener-media-gate] a request could not be judged, so it was cancelled')
  webRequestOwnerFor(target).onBeforeRequest(0, OWN_LISTENER_MEDIA_FILTER, () => true, async (details, current) => {
    // Where the tab goes is not what the page loads, and the frame still holds the page being left. It comes here because the session's one listener takes the union of every handler's types.
    if (details.resourceType === 'mainFrame') return current
    try {
      const document = requestingDocumentOf(frameOf(details))
      const live = broker()
      let holdsGrant = false
      let holdsPort: (port: number) => boolean = () => false
      let connects: ConnectGrants | undefined
      if (document.kind === 'web' && live !== undefined) {
        holdsGrant = await holdsListenGrant(live, document.origin)
        holdsPort = (port) => live.embed.holdsListenerSync(document.origin, port)
        if (holdsGrant && CONNECT_TYPES.has(details.resourceType) && isLoopbackUrl(details.url)) connects = await connectGrantsOf(live, document.origin)
      }
      // Before the broker exists no page holds a grant, and no widened policy has been sent to one.
      const verdict = ownListenerMediaVerdict({ document, url: details.url, holdsListenGrant: holdsGrant, holdsPort, ...(connects === undefined ? {} : { connects }) })
      return verdict === 'cancel' ? { ...current, cancel: true } : current
    } catch (error) {
      // The composer takes a failing handler for "no opinion", which is a pass: a gate that cannot tell cancels.
      cancelled(error)
      return { ...current, cancel: true }
    }
  })
}

export const ownListenerMediaGateSubsystem: Subsystem = {
  name: 'own-listener-media-gate',
  // The gate is half of a CSP widening: the widening without it admits every loopback port.
  critical: true,
  afterReady: (ctx) => {
    const broker = (): Broker | undefined => ctx.broker
    forEachWebsiteSession((target) => { installOwnListenerMediaGate(target, broker) })
    forEachAppSession((appSession) => { installOwnListenerMediaGate(appSession, broker) })
  }
}
