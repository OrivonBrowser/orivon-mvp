// Picks the grant that authorises one `listen` or `udpBind` (ADR-0034), for
// ./net-listen.ts and ./net-udp.ts: the two differ downstream of this and
// nowhere upstream of it.

import type { BindScope, Grant, IpFamily } from '../../contracts/index.js'
import type { GrantLedger } from '../grants/grant-ledger.js'
import { fail, noFreePort } from '../errors.js'
import { bindCapabilitiesFor, chooseBindGrant, isBindScope, isIpFamily } from '../policy/bind-scope.js'
import type { BindFamily, ChosenBind } from '../policy/bind-scope.js'
import type { TakenPort } from '../policy/bind.js'
import { ofSamePackage } from '../policy/own-loopback.js'
import type { CreateBrokerOptions } from '../broker-contracts.js'
import type { BindHeldPort } from '../broker-options.js'
import type { ListenerRegistry } from './listener-registry.js'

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
 * IPv4 with no address, which they take as their default, else the family and `ownsIpv4`, the
 * scope at which the origin itself holds a port on IPv4.
 */
export function familyArgument (family: IpFamily, ownsIpv4: (port: number) => BindScope | undefined, address?: string): [family?: IpFamily, ownsIpv4?: (port: number) => BindScope | undefined, address?: string] {
  if (address !== undefined) return [family, ownsIpv4, address]
  return family === 'ipv4' ? [] : [family, ownsIpv4]
}

/** The refusal of a bind the grant does not authorise, whatever the reason: a port it does not cover, or none of the kind held. A new call site that refuses a bind for the grant uses this and no words of its own. */
export const bindRefusal = (): ReturnType<typeof fail> => fail('denied', 'the bind was not authorised')

/**
 * The refusal of a bind that landed on a port taken for another principal, which the adapter's bind loop skips as a taken one: the answer of a port a program on this machine listens
 * on (`noFreePort`, the adapters' own), never `bindRefusal`'s. A denied bind inside a range the caller holds could then only mean the port is taken, so a caller with a wide range
 * could read which listeners run from it; this one is the same for a port taken and for a port something else has taken.
 */
export const heldPortRefusal = (): ReturnType<typeof fail> => noFreePort('EADDRINUSE')

/** What a bind reads of `ownLoopbackPort`: its `forBind`, or the check itself when it has none (a check that tells a bind from a dial by nothing). Nothing when no port is held for anyone. */
export function bindCheckOf (deps: Pick<CreateBrokerOptions, 'ownLoopbackPort'>): BindHeldPort | undefined {
  const held = deps.ownLoopbackPort
  return held === undefined ? undefined : held.forBind ?? held
}

/**
 * The ports the listeners of other principals hold now in `listeners`, the record of the kind bound (TCP listeners at either scope and plain or secure, or UDP sockets): those of every holder but `key` and the integrations of its package (same origin), which
 * the broker's own record of listeners knows. The system refuses a port a listener holds on the same address, but a listener on the other address family, or on another interface
 * of the same port, can sit beside it, so a port another principal listens on is taken here whatever the system says. A dial of `key` to a port its declaration lists reads it too
 * (`Broker.app.listenedByOthersSync`).
 */
export function listenedByOthers (listeners: ListenerRegistry, key: string): ReadonlySet<number> {
  return listeners.portsOf((origin) => origin !== key && !ofSamePackage(origin, key))
}

/**
 * The ports an adapter treats as taken for a bind by `key`: the loopback listeners Orivon runs and the port kept closed (`ownLoopbackPort`), and the ports a listener of another principal
 * really holds at this moment (the broker's record of listeners). A port an integration's declaration lists, and nothing has opened, is taken by none of these: a declaration holds nothing for a bind.
 * The sets are read once, when the adapter asks first, and each port it tries is answered from that read, for a check that has a `snapshot`; a bind that changes mid-pick is caught by `landedOnTaken`,
 * which reads live. A check with no `snapshot` is read for each port. Nothing when no check is given and no other principal listens: the adapter is given no list.
 * `leaving` is the record of the ports connections leave from (./chosen-endpoint.ts), for a TCP bind: the system may let a listener sit beside such a connection.
 */
export function takenPorts (deps: Pick<CreateBrokerOptions, 'ownLoopbackPort'>, listeners: ListenerRegistry, key: string, leaving?: ListenerRegistry): TakenPort | undefined {
  const held = bindCheckOf(deps)
  const heldByOthers = (): ReadonlySet<number> => new Set([...listenedByOthers(listeners, key), ...(leaving === undefined ? [] : listenedByOthers(leaving, key))])
  if (held === undefined && heldByOthers().size === 0) return undefined
  let others: ReadonlySet<number> | undefined
  let own: ((port: number) => boolean) | undefined
  return (port) => {
    if ((others ??= heldByOthers()).has(port)) return true
    if (held === undefined) return false
    if (held.snapshot === undefined) return held(port, key) === true
    return (own ??= held.snapshot(key))(port) === true
  }
}

/** `taken`, and the ports of `more` as well. */
export function takenAsWell (taken: TakenPort | undefined, more: ReadonlySet<number>): TakenPort | undefined {
  return more.size === 0 ? taken : (port) => more.has(port) || taken?.(port) === true
}

/** Whether a bind by `key` landed on a port taken for it, read live: a port Orivon's own listeners or the closed port hold, or another principal's listener holds. The landing check of `takenPorts`. */
export function landedOnTaken (deps: Pick<CreateBrokerOptions, 'ownLoopbackPort'>, listeners: ListenerRegistry, port: number, key: string, leaving?: ListenerRegistry): boolean {
  return bindCheckOf(deps)?.(port, key) === true || listenedByOthers(listeners, key).has(port) || (leaving !== undefined && listenedByOthers(leaving, key).has(port))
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
  if (chosen === undefined) throw bindRefusal()
  return chosen
}
