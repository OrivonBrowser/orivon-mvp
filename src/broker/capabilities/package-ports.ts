// The loopback port a package's declaration names for its own listener and dials itself: the node of a package and the reader beside it. It moves when a program
// outside the browser holds it, and the package's own dials to it never reach anyone but the package's listener. Held in memory alone. DESIGN.md says why.

import type { Manifest, Pattern } from '../../contracts/index.js'
import { LOCALHOST, parsePattern, parsePortSpec } from '../policy/connect-patterns.js'
import { parsePrincipal } from '../policy/principal.js'
import type { ListenerRegistry } from './listener-registry.js'

/** Where a moved listener is picked from: the dynamic ports, at random. */
export const MOVED_PORT_RANGES = [{ lo: 49_152, hi: 65_535 }] as const

/** What a dial of a package to its declared port goes to: its own listener, or nobody. `addresses` is absent where the dial is as it was asked. */
export type OwnDial = 'closed' | { readonly port: number, readonly addresses?: readonly string[] }

export interface PackagePorts {
  /** Whether a listener of `key` on `port` may be given another one: `key`'s own declaration names `port` as one fixed port, and its package's declarations dial it on this computer. */
  readonly movable: (key: string, port: number) => boolean
  /** The port the listener on `key`'s package's declared `port` really holds, when it moved. */
  readonly movedFrom: (key: string, port: number) => number | undefined
  /** Records that `key`'s package's listener on `declared` holds `real`; returns what forgets it. */
  readonly record: (key: string, declared: number, real: number) => () => void
  /** Whether `port` is a moved listener's that `caller` may not dial: every caller but its package. */
  readonly heldAgainst: (port: number, caller: string) => boolean
  /** Where a dial of `caller` to `port` on this computer, resolving to `addresses`, goes; undefined for a dial this has nothing to say about. */
  readonly dial: (caller: string, port: number, addresses: readonly string[]) => OwnDial | undefined
}

export interface PackagePortSources {
  /** Every integration principal with a registered manifest. */
  readonly manifests: () => ReadonlyArray<readonly [string, Manifest]>
  readonly listeners: ListenerRegistry
}

const originOf = (key: string): string | undefined => {
  const parsed = parsePrincipal(key)
  return parsed?.kind === 'integration' ? parsed.origin : undefined
}

const isOnePort = (spec: string, port: number): boolean => {
  const parsed = parsePortSpec(spec.trim())
  return parsed !== null && parsed !== 'any' && parsed.lo === port && parsed.hi === port
}

const declaresListen = (manifest: Manifest, port: number): boolean => (manifest.capabilities.net?.tcp?.listen?.local ?? []).some((pattern) => isOnePort(pattern, port))

const namesDial = (pattern: Pattern, port: number): boolean => {
  const parsed = parsePattern(pattern)
  return parsed !== null && (parsed.host === LOCALHOST || parsed.host === '127.0.0.1') && isOnePort(parsed.port, port)
}

export function createPackagePorts ({ manifests, listeners }: PackagePortSources): PackagePorts {
  /** By origin and declared port. */
  const moved = new Map<string, { readonly origin: string, readonly real: number }>()
  const keyOf = (origin: string, port: number): string => `${origin} ${String(port)}`
  const packageOf = (origin: string): ReadonlyArray<readonly [string, Manifest]> => manifests().filter(([key]) => originOf(key) === origin)
  const movedFrom = (key: string, port: number): number | undefined => {
    const origin = originOf(key)
    return origin === undefined ? undefined : moved.get(keyOf(origin, port))?.real
  }

  return {
    movedFrom,
    movable: (key, port) => {
      const origin = originOf(key)
      if (origin === undefined || moved.has(keyOf(origin, port))) return false
      const own = packageOf(origin)
      return own.some(([other, manifest]) => other === key && declaresListen(manifest, port)) &&
        own.some(([, manifest]) => (manifest.capabilities.net?.tcp?.connect ?? []).some((pattern) => namesDial(pattern, port)))
    },
    record: (key, declared, real) => {
      const origin = originOf(key)
      if (origin === undefined) return () => {}
      const at = keyOf(origin, declared)
      const entry = { origin, real }
      moved.set(at, entry)
      return () => { if (moved.get(at) === entry) moved.delete(at) }
    },
    heldAgainst: (port, caller) => [...moved.values()].some((entry) => entry.real === port && entry.origin !== originOf(caller)),
    dial: (caller, port, addresses) => {
      const origin = originOf(caller)
      if (origin === undefined) return undefined
      const own = packageOf(origin)
      if (!own.some(([, manifest]) => declaresListen(manifest, port))) return undefined
      const real = movedFrom(caller, port) ?? port
      // The package's listeners are read from the registry, which knows the address family each holds.
      const onIpv4 = own.some(([key]) => listeners.ownIpv4(key, real) !== undefined)
      // One on IPv6 alone is dialled as asked.
      if (!onIpv4 && real === port) return listeners.portsOf((key) => originOf(key) === origin).has(port) ? undefined : 'closed'
      // Another program may hold the same number on `::1`, which a dial of `localhost` tries first.
      return addresses.includes('127.0.0.1') ? { port: real, addresses: ['127.0.0.1'] } : 'closed'
    }
  }
}
