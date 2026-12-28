import { CID } from 'multiformats/cid'
import * as Digest from 'multiformats/hashes/digest'
import { hexToBytes } from 'viem'
import { contentOf, readText, writtenOf } from '../../../standards/record-reading.js'
import type { AnsweredBy, ContentPointer, NameRecord } from '../../../protocols/resolution/records.js'
import { CHILD_CONTENT, CONTRACT_KEY, OG_CONTENT_KEY, OG_FORWARD, REGISTRY_CONTENT, TEXT_KEYS } from './pins.js'

// What a `.og` name's counted records become on this build: one `contenthash` record each, in the fixed order of the 2022 keys, then the
// registry's own `content` slot (or a sub-name's registrar content), then the OG Resolver's `contentHash` and forward; no record twice. A record whose content this build loads (IPFS, IPNS, DNSLink, Swarm) is a pointer; one it does not
// (Arweave, a magnet link, EthFS, a web address, a DDOC bundle, a contract's web3:// site) is an `unsupported` pointer naming its
// protocol, so a name with only such a record says so, and a name with an IPFS record opens that one. A value that is not a
// well-formed address of its kind is no record. Every value is read again by the gatherer that loads it: nothing here is trusted.

/** The node this package's records are said to be read from: the one of the person's order whose answers it asks for with proof (`proof: 'only'`), so it proves every answer it gives. */
export const ANSWERING_NODE: AnsweredBy = { id: 'og-proven-node', provider: 'Ethereum node', proven: true }

/** The longest value read: the registry stores any length, and a longer one is no address. */
export const MAX_VALUE = 2048

const NOT_VISIBLE_ASCII = /[^\x21-\x7e]/
const HEX_64 = /^[0-9a-fA-F]{64}$/
/** A reference to encrypted content: the chunk's address and the key to decrypt it. */
const HEX_128 = /^[0-9a-fA-F]{128}$/
const ARWEAVE_ID = /^[A-Za-z0-9_-]{43}$/
const BUNDLE_HASH = /^sha256:[0-9a-f]{64}$/
const ETHFS_ADDRESS = /^eth:\/\/0x[0-9a-fA-F]{40}$/
const CONTRACT_ADDRESS = /^(?:web3:\/\/)?(?:0x)?[0-9a-fA-F]{40}(?::1)?$/
const SLOT = /^0x[0-9a-fA-F]{64}$/
const SHA2_256 = 0x12
const DAG_PB = 0x70
/** The record types of the `ipfs` and `bzz` keys: the standard's codec reads each address in the spellings its data gives. */
const IPFS = 'ipfs'
const BZZ = 'bzz'

/**
 * What follows `prefix` or `slashed` in `value`, or the whole value when it carries neither, without one trailing slash
 * (`ipfs://<cid>/` is the address `ipfs://<cid>` names); a path, query or fragment gives nothing.
 */
