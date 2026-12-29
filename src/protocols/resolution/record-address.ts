// The address an integration is asked about for a record that names one, in the vocabulary of the records the browser defines: how it is written, and the two checks a
// row makes of the integration's answer, that it spelled the address the record names and that the page it read says it read that address. Plain functions over a record,
// so the row that loads such a record knows nothing of any integration. Which scheme the address belongs to is not here: it is the one of the integration that declared the
// row (`LoadRowDeclaration`), which the row is told.

import { readText } from '../../standards/record-reading.js'
import { checkReport, recordIdentity } from '../../standards/record-identity.js'
import { recordTypeDefinition } from '../../standards/record-types/index.js'
import { isContractIdentity, isContractSpelling } from './contract-identity.js'
import { TEXT_RECORD_TYPES } from './record-keys.js'
import type { ContentPointer, NameRecord, PointerStep, RecordType } from './records.js'
import { recordTypeOf } from './walk.js'

type DnslinkStep = Extract<PointerStep, { step: 'dnslink' }>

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

/** The id a DNS name's published value names: what follows its namespace (`/<namespace>/<id>`), when it is nothing more. */
function publishedId (value: string): string | undefined {
  const id = /^\/[a-z]+\/([^/\s]+)$/.exec(value)?.[1]
  return id === undefined || id === '' ? undefined : id
}

/**
 * The DNS name `record` leaves for the browser to look up: its pointer names a DNS name and no value has been read for it yet. The lookup is the browser's, never
 * an integration's, which is handed the value it found (a pointer with a `target`).
 */
export function dnsNameOf (record: Pick<NameRecord, 'pointer'>): string | undefined {
  const { pointer } = record
  return pointer.kind === 'dnslink' && pointer.target === undefined ? pointer.domain : undefined
}

/**
 * What the value a DNS name published (`target`, read by the browser) names, in the pointer a record of `type` would hold for it: a content id in its canonical form, whatever form the
 * value wrote it in. Undefined for a pointer that holds no value, and for a value that names nothing a record of `type` can.
 */
export function publishedPointerOf (type: RecordType, pointer: ContentPointer): ContentPointer | undefined {
  if (pointer.kind !== 'dnslink' || pointer.target === undefined) return undefined
  const textType = TEXT_RECORD_TYPES.find((known) => known === type)
  return textType === undefined ? undefined : readText(textType, pointer.target)
}

/**
 * A record's pointer as a report of what a source loaded for it is judged: a DNS name whose value the browser read itself (the `dnslink` hops of the load, which no source
 * followed) names the content the last value names outright, as a record of that content does, and those hops are then no choice of the source's. `followed` comes back without
 * them, so the one rule judges both (`standards/record-identity.ts`). Any other pointer, and any hop a source reported it followed, is judged as it was.
 */
export function readPointerOf (type: RecordType, pointer: ContentPointer, followed: readonly PointerStep[]): { readonly pointer: ContentPointer, readonly followed: readonly PointerStep[] } {
  let at = pointer
  let rest = followed
  while (at.kind === 'dnslink') {
    const domain = at.domain
    const read = rest.find((step): step is DnslinkStep => step.step === 'dnslink' && step.viaSource === undefined && step.domain === domain)
    const named = read === undefined ? undefined : publishedPointerOf(type, { kind: 'dnslink', type: at.type, domain, target: read.target })
    if (named === undefined) break
    rest = rest.filter((step) => step !== read)
    at = named
  }
  return { pointer: at, followed: rest }
}

/**
 * A pointer that names content by an id of its own, by a key whose latest value an integration reads, or by a DNS name's published value. The integration is asked for
 * the id as the record writes it. What a mount reports is judged as every source's report of that record type is (`checkReport`): a record that fixes the identity
 * (a content id) is read only as that identity, and one that names a key or a DNS name fixes none, so the report need only be one the type allows.
 */
function idAddress (record: Pick<NameRecord, 'type' | 'pointer'>, pointer: ContentPointer, id: string, exact: boolean): RecordAddress {
  const type = recordTypeOf(record) ?? record.type
  const judged = publishedPointerOf(type, pointer) ?? pointer
  const fixed = recordIdentity(judged) !== undefined
  return {
    written: id,
    noun: 'content',
    // A value a DNS name publishes may be written in a form the integration spells another way: only the integration's mount is checked, against the type's own forms.
    spelledAs: (spelling) => exact ? spelling === id : spelling !== '',
    identifies: (identity) => {
      const check = checkReport(type, { pointer: judged }, { identity })
      return check.ok && (!fixed || check.fixed)
    }
  }
}

/** The part of an identity after its form's prefix: the value as the type's spelling writes the content id. */
const valueOfIdentity = (identity: string): string => identity.slice(identity.indexOf(':') + 1)

/**
 * The address of content `pointer` names: its identity's value, the one the integration is asked to spell. A type whose content is a file named by its own pointer (`file-pointer`) is
 * asked for the file as the pointer writes it (with its `0x`), and what a read reports of itself is that identity exactly; a type whose content is a hash a link names (`info-hash`)
 * has no address an integration is asked about, since its two hashes are told apart by the identity's own form.
 */
function contentAddress (record: Pick<NameRecord, 'type' | 'pointer'>, pointer: Extract<ContentPointer, { kind: 'content' }>): RecordAddress | undefined {
  const spelling = recordTypeDefinition(pointer.type)?.content?.spelling
  if (spelling === undefined || spelling === 'info-hash') return undefined
  const value = valueOfIdentity(pointer.identity)
  if (spelling !== 'file-pointer') return idAddress(record, pointer, value, true)
  // A file's address is its pointer, written as the scheme writes it; what a read reports of itself is the record's type and the pointer without its `0x`.
  const file = `0x${value}`
  return { written: file, noun: 'file', spelledAs: (spelled) => spelled === file, identifies: (reported) => reported === pointer.identity }
}

/** The address `record` names, when its pointer is one an integration may be asked to read: a contract, content by an id or a key, a DNS name's published value, or a file named by its own pointer. */
export function recordAddressOf (record: Pick<NameRecord, 'type' | 'pointer'>): RecordAddress | undefined {
  const { pointer } = record
  if (pointer.kind === 'content') return contentAddress(record, pointer)
  if (pointer.kind === 'key') return idAddress(record, pointer, pointer.key, true)
  if (pointer.kind === 'dnslink') {
    const id = pointer.target === undefined ? undefined : publishedId(pointer.target)
    return id === undefined ? undefined : idAddress(record, pointer, id, false)
  }
  if (pointer.kind === 'web3') {
    const { address, chain } = pointer
    return {
      written: `${address}:${chain}`,
      noun: 'contract',
      spelledAs: (spelling) => isContractSpelling(spelling, address, chain),
      identifies: (identity) => isContractIdentity(identity, address)
    }
  }
  return undefined
}
