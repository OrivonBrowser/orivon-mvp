// The `udp.send` decisions one socket remembers, or its `udp.send.lan` ones, each in a record of its own: a stream over UDP asks the same question of the same grant for every
// packet. Only an ALLOWED address LITERAL is kept. Its decision reads the grant's patterns, the address and the port and
// nothing else, so it holds for as long as the grant does; a name is resolved and judged for each datagram, or an answer
// that changed since would not be seen (security-model.md T12). What else decides a datagram, the route and the proxy, is
// not in here: ./net-udp.ts reads both every time.

import type { Grant } from '../../contracts/index.js'

/** Peers one socket remembers. A node of a DHT talks to more, and asks again for those. */
const MOST = 1024

export interface AllowedSend {
  /** The literals the check handed back. The datagram goes to one the socket can reach (`reachable`, ./net-udp.ts). */
  readonly addresses: readonly string[]
  /** What to ask the proxy probe about it; null when no URL names it. */
  readonly probeUrl: string | null
}

export interface SendDecisions {
  /** What was decided under this very grant; a revoke or a new grant gives another object, or none (../grants/parsed-patterns-cache.ts). */
  readonly get: (grant: Grant, address: string, port: number) => AllowedSend | undefined
  readonly keep: (grant: Grant, address: string, port: number, allowed: AllowedSend) => void
}

export function createSendDecisions (): SendDecisions {
  let under: Grant | undefined
  const allowed = new Map<string, AllowedSend>()
  return {
    get: (grant, address, port) => grant === under ? allowed.get(`${address} ${port}`) : undefined,
    keep (grant, address, port, decision) {
      if (grant !== under) {
        allowed.clear()
        under = grant
      }
      if (allowed.size >= MOST) allowed.clear()
      allowed.set(`${address} ${port}`, decision)
    }
  }
}
