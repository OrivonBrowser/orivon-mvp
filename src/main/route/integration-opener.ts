// The opener behind every front that carries a host on the integration path: it asks the name chain what the name answers, dials as the answer says,
// through the route that front belongs to, and records the decision once the dial has resolved, before any TLS (the certificate check reads it).
// `content` (and every way the chain ends without something to dial) goes to the verifier's own listener, which serves the page or the
// page that says why; an `address` is dialled after the check every DNS answer passes; `engine` is dialled by name the way the engine
// would, which only the route knows how. Electron-free over the calls it is handed; README.md says which front passes which.

import type { Socket } from 'node:net'
import type { NameOutcome } from '../../protocols/name-outcome.js'
import type { NameDecision, NameRouter } from '../../protocols/name-router.js'
import type { RoutePace } from '../../protocols/route-pace.js'
import { NAME_FORMS } from '../../protocols/name-forms.js'
import { paceOn } from '../../protocols/verifier-host/pace.js'
import { NameOutcomeBusy } from '../verifier/name-outcome-asker.js'
import type { AskLimit } from './ask-limit.js'
import { FrontRefusal, localStream, ROUTED_NAME_NOT_CARRIED } from './front.js'
import type { FrontTarget } from './front.js'
import { writtenStream } from './front-written.js'
import { dialledAddresses, portDialledAt } from './front-addresses.js'
import { createHostConnections } from './host-connections.js'
import type { HostConnections } from './host-connections.js'
import type { FrontCounts, RefusalReason } from './integration-counts.js'
import { NAME_BUSY, NAME_NEEDS_HTTPS, NAME_NOT_REACHED, NAME_NO_PUBLIC_ADDRESS, NAME_PORT_NOT_CARRIED, NAME_TIMED_OUT, NAME_UNDECIDED } from './name-refusals.js'
import { RelayRefusal } from './name-relay/relay-failures.js'
import { connectDirect } from '../../broker/route/proxy-upstream.js'
import type { TunnelKind } from './route-state.js'

/** How many addresses of one answer a front tries before it gives up: the relay's own bound. */
export const MAX_ADDRESSES_TRIED = 3
/** What the front waits beyond the host's own bound for a name, so that the host's answer is the one that comes. */
export const OUTCOME_SLACK_MS = 5_000
/** How long Chromium waits for a CONNECT to a proxy to be answered before it fails the connection itself (`kHttpProxyConnectJobTunnelTimeout` in net/http/http_proxy_connect_job.cc, 30 s on desktop at Chromium 152, the one in Electron 44). */
export const CHROMIUM_CONNECT_WAIT_MS = 30_000
/** How much sooner than its client's own wait a front answers, so that the answer is ours and not Chromium's tunnel error. */
export const ASK_MARGIN_MS = 5_000

export const NAME_NOT_HERE = 'Orivon does not carry this name through this connection.'
export { NAME_BUSY, NAME_NEEDS_HTTPS, NAME_NOT_REACHED, NAME_NO_PUBLIC_ADDRESS, NAME_PORT_NOT_CARRIED, NAME_TIMED_OUT, NAME_UNDECIDED } from './name-refusals.js'

/** What every front shares: the table that says which path a host takes and keeps the decision, the chain's answer, and the verifier's listener. */
export interface IntegrationShared {
  readonly router: Pick<NameRouter, 'pathOf' | 'record' | 'decisionOf'>
  /**
   * What the name chain answers for `host` on `route`, the tunnel profile the asking front travels in (undefined for a front on none): the verifier host's question, which waits as long
   * as its own bound for a name on that route. `signal` ends when the connection that asks closes or its wait runs out, and the host stops the walk once no one waits for it.
   */
  readonly askOutcome: (host: string, route: TunnelKind | undefined, signal: AbortSignal) => Promise<NameOutcome>
  /**
   * The loopback port the verifier listens on for traffic to `port` of a name (443: its TLS listener) of a front on `tunnel`, or undefined where it listens for none: it serves plain http on no
   * port. Each route has a port of its own, since the route of a request is the one its connection arrived on.
   */
  readonly verifierPort: (port: 443 | 80, tunnel: TunnelKind | undefined) => number | undefined
  /** Told why a front did not carry `host` on `port`, for the sheet over a tab (`name-refusals.ts`): nothing is noted when left out. */
  readonly refused?: (host: string, port: number, reason: RefusalReason) => void
  /** A stream to the verifier's listener on this computer, paused. */
  readonly dialVerifier?: (port: number, signal: AbortSignal) => Promise<Socket>
  /** What the verifier's listener wants ahead of a connection's bytes (`serve/route-listeners.ts`); left out, nothing is sent. */
  readonly verifierKey?: string
  /** Whether an address may be dialled; `front-addresses.ts`'s check, with the test seam, when left out. */
  readonly mayDial?: (address: string) => boolean
  /** The port an address is dialled on for a name asked on `port`; `front-addresses.ts`'s, which is the asked port outside a test build, when left out. */
  readonly portOf?: (address: string, port: number) => number
  /** The connections handed out for each host on each route, shared by every front that carries the same hosts: one of its own when left out. */
  readonly connections?: HostConnections
}

