import { CID } from 'multiformats/cid'
import { referenceOfCid } from '../../../protocols/swarm/reference.js'
import type { ContentPointer, NameRecord } from '../../../protocols/resolution/records.js'

// A name's records as `NAMES_0_1` writes them: the contenthash as the name's default with the protocol it is of, and the text records the standard lists, each as the address a person
// reads. A record this build cannot spell, or that is only a link, is left out, and a contenthash whose kind the standard has no default type for is one of the listed records.

/** The most records an answer lists, the longest value of one and the longest protocol word, as the standard bounds them. */
const MAX_RECORDS = 16
const MAX_VALUE = 2048
const MAX_PROTOCOL = 32

/** The record types the standard lists besides `contentHash`. */
const LISTED = ['ipfs', 'bzz', 'arw', 'magnet', 'ethfs', 'web3', 'https', 'http', 'ddoc'] as const
type Listed = (typeof LISTED)[number]
const isListed = (type: string): type is Listed => (LISTED as readonly string[]).includes(type)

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

/** The protocols a name's default may be: the ones the standard's readers take a default of. A contenthash of another kind is a listed record of its own type. */
const DEFAULT_PROTOCOLS: ReadonlySet<string> = new Set(['ipfs', 'ipns', 'bzz', 'arw', 'web3'])

const fits = (value: string): boolean => value.length <= MAX_VALUE

export interface TextAnswer {
  readonly ownerDefault: { readonly type: string, readonly value: string } | null
  readonly records: ReadonlyArray<{ readonly type: Listed, readonly value: string }>
}

/** The answer for the records a resolution read: the contenthash as the default, the listed text records after it, and nothing this build cannot read. */
export function textAnswerOf (records: readonly NameRecord[]): TextAnswer {
  const defaultRecord = records.find((record) => record.type === 'contenthash')
  const asDefault = defaultRecord === undefined ? undefined : written(defaultRecord.pointer)
  const listed: Array<{ readonly type: Listed, readonly value: string }> = []
  const add = (type: Listed, value: string | undefined): void => {
    if (value !== undefined && fits(value) && listed.length < MAX_RECORDS) listed.push({ type, value })
  }
  // An EthFS contenthash is no default the standard names, so it is listed as the record it is.
  if (asDefault?.protocol === 'eth') add('ethfs', asDefault.value)
  for (const record of records) {
    if (isListed(record.type)) add(record.type, written(record.pointer)?.value)
  }
  const isDefault = asDefault !== undefined && DEFAULT_PROTOCOLS.has(asDefault.protocol) && fits(asDefault.value)
  return { ownerDefault: isDefault ? { type: asDefault.protocol.slice(0, MAX_PROTOCOL), value: asDefault.value } : null, records: listed }
}
