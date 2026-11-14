// What a session's requests of main's own do while the bridge's sign-in is being given to it: they wait. A request of main's own (`net.fetch`,
// `Session.fetch`) raises no `login` event, so one that reaches the bridge before the session is primed meets its 407 and fails; a page's request signs in
// through `login` and is let through. The gate is a handler on the session for as long as it is entered and none after, and a request that waits in the
// hold on a new session asks it when that hold lets go (`whenOpen`), since the hold's request was composed before the gate was put on the session.
// Tied to Electron through the sessions it is handed.

import type { Session } from 'electron'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import { BRIDGE_PRIMING_HOST } from './bridge/bridge-opener.js'
import { within } from './within.js'

/** Just behind the holds of a new session and of a network service restart, which wait first: a request they let go meets this next. */
const GATE_ORDER = Number.MIN_SAFE_INTEGER + 1
/** The requests that reach a proxy. */
const NETWORK_REQUESTS = { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }

/** The longest a request waits: above a change of the session's proxy and its priming together, so only a session that never gets there reaches it, and the request then goes on as it would have. */
export const PRIMING_GATE_MS = 15_000

/** Whether `url` is the priming request itself, which waits for nothing: it is what ends the wait. */
export function isPrimingRequest (url: string): boolean {
  try {
    return new URL(url).hostname === BRIDGE_PRIMING_HOST
  } catch {
    return false
  }
}

/** What of a request decides whether it waits: a page's (it has a web contents) signs in to the bridge itself, and the priming request is what ends the wait. */
export interface GatedRequest {
  readonly url: string
  readonly webContentsId?: number | undefined
}

export interface PrimingGateDeps<S extends object> {
  /** Puts a handler on `session` that calls `wait` for each request it carries, and lets the request go on when that resolves; the returned function takes it off. */
  readonly install: (session: S, wait: (request: GatedRequest) => Promise<void>) => () => void
  readonly boundMs?: number
}

export interface PrimingGate<S extends object> {
  /** The session is about to be primed: requests of main's own made in it wait until the returned function is called. Calls nest; the gate opens, and its handler comes off the session, when the last has left. */
  enter: (session: S) => () => void
  /** Resolves at once, or when the session has been primed (or the bound passes), for a request of main's own: for the code that already holds the request and so was not composed with the gate's handler. */
  whenOpen: (session: S, request: GatedRequest) => Promise<void>
}

interface State {
  inside: number
  open: Promise<void>
  release: () => void
  remove: () => void
}

export function createPrimingGate<S extends object> (deps: PrimingGateDeps<S>): PrimingGate<S> {
  const boundMs = deps.boundMs ?? PRIMING_GATE_MS
  const states = new WeakMap<S, State>()

  async function whenOpen (session: S, request: GatedRequest): Promise<void> {
    const state = states.get(session)
    if (state === undefined || state.inside === 0 || request.webContentsId !== undefined || isPrimingRequest(request.url)) return
    await within(state.open, boundMs, 'the session was not primed in time').catch(() => {})
  }

  return {
    whenOpen,
    enter: (session) => {
      let state = states.get(session)
      if (state === undefined) {
        state = { inside: 0, open: Promise.resolve(), release: () => {}, remove: () => {} }
        states.set(session, state)
      }
      const held = state
      if (held.inside === 0) {
        held.open = new Promise<void>((resolve) => { held.release = resolve })
        try {
          held.remove = deps.install(session, async (request) => { await whenOpen(session, request) })
        } catch (error) {
          // The session is still primed; its requests of main's own are not held while it is.
          console.error('[route] could not hold the requests of a session while the bridge\'s sign-in is given to it:', error)
          held.remove = () => {}
        }
      }
      held.inside += 1
      let left = false
      return () => {
        if (left) return
        left = true
        held.inside -= 1
        if (held.inside > 0) return
        try {
          held.remove()
        } catch (error) {
          console.error('[route] taking the priming gate off a session failed:', error)
        }
        held.release()
      }
    }
  }
}

/** The gate of this process's sessions, over the owner's handlers. */
export const primingGate: PrimingGate<Session> = createPrimingGate<Session>({
  install: (session, wait) => {
    const handle = webRequestOwnerFor(session).onBeforeRequest(GATE_ORDER, NETWORK_REQUESTS, (url) => !isPrimingRequest(url), async (details, current) => {
      await wait(details)
      return current
    })
    return () => { handle.remove() }
  }
})
