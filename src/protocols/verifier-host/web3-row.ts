// The Web3 row of the load order: a name whose record is a contract (`web3`) is read by the integration that serves `web3://` addresses, called with the
// record's own authority, and its page is served at the name's own origin. The name is not looked up again: the walk proved the record, so the integration is
// asked about the contract and nothing else. The bytes are the integration's word, so the row serves only a read that names the record's own contract, twice:
// in the spelling it gives the address and in the identity of the mount. Nothing here knows whether the integration is built in or installed.

import type { SchemeClaim } from '../scheme-claims.js'
import { firstStep } from '../resolution/pointer-chain.js'
import type { DataGatherer, MountedSite } from '../resolution/providers.js'
import { isContractIdentity, isContractSpelling, MAINNET_CHAIN } from '../resolution/contract-identity.js'
import { ResolutionError } from '../resolution/records.js'
import type { NameRecord } from '../resolution/records.js'
import { integrationLabel } from '../scheme-claims.js'
import type { LoadSource } from '../protocol.js'
import { ROW_SCHEME } from '../resolution/load-order.js'
import { NoIntegrationNow } from './scheme-answerer.js'
import type { SchemeAnswerer } from './scheme-answerer.js'
import { schemeSourceOf } from './provenance-limits.js'
import type { SchemeMounter } from './serve/scheme-mount.js'

const WEB3_ROW = 'web3'
const WEB3_SCHEME = ROW_SCHEME[WEB3_ROW]

/** What the row asks, which the host binds once the scheme's claims and the answerer exist. */
export interface Web3Reads extends SchemeMounter {
  /** The claim of `scheme` now, with the handle of the row that answers it. */
  readonly claimOf: (scheme: string) => SchemeClaim | undefined
  readonly canonical: SchemeAnswerer['canonical']
}

interface Contract {
  readonly record: NameRecord
  readonly address: string
  readonly chain: string
}

/** The first record of `records` that names a contract. */
function contractOf (records: readonly NameRecord[]): Contract | undefined {
  for (const record of records) if (record.pointer.kind === 'web3') return { record, address: record.pointer.address, chain: record.pointer.chain }
  return undefined
}

/** The integration's own words for an address it will not read, given as the integration's under its name, as the error of a record this build cannot load: another chain is not a failure of the contract. */
function saidBy (error: unknown, label: string): unknown {
  return error instanceof ResolutionError && error.failure === 'invalid-name' ? new ResolutionError('unsupported', `${label} says: ${error.said ?? error.message}`) : error
}

/** The reads of a host with no integration bound to them yet: no claim, so the row says no integration is on. */
export const NO_WEB3_READS: Web3Reads = {
  claimOf: () => undefined,
  canonical: async () => { throw new NoIntegrationNow(WEB3_SCHEME) },
  mount: async () => { throw new NoIntegrationNow(WEB3_SCHEME) }
}

export function createWeb3Gatherer (reads: () => Web3Reads): DataGatherer {
  return {
    id: WEB3_ROW,
    supports: (records) => contractOf(records) !== undefined,
    async mount (name, records, signal, partition, hints): Promise<MountedSite> {
      const named = contractOf(records)
      if (named === undefined) throw new ResolutionError('unsupported', `no record of ${name} names a contract`)
      const { record, address, chain } = named
      const via = reads()
      const claim = via.claimOf(WEB3_SCHEME)
      if (claim === undefined) throw new NoIntegrationNow(WEB3_SCHEME)
      const label = integrationLabel(claim.by)
      hints?.report?.(`Asking ${label} to read the contract`)
      // The chain goes as the record wrote it: the integration says which it reads, and its refusal is what the person is told, under its name.
      const spelled = await via.canonical(WEB3_SCHEME, `${address}:${chain}`, signal, undefined, partition).catch((error: unknown) => { throw saidBy(error, label) })
      if (!isContractSpelling(spelled, address, chain)) throw new ResolutionError('unverifiable', `${label} named a contract other than the one ${name} names`, true)
      if (chain !== MAINNET_CHAIN) throw new ResolutionError('unsupported', `this build opens only contracts on Ethereum mainnet, and ${name} names one on ${chain}`)
      const site = await via.mount(WEB3_SCHEME, spelled, partition, signal, undefined)
      const identity = site.root !== undefined && 'identity' in site.root ? site.root.identity : undefined
      if (identity === undefined) throw new ResolutionError('unverifiable', `${label} did not say which contract it read`, true)
      if (!isContractIdentity(identity, address)) throw new ResolutionError('unverifiable', `${label} read a contract other than the one ${name} names`, true)
      return { ...site, pointers: [firstStep(name, record)], servedFrom: { via: { ...schemeSourceOf(claim.by), spelling: spelled } } }
    }
  }
}

/** The row, as a protocol offers it: its pages are the integration's, so a name it loads is shown under the scheme that integration serves. */
export function web3Row (reads: () => Web3Reads): LoadSource {
  return { row: WEB3_ROW, gatherer: createWeb3Gatherer(reads), scheme: WEB3_SCHEME }
}