/** The part that differs from one front to the next: how it reaches an address and a name, how patient it is, and its counts. */
export interface IntegrationRoute {
  readonly counts: FrontCounts
  readonly pace: RoutePace
  /**
   * The route the chain is asked on and the decision is recorded under: the tunnel profile this front's requests travel in, or undefined for a front on none (the name front, the relay, the
   * front of the whole browser's tunnel, an app's direct reach), which the host answers on its own road. Always stated, never left to a default.
   */
  readonly tunnel: TunnelKind | undefined
  /** The places this front has for connections waiting on the chain. */
  readonly asks: AskLimit
  /** How long this front's client waits for the connection before it gives up itself, where it does (Chromium's CONNECT wait): the ask ends `ASK_MARGIN_MS` sooner, whatever the pace allows. Left out for a client that waits as long as the front does. */
  readonly clientWaitMs?: number
  /** A stream to `address` at `target.port`, through this front's route, paused. The target's host is the one its URL names; its URL is what the route may ask a proxy about. */
  readonly dialAddress: (target: FrontTarget, address: string) => Promise<Socket>
  /** A stream to `target.host` at `target.port`, through this front's route, with the name unresolved here where the route can carry it (a tunnel, a proxy) and looked up by Chromium's own resolver where it leaves directly; paused. */
  readonly dialEngine: (target: FrontTarget) => Promise<Socket>
}

export type IntegrationOpen = (target: FrontTarget, route: IntegrationRoute) => Promise<Socket>

/** A request whose client gave up: nothing to answer. */
class Abandoned extends Error {}
class TimedOut extends Error {}

/** The host as Chromium reads it from the URL, bracket-free: the one spelling the decision, the table and the chain are asked about. */
function hostOf (target: FrontTarget): string | undefined {
  try {
    const { hostname } = new URL(target.url)
    return hostname === '' ? undefined : hostname.startsWith('[') ? hostname.slice(1, -1) : hostname
  } catch {
    return undefined
  }
}

/** `target` with the port its address is dialled on, its URL too, where that is not the port it was asked on. */
function dialledAt (target: FrontTarget, port: number): FrontTarget {
  if (port === target.port) return target
  const url = new URL(target.url)
  url.port = String(port)
  return { ...target, port, url: url.href }
}

/** A root dot, a dot at the start and an empty label are spellings no real name has, which a bypass rule cannot list. */
const hasEmptyLabel = (host: string): boolean => host.split('.').includes('')

/** What the chain's answer is, or undefined when it is not one of the four shapes: the host that answers is another process. */
function readOutcome (value: unknown): NameOutcome | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const outcome = value as { readonly kind?: unknown, readonly addresses?: unknown, readonly provedBy?: unknown, readonly reason?: unknown }
  if (outcome.kind === 'content' || outcome.kind === 'engine') return { kind: outcome.kind }
  if (outcome.kind === 'stop') return { kind: 'stop', reason: outcome.reason as never }
  if (outcome.kind === 'address' && Array.isArray(outcome.addresses)) {
    const provedBy = Array.isArray(outcome.provedBy) ? (outcome.provedBy as unknown[]).filter((handle): handle is string => typeof handle === 'string') : []
    return { kind: 'address', addresses: (outcome.addresses as unknown[]).filter((address): address is string => typeof address === 'string'), ...(provedBy.length === 0 ? {} : { provedBy }) }
  }
  return undefined
}

