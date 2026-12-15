// Keeps every page away from the node the person named when it is on this computer or a home network (`own-node-place.ts` says why and how it is
// recognised). Registered through the web-request owner on every session, as the gate for the ports Orivon's own nodes hold is, and taken back out
// and registered again when the person names another node or forgets it. Match patterns cannot say 127.0.0.0/8, so it takes every URL, lets the
// owner's predicate drop all but the node's port, and decides the host from this computer's interfaces, read afresh at each decision.

import { networkInterfaces } from 'node:os'
import { app, session } from 'electron'
import type { Session } from 'electron'
import { forEachAppSession } from '../../loader/electron/serve.js'
import { createCancelLog } from '../diagnostics/cancel-log.js'
import type { Subsystem } from '../registry.js'
import { interfaceAddresses, onOwnNodePlaceChanged, ownNodePlace, reachesOwnNode, requestsNodePort } from './own-node-place.js'
import { webRequestOwnerFor } from './web-request-owner.js'
import type { WebRequestHandlerHandle } from './web-request-owner.js'

const installed = new WeakSet<Session>()
const sessions = new Set<WeakRef<Session>>()
const handles = new WeakMap<Session, WebRequestHandlerHandle>()
let unreadSaid = false

/** This computer's interface addresses now, or undefined when the system will not list them (said once: the gate then judges on the side of doubt). */
function addressesHere (): readonly string[] | undefined {
  try {
    return interfaceAddresses(networkInterfaces())
  } catch (error) {
    if (!unreadSaid) {
      unreadSaid = true
      console.error('[own-node-gate] this computer\'s addresses could not be listed; a node named by a network address is taken to be on this computer', error)
    }
    return undefined
  }
}

function apply (target: Session): void {
  handles.get(target)?.remove()
  handles.delete(target)
  const place = ownNodePlace()
  if (place === undefined) return
  const cancelled = createCancelLog('[own-node-gate] a request could not be judged, so it was cancelled')
  handles.set(target, webRequestOwnerFor(target).onBeforeRequest(0, { urls: ['<all_urls>'] }, (url) => requestsNodePort(url, place), async (details, current) => {
    try {
      return reachesOwnNode(details.url, place, addressesHere()) ? { ...current, cancel: true } : current
    } catch (error) {
      // The composer takes a failing handler for "no opinion", which is a pass: a gate that cannot tell cancels.
      cancelled(error)
      return { ...current, cancel: true }
    }
  }))
}

/** Covers `target` with the gate, once, and for as long as it lives. */
export function installOwnNodeGate (target: Session): void {
  if (installed.has(target)) return
  installed.add(target)
  sessions.add(new WeakRef(target))
  apply(target)
}

function applyToAll (): void {
  for (const ref of [...sessions]) {
    const target = ref.deref()
    if (target === undefined) sessions.delete(ref)
    else apply(target)
  }
}

export const ownNodeGateSubsystem: Subsystem = {
  name: 'own-node-gate',
  // Without it a page can time the node the person named.
  critical: true,
  beforeReady: () => {
    onOwnNodePlaceChanged(applyToAll)
    app.on('session-created', (created) => { installOwnNodeGate(created) })
  },
  afterReady: () => {
    installOwnNodeGate(session.defaultSession)
    forEachAppSession((appSession) => { installOwnNodeGate(appSession) })
  }
}
