// Which grant may authorise a bind at a given scope, and which interface that
// scope binds (ADR-0034). Sibling of ./bind.ts, which decides only whether
// ONE grant's ports cover a port; this decides which grants get asked.
import type { BindScope, CapabilityKind, IpFamily, Pattern } from '../../contracts/index.js'
import { parseIpv4, parseIpv6 } from './address-parse.js'
import { checkBind } from './bind.js'
import type { PortRange } from './bind.js'

/** The two inbound families a scope applies to: `tcp.listen.*` and `udp.bind.*`. */
export type BindFamily = 'tcp.listen' | 'udp.bind'

/** The one interface a `'local'` bind opens. */
export const LOOPBACK_ADDRESS = '127.0.0.1'
/** The interface a `'network'` bind opens: every one. */
export const ANY_ADDRESS = '0.0.0.0'
/** The same two for IPv6. */
export const LOOPBACK_ADDRESS_6 = '::1'
export const ANY_ADDRESS_6 = '::'

/** True for exactly `'local'` and `'network'`: a wire value is untrusted, and anything else is refused, never coerced. */
export function isBindScope (value: unknown): value is BindScope {
  return value === 'local' || value === 'network'
}

/** True for exactly the three `IpFamily` values, on `isBindScope`'s terms. */
export function isIpFamily (value: unknown): value is IpFamily {
  return value === 'ipv4' || value === 'ipv6' || value === 'both'
}

/**
 * The addresses to bind for `scope` and `family`, IPv4 first. ONLY `'network'`
 * widens and only `'ipv6'` or `'both'` adds IPv6: any other value, including
 * one a caller typed wrongly, gets IPv4 loopback, so a mistake here can only
 * ever narrow a socket. The app names neither address.
 */
export function bindAddressesFor (scope: BindScope, family: IpFamily = 'ipv4'): readonly string[] {
  const v4 = scope === 'network' ? ANY_ADDRESS : LOOPBACK_ADDRESS
  const v6 = scope === 'network' ? ANY_ADDRESS_6 : LOOPBACK_ADDRESS_6
  if (family === 'ipv6') return [v6]
  return family === 'both' ? [v4, v6] : [v4]
}

/**
 * The IP version of an address literal as `listen`'s `address` takes it: dotted
 * decimal, or IPv6 without brackets or a zone. Undefined for anything else,
 * a name included.
 */
export function literalFamily (value: unknown): 'ipv4' | 'ipv6' | undefined {
  if (typeof value !== 'string' || value.length > 64) return undefined
  if (value.includes(':')) return parseIpv6(value) === null ? undefined : 'ipv6'
  const v4 = parseIpv4(value)
  return v4 !== null && dotted(v4) === value ? 'ipv4' : undefined
}

function dotted (address: number): string {
  return [24, 16, 8, 0].map((shift) => String((address >>> shift) & 0xff)).join('.')
}

/** One spelling per address, so two can be compared. */
function addressKey (literal: string): string {
  return literal.includes(':') ? String(parseIpv6(literal)) : literal
}

/**
 * The address a bind asking for `literal` opens, or undefined when `scope` does
 * not allow it: loopback for `'local'`, one of `reachable` for `'network'`.
 * Anything but exactly `'network'` is held to loopback, and no answer is ever a
 * wildcard unless `reachable` names one.
 */
export function chosenBindAddress (scope: BindScope, literal: string, reachable: readonly string[]): string | undefined {
  const key = addressKey(literal)
  if (scope === 'network') return reachable.find((one) => addressKey(one) === key)
  if (literal.includes(':')) return key === addressKey(LOOPBACK_ADDRESS_6) ? LOOPBACK_ADDRESS_6 : undefined
  return literal.startsWith('127.') ? literal : undefined
}

/**
 * The capabilities that may authorise a bind at `scope`, in the order they
 * are tried. `network` covers `local`, so a local bind may ride either, the
 * narrower first; a network bind rides `.network` alone, and a `.local` grant
 * never reaches it.
 */
export function bindCapabilitiesFor (family: BindFamily, scope: BindScope): readonly CapabilityKind[] {
  return scope === 'network' ? [`${family}.network`] : [`${family}.local`, `${family}.network`]
}

/** What `chooseBindGrant` returns: the grant that authorised the bind, and the ranges it allows the bind to use. */
export interface ChosenBind<G> {
  readonly grant: G
  readonly ranges: readonly PortRange[]
}

/**
 * The first of `grants` (already in preference order) whose ports cover
 * `port`, or `undefined` when none does. The bind is then made inside THAT
 * grant's ranges and tied to it, so revoking it closes the socket; a wider
 * grant beside it is not consulted again, and never lends its ranges to a
 * port the chosen one does not cover.
 */
export function chooseBindGrant<G extends { readonly patterns: readonly Pattern[] }> (
  grants: readonly G[],
  port: number
): ChosenBind<G> | undefined {
  for (const grant of grants) {
    const decision = checkBind(grant.patterns, port)
    if (decision.allowed) return { grant, ranges: decision.ranges }
  }
  return undefined
}