/** The answer of `ask`, or `Abandoned` when `signal` ends first and `TimedOut` when `budgetMs` does: either way the question is told to stop, which stops the host's walk once no one waits for it. */
async function untilAnswered (ask: (signal: AbortSignal) => Promise<NameOutcome>, budgetMs: number, signal: AbortSignal): Promise<NameOutcome> {
  return await new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new Abandoned()); return }
    const asking = new AbortController()
    const timer = setTimeout(() => { reject(new TimedOut()); asking.abort() }, budgetMs)
    const onAbort = (): void => { reject(new Abandoned()); asking.abort() }
    signal.addEventListener('abort', onAbort, { once: true })
    ask(asking.signal).then(resolve, reject).finally(() => { clearTimeout(timer); signal.removeEventListener('abort', onAbort) })
  })
}

export function createIntegrationOpener (shared: IntegrationShared): IntegrationOpen {
  const mayDial = shared.mayDial ?? ((address: string) => dialledAddresses([address]).length > 0)
  const portOf = shared.portOf ?? ((address: string, port: number) => portDialledAt(address, port))
  const dialVerifier = shared.dialVerifier ?? (async (port: number, signal: AbortSignal) => {
    const socket = await connectDirect('127.0.0.1', port, signal)
    if (shared.verifierKey !== undefined) socket.write(shared.verifierKey)
    return socket
  })
  const connections = shared.connections ?? createHostConnections()

  return async (target, route) => {
    const refuse = (status: ConstructorParameters<typeof FrontRefusal>[0], reason: string, why: RefusalReason): never => {
      route.counts.refused(why)
      const named = hostOf(target)
      if (named !== undefined) shared.refused?.(named, target.port, why)
      throw new FrontRefusal(status, reason)
    }
    const host = hostOf(target)
    if (host === undefined || shared.router.pathOf(host) !== 'integration') return refuse(403, NAME_NOT_HERE, 'not-integration')
    if (hasEmptyLabel(host)) return refuse(403, ROUTED_NAME_NOT_CARRIED, 'spelling')
    // What the route dials is the host as Chromium reads it, the one every decision here was made on, not the text of the request line.
    const read: FrontTarget = { ...target, host }
    if (target.port !== 443 && target.port !== 80) return refuse(403, NAME_PORT_NOT_CARRIED, 'port')
    const carriedPort = target.port
    const plainWritten = target.plain === true && carriedPort === 80 && NAME_FORMS.holds(host)

    const budgetMs = paceOn(route.pace).mountTimeoutMs + OUTCOME_SLACK_MS
    const leave = route.asks.enter()
    if (leave === undefined) return refuse(503, NAME_BUSY, 'busy')
    // What stands for the host as this connection is asked for: the requests waiting on it were stamped under this.
    const standing = shared.router.decisionOf(host, route.tunnel)
    let outcome: NameOutcome | undefined
    try {
      outcome = readOutcome(await untilAnswered(async (asking) => await shared.askOutcome(host, route.tunnel, asking), route.clientWaitMs === undefined ? budgetMs : Math.min(budgetMs, route.clientWaitMs - ASK_MARGIN_MS), target.signal))
    } catch (error) {
      if (error instanceof Abandoned) return refuse(502, NAME_NOT_REACHED, 'abandoned')
      if (error instanceof TimedOut) return refuse(504, NAME_TIMED_OUT, 'outcome-timeout')
      if (error instanceof NameOutcomeBusy) return refuse(503, NAME_BUSY, 'busy')
      return refuse(503, NAME_UNDECIDED, 'outcome-failed')
    } finally {
      leave()
    }
    if (outcome === undefined) return refuse(503, NAME_UNDECIDED, 'outcome-failed')

    /**
     * Dials with `dial`, which a front's route may fail with its own reason; any other failure is one word. `unfound` is what a lookup that finds no such name is answered with instead.
     * The decision is recorded only once the dial has resolved: a host's decision tells every other connection, and the partition stamp, what a request for it reaches, so it must not name a road nothing was
     * connected on. It is still before the socket is handed back, so before the TLS the certificate check reads it for. The connections kept open for the host under another kind of answer end then too
     * (`host-connections.ts`), since the stamp would otherwise send their requests the marks of the new kind.
     */
    const dialled = async (dial: () => Promise<Socket>, how: NameDecision, unfound?: () => Promise<Socket>, provedBy?: readonly string[]): Promise<Socket> => {
      let socket: Socket
      try {
        socket = await dial()
      } catch (error) {
        if (target.signal.aborted) return refuse(502, NAME_NOT_REACHED, 'abandoned')
        if (unfound !== undefined && error instanceof RelayRefusal && error.word === 'not-found') return await unfound()
        const why: RefusalReason = error instanceof FrontRefusal && error.reason === NAME_NO_PUBLIC_ADDRESS ? 'no-public-address' : 'dial-failed'
        route.counts.refused(why)
        shared.refused?.(host, target.port, why)
        throw error instanceof FrontRefusal ? error : new FrontRefusal(502, NAME_NOT_REACHED)
      }
      if (target.signal.aborted) {
        socket.destroy()
        return refuse(502, NAME_NOT_REACHED, 'abandoned')
      }
      // A request stamped for the verifier must not be carried to another server: the connection fails once, and the next one is stamped under the new answer.
      // Only https requests are stamped, so the plain request of a name written with a sign carries nothing and goes on.
      const moved = standing === 'content' && how !== 'content' && !plainWritten
      if (moved) socket.destroy()
      connections.opened(host, route.tunnel, how, socket)
      shared.router.record(host, how, route.tunnel, ...(provedBy === undefined ? [] : [provedBy]))
      if (moved) {
        route.counts.refused('answer-moved')
        shared.refused?.(host, target.port, 'answer-moved')
        throw new FrontRefusal(502, NAME_NOT_REACHED)
      }
      route.counts.carried(how)
      return socket
    }

    /** Splices to the verifier's listener, which serves the page or the page that says why, and records the decision as content: its certificate check then accepts this run's certificate. The stream is marked local: its bytes are the listener's, and answer no tunnel's wait. */
    const viaVerifier = async (): Promise<Socket> => {
      const port = shared.verifierPort(carriedPort, route.tunnel)
      // A written name opens over plain http, so where it holds content, or nothing, its plain request is sent on to https, which the verifier answers.
      if (port === undefined && plainWritten) throw new FrontRefusal(403, NAME_NEEDS_HTTPS, true)
      if (port === undefined) return refuse(403, NAME_NEEDS_HTTPS, 'no-listener')
      return await dialled(async () => localStream(await dialVerifier(port, target.signal)), 'content')
    }

    switch (outcome.kind) {
      case 'content':
      case 'stop':
        return await viaVerifier()
      case 'address': {
        // The server of such a name is asked over plain http alone: the verifier sends its https request there, so a tab left at https by an earlier answer comes back.
        if (carriedPort === 443 && NAME_FORMS.holds(host)) return await viaVerifier()
        const usable = outcome.addresses.filter(mayDial).slice(0, MAX_ADDRESSES_TRIED)
        if (usable.length === 0) return refuse(403, NAME_NO_PUBLIC_ADDRESS, 'no-public-address')
        // The road to a written name's server asks about the address alone, with no path, as the question for a connection does.
        const toServer = plainWritten ? { ...read, url: new URL('/', read.url).href } : read
        const socket = await dialled(async () => {
          let failure: unknown
          for (const address of usable) {
            try {
              return await route.dialAddress(dialledAt(toServer, portOf(address, read.port)), address)
            } catch (error) {
              if (target.signal.aborted) throw error
              failure = error
            }
          }
          throw failure
        }, 'address', undefined, outcome.provedBy)
        return plainWritten ? writtenStream(socket, NAME_FORMS.askedAs(host)) : socket
      }
      case 'engine':
        // A name Chromium's own resolution says does not exist is the verifier's to word: it answers a mount whose chain ends at the engine with Nothing here, as it does with the engine off.
        // An answer that held only addresses Orivon does not dial on, or a lookup that failed, does not say there is no such name: it is refused as it is, and nothing is recorded.
        return await dialled(async () => await route.dialEngine(read), 'engine', viaVerifier)
    }
  }
}
