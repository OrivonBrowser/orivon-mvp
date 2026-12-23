// Picks the grant that authorises one `listen` or `udpBind` (ADR-0034), for
// ./net-listen.ts and ./net-udp.ts: the two differ downstream of this and
// nowhere upstream of it.

import type { BindScope, Grant, IpFamily } from '../../contracts/index.js'
import type { GrantLedger } from '../grants/grant-ledger.js'
import { fail } from '../errors.js'
import { bindCapabilitiesFor, chooseBindGrant, isBindScope, isIpFamily } from '../policy/bind-scope.js'
import type { BindFamily, ChosenBind } from '../policy/bind-scope.js'

/**
 * The scope an app asked for: omitted is `'local'`, the narrower one, and
 * anything but exactly `'local'` or `'network'` is `'invalid'` here rather
 * than guessed at, whichever caller reached the broker.
 */
export function requestedScope (scope: unknown, method: string): BindScope {
  if (scope === undefined) return 'local'
  if (!isBindScope(scope)) throw fail('invalid', `${method}: scope must be 'local' or 'network'`)
  return scope
}

/** The IP family an app asked for, on `requestedScope`'s terms: omitted is `'ipv4'`. */
export function requestedFamily (family: unknown, method: string): IpFamily {
  if (family === undefined) return 'ipv4'
  if (!isIpFamily(family)) throw fail('invalid', `${method}: family must be 'ipv4', 'ipv6' or 'both'`)
  return family
}

/**
 * `family` and a chosen address as the trailing arguments of the injected bind or listen: none for
 * IPv4, which they take as their default, and for IPv6 alone also `ownsIpv4`,
 * whether the origin itself holds a port on IPv4.
 */
export function familyArgument (family: IpFamily, ownsIpv4: (port: number) => boolean, address?: string): [family?: IpFamily, ownsIpv4?: ((port: number) => boolean) | undefined, address?: string] {
  if (address !== undefined) return [family, family === 'ipv6' ? ownsIpv4 : undefined, address]
  if (family === 'ipv4') return []
  return family === 'ipv6' ? [family, ownsIpv4] : [family]
}

/**
 * The live grant that authorises binding `port` at `scope`, and the ranges it
 * allows. Read from the ledger (what the person GRANTED), never the manifest.
 * Every refusal is a bare 'denied': which grant is missing, or which port
 * missed, is never told to the app (policy/bind.ts).
 */
export function bindGrantFor (
  ledger: GrantLedger,
  origin: string,
  family: BindFamily,
  scope: BindScope,
  port: number
): ChosenBind<Grant> {
  const held: Grant[] = []
  for (const capability of bindCapabilitiesFor(family, scope)) {
    const grant = ledger.currentGrant(origin, capability)
    if (grant !== undefined) held.push(grant)
  }
  if (held.length === 0) throw fail('denied', `no ${family}.${scope === 'network' ? 'network' : 'local or network'} grant is held by this origin`)
  const chosen = chooseBindGrant(held, port)
  if (chosen === undefined) throw fail('denied', 'the bind was not authorised')
  return chosen
}
