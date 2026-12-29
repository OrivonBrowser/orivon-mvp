// The light client as the entries of a selection the ENS resolver's tests read through, with or without following the offchain lookups of the names it reads.
// The follow is the Helios package's own (`followingLookups`, the one implementation of it): an `eth_call` told to follow is followed to the gateway its contract names, every call of it
// pinned to one block, and the resolver itself never fetches a gateway.

import type { AnsweredBy } from '../../../../protocols/resolution/records.js'
import type { CcipRequest } from '../../../../protocols/resolution/eth-call.js'
import type { Eip1193Provider, EthNetEntry, EthNetSelection } from '../../../../protocols/resolution/eth-net-selection.js'
import { followingLookups } from '../../../helios/integration/lookup-following.js'

/** The light client as the evidence of a read names it: it proves every answer, whichever provider is behind it. */
export const HELIOS: AnsweredBy = { id: 'helios', provider: 'Helios', proven: true }

/** The light client as an entry of the selection: it proves every answer, whichever provider is behind it. */
export function heliosEntry (provider: Eip1193Provider): EthNetEntry {
  return { id: HELIOS.id, name: HELIOS.provider, proven: HELIOS.proven, provider }
}

/** The selection of a browser whose only Ethereum node is the light client. */
export function heliosOnly (provider: Eip1193Provider): EthNetSelection {
  const entry = heliosEntry(provider)
  return () => [entry]
}

/** The light client as an entry that follows an offchain lookup itself, as many as a call's `onLookup` allows. */
export function lightClientEntry (provider: Eip1193Provider, ccipRequest: CcipRequest): EthNetEntry {
  return { ...heliosEntry(followingLookups(provider, ccipRequest)), followsOffchain: 'whole-call' }
}

/** The selection whose only node is the light client that follows the lookups of the names it reads. */
export function lightClientOnly (provider: Eip1193Provider, ccipRequest: CcipRequest): EthNetSelection {
  const entry = lightClientEntry(provider, ccipRequest)
  return () => [entry]
}
