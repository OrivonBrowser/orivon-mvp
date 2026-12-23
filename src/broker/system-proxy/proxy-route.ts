// A connection of one integration through the proxies the system named for it: the first that can be reached, in the system's order, and never another way when they fail. A port the proxy keeps
// refusing is left alone for a while. What the proxy is asked for, and whether at all, is decided by whoever calls (./integration-ways.ts). README.md says what the numbers are for.

import { randomBytes } from 'node:crypto'
import type { Socket } from 'node:net'
import { fail } from '../errors.js'
import { abandoned, connectThroughProxyByName, UpstreamFailure } from '../route/proxy-upstream.js'
import type { ProxyEntry, ProxySignIn } from '../route/proxy-upstream.js'
import type { SystemWay, WayWord } from './way.js'

/** Connections one integration may be opening through a proxy at once: a proxy answers in one round trip, or waits for a dead peer. */
export const MAX_PENDING = 64
/** How many times in a row a proxy must refuse a port before it is left alone, and for how long. */
export const REFUSALS_BEFORE_REST = 3
export const PORT_REST_MS = 5 * 60_000
/** The port of the web, which a proxy refuses for one address and not for another. */
const HTTPS_PORT = 443

export type ProxiedWay = Extract<SystemWay, { kind: 'proxies' }>

export interface ProxyRouteOptions {
  /** The person's answers to a proxy that wants a sign-in; without it none is given. */
  readonly signIn?: ProxySignIn
  /** How a connection fared: carried, or met by a sign-in of a kind that cannot be given (a SOCKS proxy's). */
  readonly told?: (word: WayWord) => void
  readonly log?: (line: string) => void
  readonly now?: () => number
  /** The certificates an HTTPS proxy is checked against, for a test. */
  readonly roots?: readonly string[]
}

export interface ProxyRoute {
  /** A stream to `host` (a checked address, or a name the proxy is to look up) and `port` through the proxies of `way`. */
  readonly connect: (way: ProxiedWay, host: string, port: number, signal: AbortSignal) => Promise<Socket>
  /** Asks the proxy again for the ports it refused: the system's proxy moved, or the person signed in. */
  readonly forget: () => void
}

/** Lets `limit` holders in at once; the rest wait in the order they came. */
function createGate (limit: number): (signal: AbortSignal) => Promise<() => void> {
  let inside = 0
  const waiting: Array<() => void> = []
  const leave = (): void => { inside -= 1; waiting.shift()?.() }
  return async (signal) => {
    while (inside >= limit) {
      await new Promise<void>((resolve, reject) => {
        const go = (): void => { signal.removeEventListener('abort', stop); resolve() }
        const stop = (): void => { waiting.splice(waiting.indexOf(go), 1); reject(abandoned()) }
        if (signal.aborted) { reject(abandoned()); return }
        signal.addEventListener('abort', stop, { once: true })
        waiting.push(go)
      })
    }
    inside += 1
    let left = false
    return () => { if (!left) { left = true; leave() } }
  }
}

export function createProxyRoute (options: ProxyRouteOptions = {}): ProxyRoute {
  const now = options.now ?? Date.now
  const refusals = new Map<number, { times: number, restingUntil: number }>()
  const enter = createGate(MAX_PENDING)
  // A proxy that keeps connections apart by their sign-in gives the integration circuits no page and no other integration shares.
  const own = { userId: randomBytes(16).toString('hex'), password: randomBytes(16).toString('hex') }

  function refused (port: number): Error {
    return fail('unreachable', `the system's proxy does not carry connections to port ${String(port)}`, undefined, 'ECONNREFUSED')
  }

  function noteRefusal (port: number): void {
    if (port === HTTPS_PORT) return
    const times = (refusals.get(port)?.times ?? 0) + 1
    if (times === REFUSALS_BEFORE_REST) options.log?.(`the system's proxy refuses connections to port ${String(port)}, so it is not asked for that port for a while`)
    refusals.set(port, { times, restingUntil: times >= REFUSALS_BEFORE_REST ? now() + PORT_REST_MS : 0 })
  }

  async function through ({ proxies, isolate }: ProxiedWay, host: string, port: number, signal: AbortSignal): Promise<Socket> {
    const { signIn } = options
    let last: UpstreamFailure | undefined
    let answered: ProxyEntry | undefined
    for (const proxy of proxies) {
      try {
        const socket = await connectThroughProxyByName(proxy, host, port, signal, { ...(signIn === undefined ? {} : { signIn }), ...(isolate === true ? { credentials: own } : {}), ...(options.roots === undefined ? {} : { roots: options.roots }) })
        refusals.delete(port)
        options.told?.('through')
        return socket
      } catch (error) {
        if (!(error instanceof UpstreamFailure)) throw error
        last = error
        answered = proxy
        // Only a proxy that cannot be reached gives way to the next of the list; one that answered has answered.
        if (error.effect !== 'proxy') break
      }
    }
    // A SOCKS proxy has no way to be signed in to here; one asked over CONNECT has said so already (`signIn`).
    if (last?.word === 'sign-in' && (answered?.scheme === 'socks5' || answered?.scheme === 'socks4')) options.told?.('sign-in-kind')
    if (last?.effect === 'final') noteRefusal(port)
    throw last?.effect === 'final' ? refused(port) : fail('unreachable', 'the system\'s proxy could not reach the address', undefined, 'EHOSTUNREACH')
  }

  return {
    connect: async (way, host, port, signal) => {
      if ((refusals.get(port)?.restingUntil ?? 0) > now()) throw refused(port)
      const leave = await enter(signal)
      try {
        return await through(way, host, port, signal)
      } finally {
        leave()
      }
    },
    forget: () => { refusals.clear() }
  }
}
