// The address an integration is asked about for a record that names one, in the vocabulary of the records the browser defines: how it is written, and the two checks a
// row makes of the integration's answer, that it spelled the address the record names and that the page it read says it read that address. Plain functions over a record,
// so the row that loads such a record knows nothing of any integration. Which scheme the address belongs to is not here: it is the one of the integration that declared the
// row (`LoadRowDeclaration`), which the row is told.

import { checkReport, recordIdentity } from '../../standards/record-identity.js'
import { isContractIdentity, isContractSpelling } from './contract-identity.js'
import type { ContentPointer, NameRecord } from './records.js'
import { recordTypeOf } from './walk.js'

export interface RecordAddress {
  /** The address as the scheme writes it, which the integration is asked to spell. */
  readonly written: string
  /** What the address names, for a sentence: "the contract". */
  readonly noun: string
  /** Whether `spelling`, what the integration called the address, is the address the record names. */
  readonly spelledAs: (spelling: string) => boolean
  /** Whether `identity`, what the integration reports of what it read, is the one the address names. */
  readonly identifies: (identity: string) => boolean
}

/**
 * A pointer that names content by an id of its own. The integration is asked for the id as the record writes it. What a mount reports is judged as every source's report of that record type
 * is (`checkReport`): a record that fixes the identity (a content id) is read only as that identity.
 */
function idAddress (record: Pick<NameRecord, 'type' | 'pointer'>, pointer: ContentPointer, id: string): RecordAddress {
  const type = recordTypeOf(record) ?? record.type
  const fixed = recordIdentity(pointer) !== undefined
  return {
    written: id,
    noun: 'content',
    spelledAs: (spelling) => spelling === id,
    identifies: (identity) => {
      const check = checkReport(type, record, { identity })
      return check.ok && (!fixed || check.fixed)
    }
  }
}

/** The address `record` names, when its pointer is one an integration may be asked to read: a contract, content by an id, or a file named by its own pointer. */
export function recordAddressOf (record: Pick<NameRecord, 'type' | 'pointer'>): RecordAddress | undefined {
  const { pointer } = record
  if ('cid' in pointer) return idAddress(record, pointer, pointer.cid)
  if (pointer.kind === 'web3') {
    const { address, chain } = pointer
    return {
      written: `${address}:${chain}`,
      noun: 'contract',
      spelledAs: (spelling) => isContractSpelling(spelling, address, chain),
      identifies: (identity) => isContractIdentity(identity, address)
    }
  }
  if (!('pointer' in pointer)) return undefined
  // A file's address is its pointer, written as the scheme writes it; what a read reports of itself is the record's type (a contenthash takes the type of what it points at) and the pointer without its `0x`.
  const file = pointer.pointer
  const identity = `${recordTypeOf(record) ?? record.type}:${file.slice(2)}`
  return { written: file, noun: 'file', spelledAs: (spelling) => spelling === file, identifies: (reported) => reported === identity }
}