function rootOf (value: string, prefix: string, slashed?: string): string | null {
  let rest = value
  if (value.startsWith(prefix)) rest = value.slice(prefix.length)
  else if (slashed !== undefined && value.startsWith(slashed)) rest = value.slice(slashed.length)
  if (rest.endsWith('/')) rest = rest.slice(0, -1)
  return rest === '' || /[/?#]/.test(rest) ? null : rest
}

function webAddress (scheme: 'https' | 'http', value: string): boolean {
  if (!value.startsWith(`${scheme}://`) || /[?#\\]/.test(value)) return false
  const authority = value.slice(scheme.length + 3).split('/')[0] ?? ''
  if (authority === '' || authority.includes('@')) return false
  try {
    const url = new URL(value)
    return url.protocol === `${scheme}:` && url.hostname !== '' && url.username === '' && url.password === ''
  } catch {
    return false
  }
}

/** The IPFS side of the `content.ipfs` key: a CID, an IPNS key or a DNSLink name, in any of the forms an address takes. */
function ipfsPointer (value: string): ContentPointer | null {
  const isIpns = value.startsWith('ipns://') || value.startsWith('/ipns/')
  const name = isIpns ? rootOf(value, 'ipns://', '/ipns/') : rootOf(value, 'ipfs://', '/ipfs/')
  if (name === null) return null
  return readText(IPFS, `${isIpns ? 'ipns' : 'ipfs'}://${name}`) ?? null
}

/** The identity of the content a pointer of the `ipfs` type names, or undefined for any other pointer: a key, a DNS name or content of another type. */
function ipfsIdentityOf (pointer: ContentPointer): string | undefined {
  return pointer.kind === 'content' && pointer.type === IPFS ? pointer.identity : undefined
}

/** The pointer of a text record `value` of a listed `type`, or null when it is not a well-formed one. */
export function pointerOf (type: string, value: string): ContentPointer | null {
  if (value === '' || value.length > MAX_VALUE || NOT_VISIBLE_ASCII.test(value)) return null
  switch (type) {
    case 'ipfs': return ipfsPointer(value)
    case 'bzz': {
      const reference = rootOf(value, 'bzz://')
      if (reference === null) return null
      if (HEX_128.test(reference)) return { kind: 'unsupported', protocol: 'bzz-encrypted' }
      return HEX_64.test(reference) ? contentOf(BZZ, reference) ?? null : null
    }
    case 'arw': {
      const id = rootOf(value, 'ar://')
      return id !== null && ARWEAVE_ID.test(id) ? { kind: 'unsupported', protocol: 'arweave' } : null
    }
    case 'magnet': return /^magnet:\?(?:.*&)?xt=urn:bt[im]h:/i.test(value) ? { kind: 'unsupported', protocol: 'magnet' } : null
    case 'ethfs': return ETHFS_ADDRESS.test(value) ? { kind: 'unsupported', protocol: 'ethfs' } : null
    case 'https': case 'http': return webAddress(type, value) ? { kind: 'unsupported', protocol: type } : null
    case 'ddoc': return BUNDLE_HASH.test(value) ? { kind: 'unsupported', protocol: 'ddoc' } : null
    case 'web3': return CONTRACT_ADDRESS.test(value) ? { kind: 'unsupported', protocol: 'web3' } : null
    default: return null
  }
}

/**
 * The pointer the registry's `content` slot stands for: its 32 bytes read as the sha2-256 digest of a dag-pb node, which is how the names that
 * use the slot write it (a directory or file added to IPFS). The slot holds no type, so this is the one reading: a value that is anything else
 * names a file no one serves and fails to load; it can never open another site.
 */
export function slotPointer (value: string): ContentPointer | null {
  return SLOT.test(value) ? contentOf(IPFS, CID.createV1(DAG_PB, Digest.create(SHA2_256, hexToBytes(value as `0x${string}`))).toString()) ?? null : null
}

/** A CID in an HTTPS gateway address: `https://<cid>.ipfs.<host>/`, or `https://<host>/ipfs/<cid>`; the host is never kept. */
const SUBDOMAIN_GATEWAY = /^https:\/\/([A-Za-z0-9]+)\.ipfs\.[^/?#@\\]+\/?$/
const PATH_GATEWAY = /^https:\/\/[^/?#@\\]+\/ipfs\/([A-Za-z0-9]+)\/?$/

/** The text of the OG Resolver's `contentHash`, in the spellings og.limo takes: an IPFS CID in any of its forms, or an IPNS name. */
function ogContentPointer (value: string): ContentPointer | null {
  if (value === '' || value.length > MAX_VALUE || NOT_VISIBLE_ASCII.test(value)) return null
  if (value.startsWith('ipns://')) return ipfsPointer(value)
  const cid = SUBDOMAIN_GATEWAY.exec(value)?.[1] ?? PATH_GATEWAY.exec(value)?.[1]
  if (cid === undefined && (value.startsWith('https:') || value.startsWith('/ipns/'))) return null
  const pointer = ipfsPointer(cid === undefined ? value.replace(/^ipfs:\/\/ipfs\//, 'ipfs://') : `ipfs://${cid}`)
  return pointer?.kind === 'content' ? pointer : null
}

/** Every key an answer is read from, with the type its value is read as: the content keys, then the contract's. */
const ANSWERED: readonly (readonly [string, string])[] = Object.freeze([...TEXT_KEYS, [CONTRACT_KEY, 'web3'] as const])

/** One counted record: its pointer, the text the standard's answer writes it as, and the type that text is read by. */
interface Counted { readonly type: string, readonly value: string, readonly pointer: ContentPointer }

/** The value of a record as the text the reader of its type takes: each address in its canonical scheme, a value of another type as it was written. */
function textOf (type: string, raw: string): string {
  switch (type) {
    case 'ipfs': {
      const pointer = ipfsPointer(raw)
      const written = pointer === null ? undefined : writtenOf(pointer)
      return written === undefined ? raw : written.value
    }
    case 'bzz': return `bzz://${(rootOf(raw, 'bzz://') ?? '').toLowerCase()}`
    case 'arw': return `ar://${rootOf(raw, 'ar://') ?? ''}`
    default: return raw
  }
}

/** The records of the counted values, in the answer's order, without any that says what an earlier one says. */
function countedRecords (counted: Readonly<Record<string, string | null | undefined>>): Counted[] {
  const records: Counted[] = []
  const held = new Set<string>()
  const add = (type: string, value: string, pointer: ContentPointer): void => {
    const identity = ipfsIdentityOf(pointer) ?? `${type} ${value}`
    if (held.has(identity)) return
    held.add(identity)
    records.push({ type, value, pointer })
  }
  for (const [key, type] of ANSWERED) {
    const raw = counted[key]
    const pointer = typeof raw === 'string' ? pointerOf(type, raw) : null
    if (typeof raw === 'string' && pointer !== null) add(type, textOf(type, raw), pointer)
  }
  for (const key of [REGISTRY_CONTENT, CHILD_CONTENT]) {
    const slot = counted[key]
    const pointer = typeof slot === 'string' ? slotPointer(slot) : null
    const written = pointer === null ? undefined : writtenOf(pointer)?.value
    if (pointer !== null && written !== undefined) add(IPFS, written, pointer)
  }
  const content = counted[OG_CONTENT_KEY]
  const fromContent = typeof content === 'string' ? ogContentPointer(content) : null
  const contentText = fromContent === null ? undefined : writtenOf(fromContent)?.value
  if (fromContent !== null && contentText !== undefined) add(IPFS, contentText, fromContent)
  const forward = counted[OG_FORWARD]
  const fromForward = typeof forward === 'string' ? pointerOf('https', forward) : null
  if (typeof forward === 'string' && fromForward !== null) add('https', forward, fromForward)
  return records
}

/**
 * @param counted the values of the records that counted, by the names `evaluateFreshness` gives them
 * @param block the block they were read at
 */
export function recordsOf (counted: Readonly<Record<string, string | null | undefined>>, block: number): NameRecord[] {
  return countedRecords(counted).map(({ pointer }) => ({ type: 'contenthash', pointer, provenance: { via: 'chain', block, offchain: false, answeredBy: ANSWERING_NODE } }))
}

/** The record types of a `NAMES_0_1` answer that a Linagee key gives. */
export type TextRecordType = 'ipfs' | 'bzz' | 'arw' | 'magnet' | 'ethfs' | 'https' | 'http' | 'ddoc'

/** One record as the standard's answer writes it: its type and its value as text. */
export interface TextRecord {
  readonly type: TextRecordType
  readonly value: string
}

/** What the counted records are in a `NAMES_0_1` answer: the records in the order of the keys, and a contract's `web3://` site as the name's default, the one type no record list takes. */
export interface TextAnswer {
  readonly ownerDefault: { readonly type: 'web3', readonly value: string } | null
  readonly records: TextRecord[]
}

const CONTRACT_DIGITS = /[0-9a-fA-F]{40}/

/**
 * What `recordsOf` lists, written as a `NAMES_0_1` answer takes it: each record a type and a text value, the values the same ones `pointerOf` accepts and no
 * others. The reader of each type reads the value again: nothing here is trusted.
 * @param counted the values of the records that counted, by the names `evaluateFreshness` gives them
 */
export function textAnswerOf (counted: Readonly<Record<string, string | null | undefined>>): TextAnswer {
  const records: TextRecord[] = []
  let ownerDefault: TextAnswer['ownerDefault'] = null
  for (const { type, value } of countedRecords(counted)) {
    if (type !== 'web3') {
      records.push({ type: type as TextRecordType, value })
      continue
    }
    const digits = CONTRACT_DIGITS.exec(value)?.[0]
    if (digits !== undefined) ownerDefault = { type: 'web3', value: `web3://0x${digits.toLowerCase()}` }
  }
  return { ownerDefault, records }
}
