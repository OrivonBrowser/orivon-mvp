// A name's records for a page's code (`NAMES_0_1.resolve`): the name's resolver and its records, read as a load of the name reads
// them, written as the addresses a person reads. The answer is records and where they came from; no Ethereum call a page chooses
// can pass through here, because the only thing asked of Ethereum is the name's own resolution.

import { CID } from 'multiformats/cid'
import { MAX_ADDRESS_NAME } from '../address.js'
import { OFFCHAIN_NOT_FOLLOWED } from '../resolution/offchain-words.js'
import type { ProtocolRegistry } from '../registry.js'
import { ResolutionError } from '../resolution/records.js'
import type { ContentPointer, NameRecord, Provenance } from '../resolution/records.js'
import { referenceOfCid } from '../swarm/reference.js'
import { LISTED_RECORD_TYPES, MAX_ANSWERED_BY, MAX_NAME_PROTOCOL, MAX_NAME_RECORD_VALUE, MAX_NAME_RECORDS, clipMessage } from './protocol.js'
import type { CodeReply, HostRequest, ListedRecordType, NameRecordsAnswer } from './protocol.js'

type NameRecordsRequest = Extract<HostRequest, { kind: 'name-records' }>

const isListed = (type: string): type is ListedRecordType => (LISTED_RECORD_TYPES as readonly string[]).includes(type)

/** Who answers a name that has no record: no node is named, and nothing about the absence is vouched for. */
const NO_SOURCE: NameRecordsAnswer['provenance'] = { by: 'Orivon', proven: false }

const refuse = (reason: string): CodeReply<never> => ({ ok: false, failure: 'refused', reason })

/** A pointer as an address is written, with the protocol it is of; undefined for one this build cannot read or that is only a link. */
function written (pointer: ContentPointer): { readonly protocol: string, readonly value: string } | undefined {
  switch (pointer.kind) {
    case 'ipfs': return { protocol: 'ipfs', value: `ipfs://${pointer.cid}` }
    case 'ipns-key': return { protocol: 'ipns', value: `ipns://${pointer.key}` }
    case 'dnslink': return { protocol: 'ipns', value: `ipns://${pointer.domain}` }
    case 'swarm': {
      try {
        const reference = referenceOfCid(CID.parse(pointer.cid))
        return reference === undefined ? undefined : { protocol: 'bzz', value: `bzz://${reference}` }
      } catch {
        return undefined
      }
    }
    case 'arweave': return { protocol: 'arw', value: `ar://${pointer.id}` }
    case 'magnet': return { protocol: 'magnet', value: pointer.version === 1 ? `magnet:?xt=urn:btih:${pointer.infohash}` : `magnet:?xt=urn:btmh:1220${pointer.infohash}` }
    case 'ethfs': return { protocol: 'eth', value: `eth://${pointer.pointer}` }
    case 'web3': return { protocol: 'web3', value: pointer.chain === 'eth' ? `web3://${pointer.address}` : `web3://${pointer.address}:${pointer.chain}` }
    case 'url': return { protocol: pointer.scheme, value: pointer.url }
    case 'ddoc-root': return { protocol: 'ddoc', value: pointer.bundleHash }
    case 'link': case 'unsupported': return undefined
  }
}

const fits = (value: string): boolean => value.length <= MAX_NAME_RECORD_VALUE

/** The source a record's provenance names, and whether it proved the record: an installed resolver's word is carried as it gave it, and what only a test build or DNS says is unproven. */
export function sourceOf (provenance: Provenance): NameRecordsAnswer['provenance'] {
  switch (provenance.via) {
    case 'chain': return { by: provenance.answeredBy.provider.slice(0, MAX_ANSWERED_BY), proven: provenance.answeredBy.proven, block: provenance.block }
    case 'dns': return { by: 'DNS', proven: false }
    case 'fixture': return { by: 'fixture', proven: provenance.proven === true }
    case 'integration': return { by: provenance.provider.slice(0, MAX_ANSWERED_BY), proven: provenance.proven, ...(provenance.block !== undefined && { block: provenance.block }) }
    case 'address': return { by: 'the address', proven: true }
  }
}

