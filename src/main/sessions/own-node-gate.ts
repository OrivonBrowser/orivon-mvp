// Keeps every page away from the node the person named when it is on this computer or a home network (`own-node-place.ts` says why and how it is
// recognised). Registered through the web-request owner on every session, as the gate for the ports Orivon's own nodes hold is, and taken back out
// and registered again when the person names another node or forgets it.

import { app, session } from 'electron'
import type { Session } from 'electron'
import { forEachAppSession } from '../../loader/electron/serve.js'
import type { Subsystem } from '../registry.js'
import { onOwnNodePlaceChanged, ownNodePatterns, ownNodePlace, reachesOwnNode } from './own-node-place.js'
import { webRequestOwnerFor } from './web-request-owner.js'
import type { WebRequestHandlerHandle } from './web-request-owner.js'

const installed = new WeakSet<Session>()
const sessions = new Set<WeakRef<Session>>()
const handles = new WeakMap<Session, WebRequestHandlerHandle>()

function apply (target: Session): void {
  handles.get(target)?.remove()
  handles.delete(target)
  const place = ownNodePlace()
  if (place === undefined) return
  handles.set(target, webRequestOwnerFor(target).onBeforeRequest(0, { urls: [...ownNodePatterns(place)] }, () => true, async (details, current) =>
    reachesOwnNode(details.url, place) ? { ...current, cancel: true } : current))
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
