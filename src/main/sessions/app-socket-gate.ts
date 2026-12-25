// An installed app's WebSockets are held to its grant by the session as well as by its CSP, since a document of the
// app's origin can exist with no CSP of ours (one its service worker made). Installed on each session an app is served
// from, through the web-request owner. The decision is ../../broker/policy/app-socket.ts.
//
// Only a request a page of a served app's own origin makes is judged: a third party's document, an extension's, and a
// worker's request with no frame are left to their own policies.

import type { Session } from 'electron'
import type { Broker } from '../../broker/broker-contracts.js'
import { appSocketAllowed } from '../../broker/policy/app-socket.js'
import { requestingDocumentOf } from '../../broker/policy/own-listener-media.js'
import { forEachAppSession, isOriginServedFromCacheSync } from '../../loader/electron/serve.js'
import type { Subsystem } from '../registry.js'
import { frameOf } from './own-listener-media-gate.js'
import { webRequestOwnerFor } from './web-request-owner.js'

const SOCKETS = { urls: ['<all_urls>'] }
const isSocket = (url: string): boolean => url.startsWith('ws:') || url.startsWith('wss:')

/** Registers the gate on `target`. */
export function installAppSocketGate (target: Session, broker: () => Broker | undefined): void {
  webRequestOwnerFor(target).onBeforeRequest(0, SOCKETS, isSocket, async (details, current) => {
    const frame = frameOf(details)
    // An extension's frame inside an app page answers to the extension's own permissions.
    if (frame?.url.startsWith('chrome-extension:') === true) return current
    const document = requestingDocumentOf(frame)
    if (document.kind !== 'web' || !isOriginServedFromCacheSync(document.origin)) return current
    let patterns: readonly string[] = []
    try {
      const grants = await broker()?.app.grants(document.origin)
      patterns = grants?.find((grant) => grant.capability === 'tcp.connect')?.patterns ?? []
    } catch {
      // No answer reads as nothing granted.
    }
    return appSocketAllowed(details.url, document.origin, patterns) ? current : { ...current, cancel: true }
  })
}

export const appSocketGateSubsystem: Subsystem = {
  name: 'app-socket-gate',
  // It is what holds a grant where a document has no policy.
  critical: true,
  afterReady: (ctx) => {
    forEachAppSession((appSession) => { installAppSocketGate(appSession, () => ctx.broker) })
  }
}
