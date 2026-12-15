// Picks the grant that authorises one `listen` or `udpBind` (ADR-0034), for
// ./net-listen.ts and ./net-udp.ts: the two differ downstream of this and
// nowhere upstream of it.

import type { BindScope, Grant } from '../../contracts/index.js'
import type { GrantLedger } from '../grants/grant-ledger.js'
import { fail, noFreePort } from '../errors.js'
import { bindCapabilitiesFor, chooseBindGrant, isBindScope } from '../policy/bind-scope.js'
import type { BindFamily, ChosenBind } from '../policy/bind-scope.js'
import type { TakenPort } from '../policy/bind.js'
import type { CreateBrokerOptions } from '../broker-contracts.js'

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

/** The refusal of a bind the grant does not authorise, whatever the reason: a port it does not cover, or none of the kind held. A new call site that refuses a bind for the grant uses this and no words of its own. */
export const bindRefusal = (): ReturnType<typeof fail> => fail('denied', 'the bind was not authorised')

/**
 * The refusal of a bind that landed on a port held for another principal, which the adapter's bind loop skips as a taken one: the answer of a port a program on this machine listens
 * on (`noFreePort`, the adapters' own), never `bindRefusal`'s. A denied bind inside a range the caller holds could then only mean the port is held, so a caller with a wide range
 * could read which integrations are installed from it; this one is the same for a port held and for a port something else has taken.
 */
export const heldPortRefusal = (): ReturnType<typeof fail> => noFreePort('EADDRINUSE')

/**
 * The ports an adapter treats as taken for a bind by `key`: those held for another principal (`ownLoopbackPort`). The held set is read once, when the adapter asks first, and each
 * port it tries is answered from that read, for a check that has a `snapshot`; a bind that changes mid-pick is caught by the landing check, which reads live. A check with none is read
 * for each port. Nothing when no port is held for anyone, so a bind of one is as before.
 */
export function takenPorts (deps: Pick<CreateBrokerOptions, 'ownLoopbackPort'>, key: string): TakenPort | undefined {
  const held = deps.ownLoopbackPort
  if (held === undefined) return undefined
  const snapshotOf = held.snapshot
  if (snapshotOf === undefined) return (port) => held(port, key) === true
  let snapshot: ((port: number) => boolean) | undefined
  return (port) => (snapshot ??= snapshotOf(key))(port) === true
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
