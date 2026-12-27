// The ports of this computer the system's proxy is named on, which no site may listen on (`CreateBrokerOptions.proxyPorts`):
// while the proxy's program is down its port is free, and whoever listens there is sent what every program hands the proxy.
// Pure over the question it is handed.

import { hostname } from 'node:os'
import type { ProxyEntry } from '../../broker/route/proxy-upstream.js'
import { isLoopbackHost } from '../../broker/policy/origin.js'
import { parseProxyAnswer } from './name-relay/proxy-answer.js'
import { BASE_CANARIES } from './proxy-mirror/canaries.js'
import { systemProxyFor } from './system-proxy.js'
import { within } from './within.js'

/** An ordinary address of each kind the settings may name a proxy of its own for: a web socket goes to the SOCKS proxy first where there is one. */
export const ORDINARY_URLS: readonly string[] = [...BASE_CANARIES, 'wss://example.com/']
/** As long as the broker keeps its own answer for one URL (`broker/transport/proxy-probe.ts`). */
export const PORTS_TTL_MS = 5_000
/** How long one question may take. */
export const PORTS_ASK_MS = 2_000

const UNSPECIFIED: ReadonlySet<string> = new Set(['0.0.0.0', '::'])

/** Whether `entry` is a proxy on this computer: a loopback address, an unspecified one, which reaches it too, or this computer's own name. */
function onThisComputer ({ host }: ProxyEntry): boolean {
  const name = host.toLowerCase().replace(/\.$/, '')
  return isLoopbackHost(name) || UNSPECIFIED.has(name) || name === hostname().toLowerCase()
}

function portsIn (answer: string): number[] {
  const read = parseProxyAnswer(answer)
  return read.kind === 'proxies' ? read.entries.filter(onThisComputer).map(({ port }) => port) : []
}

/**
 * A reader of the ports, which asks the system at most every `PORTS_TTL_MS`. It never rejects: a kind of address the system gives no answer for keeps the ports last
 * named for it, so a slow moment frees none, and one that never had an answer holds none.
 */
export function createSystemProxyPorts (ask: (url: string) => Promise<string> = systemProxyFor, now: () => number = Date.now): () => Promise<ReadonlySet<number>> {
  const named = new Map<string, readonly number[]>()
  let known: { readonly ports: ReadonlySet<number>, readonly at: number } = { ports: new Set(), at: Number.NEGATIVE_INFINITY }
  let asking: Promise<ReadonlySet<number>> | undefined

  const question = async (): Promise<ReadonlySet<number>> => {
    await Promise.allSettled(ORDINARY_URLS.map(async (url) => {
      named.set(url, portsIn(await within(ask(url), PORTS_ASK_MS, 'the system did not name its proxy')))
    }))
    known = { ports: new Set([...named.values()].flat()), at: now() }
    return known.ports
  }

  return async () => {
    if (now() - known.at < PORTS_TTL_MS) return known.ports
    asking ??= question().finally(() => { asking = undefined })
    return await asking
  }
}
