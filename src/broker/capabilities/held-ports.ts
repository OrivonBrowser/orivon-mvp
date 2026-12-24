// Which port each origin's listeners (or, in a second one, its UDP sockets) hold, for the two rules the system does
// not keep for a bind. An origin may take on IPv6 the port it holds on IPv4 itself. And a port one origin holds is no
// other's, in either IP version: the system lets `::1` and `127.0.0.1` have different holders, and a page that loads
// from `localhost` asks the first, so one site could answer in a frame another site meant for its own listener.

import type { BindScope, IpFamily } from '../../contracts/index.js'
import { fail } from '../errors.js'
import type { PortRange } from '../policy/bind.js'
import { holdsIpv4Loopback } from './chosen-endpoint.js'

export interface HeldPorts {
  /** The ports of `ranges` no other origin holds, and none of `alsoTaken`. Throws the refusal a taken port gets when that leaves none. */
  readonly free: (origin: string, ranges: readonly PortRange[], alsoTaken?: Iterable<number>) => readonly PortRange[]
  /** Records `origin` as holding `port`, on `address` when it chose one; the returned function forgets it, and is safe to call twice. Throws as `free` when another origin took the port meanwhile, and then records nothing. */
  readonly hold: (origin: string, port: number, family: IpFamily, scope: BindScope, address?: string) => () => void
  /** The scope at which `origin` holds `port` on IPv4: `'local'` when it does at both. */
  readonly ownIpv4: (origin: string, port: number) => BindScope | undefined
}

interface Holding { readonly origin: string, readonly ipv4: boolean, readonly scope: BindScope }

/** `ranges` without `port`. */
function without (ranges: readonly PortRange[], port: number): readonly PortRange[] {
  return ranges.flatMap((range) => port < range.lo || port > range.hi
    ? [range]
    : [{ lo: range.lo, hi: port - 1 }, { lo: port + 1, hi: range.hi }].filter(({ lo, hi }) => lo <= hi))
}

const taken = (): Error => fail('limit', 'no free port in the granted range', undefined, 'EADDRINUSE')

export function createHeldPorts (): HeldPorts {
  // Several holdings a port: one origin's IPv4 and IPv6 listeners, or a close and a fresh listen that overlap.
  const byPort = new Map<number, Set<Holding>>()

  const byOther = (origin: string, port: number): boolean => [...byPort.get(port) ?? []].some((one) => one.origin !== origin)

  return {
    free (origin, ranges, alsoTaken = []) {
      let left = ranges
      for (const port of alsoTaken) left = without(left, port)
      for (const port of byPort.keys()) if (byOther(origin, port)) left = without(left, port)
      if (left.length === 0) throw taken()
      return left
    },
    hold (origin, port, family, scope, address) {
      if (byOther(origin, port)) throw taken()
      const holding: Holding = { origin, ipv4: holdsIpv4Loopback(family, address), scope }
      const held = byPort.get(port) ?? new Set<Holding>()
      byPort.set(port, held)
      held.add(holding)
      return () => {
        held.delete(holding)
        if (held.size === 0 && byPort.get(port) === held) byPort.delete(port)
      }
    },
    ownIpv4 (origin, port) {
      const own = [...byPort.get(port) ?? []].filter((one) => one.origin === origin && one.ipv4)
      return own.some((one) => one.scope === 'local') ? 'local' : own[0]?.scope
    }
  }
}