/** The weakest of the records' sources: proven only if every one is, at the oldest block any was read at. */
function weakestSource (records: readonly NameRecord[]): NameRecordsAnswer['provenance'] {
  const sources = records.map((record) => sourceOf(record.provenance))
  const first = sources[0]
  if (first === undefined) return NO_SOURCE
  const blocks = sources.map((source) => source.block)
  const block = blocks.every((read): read is number => read !== undefined) ? Math.min(...blocks) : undefined
  return { by: first.by, proven: sources.every((source) => source.proven), ...(block !== undefined && { block }) }
}

/** The answer for records a resolver gave: the contenthash as the default, the listed text records after it, and nothing this build cannot read. */
export function answerOfRecords (records: readonly NameRecord[]): NameRecordsAnswer {
  const defaultRecord = records.find((record) => record.type === 'contenthash')
  const asDefault = defaultRecord === undefined ? undefined : written(defaultRecord.pointer)
  const listed: Array<{ readonly type: ListedRecordType, readonly value: string }> = []
  for (const record of records) {
    if (!isListed(record.type)) continue
    const value = written(record.pointer)?.value
    if (value !== undefined && fits(value) && listed.length < MAX_NAME_RECORDS) listed.push({ type: record.type, value })
  }
  return {
    ownerDefault: asDefault === undefined || !fits(asDefault.value) ? null : { type: asDefault.protocol.slice(0, MAX_NAME_PROTOCOL), value: asDefault.value },
    records: listed,
    provenance: weakestSource(records)
  }
}

/** What an error of the resolution means to the asker: a name that cannot be one is refused, a lie is `unverifiable`, anything else is no answer. */
function failed (error: unknown): CodeReply<never> {
  const message = error instanceof Error ? error.message : String(error)
  const failure = error instanceof ResolutionError && error.failure === 'invalid-name' ? 'refused' : error instanceof ResolutionError && error.failure === 'unverifiable' ? 'unverifiable' : 'unavailable'
  // The refusal to follow an offchain lookup is told in its own words alone: the resolution's message around them names the name asked for.
  return { ok: false, failure, reason: failure === 'unavailable' && message.includes(OFFCHAIN_NOT_FOLLOWED) ? OFFCHAIN_NOT_FOLLOWED : clipMessage(message) }
}

/**
 * Resolves `request.name` through `registry` (the direct route's, or the tunnel's the page's site travels) and answers its records. A
 * name nobody has records for answers none: that is an answer, not a failure. `cancelled` ends the resolution as far as it can be.
 * `ccipRead` false follows no offchain lookup; a request that carries it as anything else is refused, never read as the default.
 */
export async function nameRecords (request: NameRecordsRequest, registry: Pick<ProtocolRegistry, 'addresses' | 'resolve'>, cancelled?: AbortSignal): Promise<CodeReply<NameRecordsAnswer>> {
  const ccipRead: unknown = request.ccipRead
  if (ccipRead !== undefined && ccipRead !== false) return refuse('a lookup of a name may only be told to follow no offchain lookup')
  const served = request.name.length > MAX_ADDRESS_NAME ? undefined : registry.addresses.servedName(request.name)
  if (served === undefined || !served.namespace.startsWith('.')) return refuse('that is not a name this build resolves')
  try {
    const resolved = await registry.resolve(request.name, cancelled, undefined, ccipRead === false ? { ccipRead } : undefined)
    return { ok: true, ...answerOfRecords(resolved.records) }
  } catch (error) {
    if (error instanceof ResolutionError && error.failure === 'not-found') return { ok: true, ...answerOfRecords([]) }
    return failed(error)
  }
}
