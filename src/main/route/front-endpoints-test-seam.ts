// Test builds only: where the name front, the bridge and a tunnel profile's front listen, the secret each expects, what each front counted and what the verifier
// host answered each question the fronts put to it, so an end-to-end run can send a `CONNECT` to a front the way Chromium would and read what it
// did with it. Until a session is pointed at these fronts no page reaches them, and a spec has no other way to put a name to one. Gated on the
// compiled-in flag of the developer grant (../dev/dev-grant.ts), so an ordinary build carries none of it: scripts/guards/dev-grant-absent.mjs looks
// for the global below in the output. Reachable only from Node code already running in this process (Playwright's evaluate()), never from a renderer.

import type { NameOutcome } from '../../protocols/name-outcome.js'
import { NAME_ROUTER } from '../../protocols/name-router.js'
import type { DecisionRoute, NameDecision } from '../../protocols/name-router.js'
import { frontReadings } from './integration-counts.js'
import type { FrontReading } from './integration-counts.js'
import type { IntegrationShared } from './integration-opener.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** Where a front listens, and what a caller sends to be let in. */
export interface FrontEndpoint {
  readonly port: number
  readonly username: string
  readonly secret: string
}

/** One question to the verifier host and what came back: the route it was asked on (undefined: the host's own road), and a `failed` kind when the host gave no answer. */
export interface OutcomeAsked {
  readonly host: string
  readonly route: string | undefined
  readonly kind: NameOutcome['kind'] | 'failed'
  readonly reason?: string
}

export interface FrontEndpointsSeam {
  /** The name front, while it listens. */
  readonly name: () => FrontEndpoint | undefined
  /** The bridge, while it listens. */
  readonly bridge: () => FrontEndpoint | undefined
  /** The front that carries `origin`, a website routed through a tunnel: its tunnel profile's, started on first use. Undefined for an origin that is not routed. */
  readonly tunnel: (origin: string) => Promise<FrontEndpoint | undefined>
  /** What every front counted, as the report reads it. */
  readonly readings: () => readonly FrontReading[]
  /** The questions the fronts put to the verifier host since this run began, oldest first, and what each was answered. */
  readonly outcomes: () => readonly OutcomeAsked[]
  /**
   * Records `decision` for `host` on `route` in the name router, the way another connection's answer replaces the one a page was loaded under. It writes the router alone. A real decision
   * is recorded for a connection that was just handed out, and `host-connections.ts` ends the host's connections of another kind with it; here there is no connection to hand over,
   * and none is made up, so none ends. A spec that flips with this tests what reads the router, never that ending (`host-connections.test.ts` and `integration-opener.test.ts` test it).
   */
  readonly decide: (host: string, decision: NameDecision, route: DecisionRoute) => void
}

declare global {
  // Undefined except inside a process this seam was installed in.
  var __orivonDevFrontEndpoints: FrontEndpointsSeam | undefined
}

/** The most questions kept: a run of a spec asks a few dozen. */
const MAX_KEPT = 200
const asked: OutcomeAsked[] = []

/** `ask` as it is, and in a test build also noting what each question was answered. */
export function watchOutcomes (ask: IntegrationShared['askOutcome']): IntegrationShared['askOutcome'] {
  if (!SEAM_ENABLED) return ask
  const note = (entry: OutcomeAsked): void => { asked.push(entry); if (asked.length > MAX_KEPT) asked.shift() }
  return async (host, route, signal) => {
    try {
      const outcome = await ask(host, route, signal)
      note({ host, route, kind: outcome.kind, ...(outcome.kind === 'stop' ? { reason: String(outcome.reason) } : {}) })
      return outcome
    } catch (error) {
      note({ host, route, kind: 'failed' })
      throw error
    }
  }
}

const endpointOf = (front: FrontEndpoint | undefined): FrontEndpoint | undefined => front === undefined ? undefined : { port: front.port, username: front.username, secret: front.secret }

/** Installs the seam when this is a test build. */
export function installFrontEndpointsSeam (fronts: { readonly name: () => FrontEndpoint | undefined, readonly bridge: () => FrontEndpoint | undefined, readonly tunnel: (origin: string) => Promise<FrontEndpoint> }): void {
  if (!SEAM_ENABLED) return
  globalThis.__orivonDevFrontEndpoints = {
    name: () => endpointOf(fronts.name()),
    bridge: () => endpointOf(fronts.bridge()),
    tunnel: async (origin) => await fronts.tunnel(origin).then(endpointOf, () => undefined),
    readings: frontReadings,
    outcomes: () => [...asked],
    decide: (host, decision, route) => { NAME_ROUTER.record(host, decision, route) }
  }
}
