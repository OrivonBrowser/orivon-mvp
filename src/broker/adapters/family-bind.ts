// Picking one port and opening it on every IP version a bind asked for, for
// the UDP and TCP adapters alike. `'both'` is two sockets on one port, each of
// one version (IPv6 ones are IPv6-only), never one dual-stack socket: an IPv4
// peer then arrives on an IPv4 socket under its ordinary address, and no
// mapped `::ffff:` form reaches a rule written for IPv4.

import type { BindScope, IpFamily } from '../../contracts/index.js'
import { ANY_ADDRESS, ANY_ADDRESS_6, bindAddressesFor, LOOPBACK_ADDRESS, LOOPBACK_ADDRESS_6 } from '../policy/bind-scope.js'
import type { PortRange, TakenPort } from '../policy/bind.js'
import { errnoOf, fail, noFreePort } from '../errors.js'
import { countPorts, portAt, randomStart, takenPortError } from './port-pick.js'

/** How many ports to try inside the granted ranges before giving up. */
export const BIND_ATTEMPTS = 64

/** What a bind of an IPv6 address answers on a machine that has no IPv6. */
const NO_IPV6: ReadonlySet<string> = new Set(['EAFNOSUPPORT', 'EADDRNOTAVAIL', 'EPROTONOSUPPORT'])

export type OwnsIpv4 = (port: number) => BindScope | undefined

export interface FamilyBind<S> {
  readonly ranges: readonly PortRange[]
  readonly family: IpFamily
  readonly scope: BindScope
  readonly signal: AbortSignal
  /** Opens one socket on `address`:`port`; rejects with the system's error, holding nothing. */
  readonly open: (address: string, port: number) => Promise<S>
  readonly close: (socket: S) => Promise<void>
  /** The ports to treat as taken: each counts as an attempt and fails as a port another program holds does. One that throws ends the bind. */
  readonly taken?: TakenPort | undefined
  /** The scope at which the origin binding already holds `port` on IPv4 itself. Unset answers that it does not. */
  readonly ownsIpv4?: OwnsIpv4 | undefined
  /** Whether the system keeps others off 127.0.0.1 on a port someone holds on 0.0.0.0. Unset answers no. */
  readonly anyKeepsLoopback?: boolean
  /** Whether something already serves a loopback `address`:`port` (./loopback-answers.ts). TCP only: unset asks nothing. */
  readonly answers?: ((address: string, port: number) => Promise<boolean>) | undefined
  /** The one address to open, already allowed for `scope` (../policy/bind-scope.ts), in place of the scope's own. */
  readonly address?: string | undefined
  /** The system this runs on; `process.platform` unless a test says otherwise. */
  readonly platform?: NodeJS.Platform
}

export interface FamilyBound<S> {
  /** One or two, IPv4 first. */
  readonly sockets: readonly S[]
  /** The IPv6 address when one was bound, else the IPv4 one: what a handle reports. */
  readonly address: string
  readonly port: number
}

/** What a bind of 127.0.0.1 answers on a machine where nothing can be listening there. */
const NO_IPV4: ReadonlySet<string> = new Set(['EAFNOSUPPORT', 'EADDRNOTAVAIL'])

/**
 * Before a bind that the system would let sit beside another holder of the same
 * port: a port someone else holds on `address` is taken. Throws the system's
 * error for one. A probe for a moment, so it cannot see a holder that arrives
 * later.
 *
 * Two questions are asked (`probesFor`). A bind of an IPv6 address that does not
 * take 127.0.0.1 with it asks about that, since a program reaching them by the
 * name `localhost` tries `::1` first; on macOS and Windows, which let a bind of
 * 127.0.0.1 sit beside one of 0.0.0.0, that does not see a holder of every
 * interface. A bind of a chosen network address asks about every interface,
 * outside Linux: on macOS and Windows it would otherwise take the connections
 * meant for a server listening on all of them. Linux refuses that bind itself.
 *
 * A `'local'` bind never asks that by listening: the probe would open the network
 * for an app allowed this computer only, and Windows may ask the person about it.
 * It connects instead (`servedAlready`). What is given up (ADR-0139): on Windows a
 * site can take 127.0.0.2, or a UDP port on 127.0.0.1, that another program holds
 * on every interface.
 */
async function assertUnshared<S> (address: string, port: number, { open, close, ownsIpv4, anyKeepsLoopback }: FamilyBind<S>): Promise<void> {
  let probe: S
  try {
    probe = await open(address, port)
  } catch (error) {
    const code = errnoOf(error)
    const own = ownsIpv4?.(port)
    const ours = own === 'local' || (own === 'network' && anyKeepsLoopback === true)
    if (address === LOOPBACK_ADDRESS && ((code === 'EADDRINUSE' && ours) || (code !== undefined && NO_IPV4.has(code)))) return
    throw error
  }
  // Not awaited: the port is given up at once, while a TCP server's close waits for whoever connected in that moment.
  void close(probe).catch((error: unknown) => { console.error('[broker] closing a port probe failed:', error) })
}

