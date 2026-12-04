// The address an integration is asked about for a record that names one, in the vocabulary of the records the browser defines: which scheme the address belongs
// to, how it is written for that scheme, and the two checks a row makes of the integration's answer, that it spelled the address the record names and that the
// page it read says it read that address. Plain functions over a record, so the row that loads such a record knows nothing of any integration.

import { isContractIdentity, isContractSpelling, MAINNET_CHAIN } from './contract-identity.js'
import type { NameRecord } from './records.js'

/** The scheme whose addresses a record type's records name, for a record type whose records are addresses of a scheme an integration may serve. */
export const SCHEME_OF_RECORD: Readonly<Record<string, string>> = { web3: 'web3', ethfs: 'eth' }

export interface RecordAddress {
  /** The scheme the record's address belongs to. */
  readonly scheme: string
  /** The address as the scheme writes it, which the integration is asked to spell. */
  readonly written: string
  /** What the address names, for a sentence: "the contract". */
  readonly noun: string
  /** Whether `spelling`, what the integration called the address, is the address the record names. */
  readonly spelledAs: (spelling: string) => boolean
  /** Whether `identity`, what the integration reports of what it read, is the one the address names. */
  readonly identifies: (identity: string) => boolean
  /** Why this build does not read the address, when it never will: said before the integration is asked to read it. */
  readonly refusal?: string
}

/** The file an EthFS record names: its address is the File's pointer, written as an `eth://` address writes it, and what a read reports of itself is `ethfs:` and the pointer without its `0x`. */
function fileAddress (pointer: string): RecordAddress {
  const identity = `ethfs:${pointer.slice(2)}`
  return { scheme: SCHEME_OF_RECORD['ethfs'] as string, written: pointer, noun: 'file', spelledAs: (spelling) => spelling === pointer, identifies: (reported) => reported === identity }
}

/** The address `record` names, when its pointer is an address of a scheme an integration may serve. */
export function recordAddressOf (record: Pick<NameRecord, 'pointer'>): RecordAddress | undefined {
  const { pointer } = record
  if (pointer.kind === 'ethfs') return fileAddress(pointer.pointer)
  if (pointer.kind !== 'web3') return undefined
  const { address, chain } = pointer
  return {
    scheme: SCHEME_OF_RECORD['web3'] as string,
    written: `${address}:${chain}`,
    noun: 'contract',
    spelledAs: (spelling) => isContractSpelling(spelling, address, chain),
    identifies: (identity) => isContractIdentity(identity, address),
    ...(chain === MAINNET_CHAIN ? {} : { refusal: `this build verifies contracts on one chain only, and the record names one on ${chain}` })
  }
}
