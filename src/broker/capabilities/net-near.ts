// The broker's answer to "is this address this computer's, or a neighbour's" (../policy/local-addresses.ts),
// over the cards as the system lists them now.
import { onThisNetwork } from '../policy/local-addresses.js'
import type { NearAddress } from '../policy/local-addresses.js'
import type { CreateBrokerOptions } from '../broker-contracts.js'

/** How long one reading of the cards is used: a datagram is checked each time it is sent, and reading them is a system call. */
const CARDS_KEPT_MS = 1_000

export function createNearAddresses (deps: Pick<CreateBrokerOptions, 'interfaces'>, now: () => number = Date.now): NearAddress {
  let known: { readonly at: number, readonly near: NearAddress } | undefined
  return (address) => {
    const at = now()
    if (known === undefined || Math.abs(at - known.at) >= CARDS_KEPT_MS) known = { at, near: onThisNetwork(deps.interfaces?.() ?? {}) }
    return known.near(address)
  }
}