/** The addresses `assertUnshared` asks about before this bind of `addresses`. */
function probesFor<S> ({ family, scope, address, platform = process.platform }: FamilyBind<S>, addresses: readonly string[]): readonly string[] {
  const probes: string[] = []
  const localhost = address === undefined || address === LOOPBACK_ADDRESS_6
  if (family !== 'ipv4' && localhost && !addresses.includes(LOOPBACK_ADDRESS)) probes.push(LOOPBACK_ADDRESS)
  if (address !== undefined && scope === 'network' && platform !== 'linux') probes.push(address.includes(':') ? ANY_ADDRESS_6 : ANY_ADDRESS)
  return probes
}

/**
 * Outside Linux the system lets 127.0.0.1 be bound beside a program serving on 0.0.0.0, and the bound socket then
 * takes that program's `localhost` connections. A `'local'` bind cannot try the port on every interface (below), so
 * it asks whether anything answers on each loopback address it is about to take or speaks for.
 */
async function servedAlready<S> ({ scope, platform = process.platform, answers, ownsIpv4 }: FamilyBind<S>, addresses: readonly string[], port: number): Promise<boolean> {
  if (answers === undefined || scope !== 'local' || platform === 'linux') return false
  const asked = addresses.filter((address) => (address === LOOPBACK_ADDRESS && ownsIpv4?.(port) === undefined) || address === LOOPBACK_ADDRESS_6)
  return (await Promise.all(asked.map(async (address) => await answers(address, port)))).includes(true)
}

function revoked (): Error {
  return fail('revoked', 'the grant authorising this bind was withdrawn')
}

/**
 * THE PORT IS PICKED AT RANDOM within the ranges, not sequentially: a
 * sequential pick gives an app the same port on every run, a cheap
 * cross-session fingerprint (open-questions.md A88).
 *
 * Never returns with only part of what was asked for, except that `'both'` on
 * a machine without IPv6 is IPv4 alone.
 */
export async function bindFamilies<S> (bind: FamilyBind<S>): Promise<FamilyBound<S>> {
  const { ranges, family, scope, signal, taken, open, close } = bind
  if (signal.aborted) throw revoked()
  const total = countPorts(ranges)
  if (total === 0) throw fail('internal', 'no granted port ranges to bind within')
  const addresses = bind.address === undefined ? bindAddressesFor(scope, family) : [bind.address]
  const probes = probesFor(bind, addresses)

  let lastError: unknown
  const start = randomStart(total)
  for (let attempt = 0; attempt < Math.min(BIND_ATTEMPTS, total); attempt += 1) {
    const port = portAt(ranges, (start + attempt) % total)
    // Asked before anything is opened, so a check that throws leaves nothing bound.
    if (taken?.(port) === true) {
      lastError = takenPortError()
      continue
    }
    const sockets: S[] = []
    let bound = ''
    let failed = false
    let refused = false
    for (const probed of probes) {
      try {
        await assertUnshared(probed, port, bind)
      } catch (error) {
        if (signal.aborted) throw revoked()
        lastError = error
        refused = true
        break
      }
    }
    if (refused) continue
    if (await servedAlready(bind, [...new Set([...probes, ...addresses])], port)) {
      lastError = Object.assign(new Error('the port is already served'), { code: 'EADDRINUSE' })
      continue
    }
    if (signal.aborted) throw revoked()
    for (const address of addresses) {
      try {
        sockets.push(await open(address, port))
        bound = address
      } catch (error) {
        const code = errnoOf(error)
        const noIpv6 = address.includes(':') && code !== undefined && NO_IPV6.has(code)
        if (noIpv6 && family === 'both') continue
        lastError = error
        failed = true
        // No port would do better: say why, rather than "no free port".
        if (bind.address !== undefined && code === 'EADDRNOTAVAIL' && !signal.aborted) throw fail('unreachable', 'this computer does not have that address', undefined, code)
        if (noIpv6 && !signal.aborted) throw fail('unreachable', 'this computer has no IPv6 address to bind', undefined, code)
      }
      if (failed || signal.aborted) break
    }
    if (!failed && !signal.aborted) return { sockets, address: bound, port }
    for (const socket of sockets) await close(socket)
    if (signal.aborted) throw revoked()
  }
  // 'limit', not 'unreachable': every port the grant covers is taken, which is
  // a resource exhaustion the app can act on.
  throw noFreePort(errnoOf(lastError))
}

/** An address without the `%zone` the system appends to a link-local one: the zone is a network card's name, which no app is told. */
export function withoutZone (address: string): string {
  const zone = address.indexOf('%')
  return zone === -1 ? address : address.slice(0, zone)
}
