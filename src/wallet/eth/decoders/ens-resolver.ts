// Reads a call to an ENS resolver's `setContenthash`: the change that points a name at a site, in either of the two shapes resolvers take,
// `setContenthash(bytes32,bytes)` (the node) and `setContenthash(bytes,bytes)` (the name in the DNS wire format, ENSv2's resolvers). The new
// value is read from the call's own bytes and spelled as the address it holds. What the call cannot say (which name it stands for, what the
// name pointed at before, which addresses this browser published for the caller) comes from the wallet as a `NameChangeContext`, and is used
// only when the call proves it fits: the node must be the hash of the context's name, or the name's bytes must be the context's name written
// in the DNS wire format (compared as bytes, never read back into a name), and the call must go to the resolver the context read. A context
// that does not fit is dropped, and the call reads as a change of a name the browser cannot name. Pure, and imports nothing but noble and its
// siblings, because the main process loads it as a decoder.
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { dnsNameOf, isDnsName, nodeOf, spellContenthash } from '../eth-contenthash.js'
import { chainName } from '../eth-known.js'
import { visible } from '../eth-facts.js'
import type { EthReading, FactRow } from '../eth-facts.js'

/** What only the wallet knows about the name change in hand, read for this request alone. */
export interface NameChangeContext {
  /** The name, lower case. */
  readonly name: string
  /** The resolver the name's registry named when the context was read. */
  readonly resolver: string
  /** The contenthash the resolver held then; empty when it held none. */
  readonly previous: Uint8Array
  /** Whether the node that gave `previous` checked it. */
  readonly previousProven: boolean
  /** The addresses (`ipns://...`, `bzz://...`) this browser published for the caller that asked. */
  readonly published: readonly string[]
  /**
   * When the change would end the name's other records: a name with no record of its own on an ENSv2 resolver reads the resolver's default record,
   * and the change gives it a record of its own holding the contenthash alone. `inherited`: the resolver says so; `unknown`: it does not say.
   */
  readonly otherRecords?: 'inherited' | 'unknown'
}

/** Said when a write gives a name a record of its own on a resolver whose default record the name has been reading. A chip is cut at 60 characters. */
export const INHERITED_WORDS = 'Its inherited address and records stop applying once sent'
/** Said when the resolver does not say whether the name has a record of its own. */
export const MAYBE_INHERITED_WORDS = 'Any inherited address and records stop applying once sent'

/** The two spellings of `setContenthash` this reader matches: by the name's node, and by the name in the DNS wire format. */
export const SET_CONTENTHASH_SIGNATURES = { node: 'setContenthash(bytes32,bytes)', name: 'setContenthash(bytes,bytes)' } as const

const selectorOf = (signature: string): string => bytesToHex(keccak_256(utf8ToBytes(signature)).subarray(0, 4))
const NODE_SELECTOR = selectorOf(SET_CONTENTHASH_SIGNATURES.node)
const NAME_SELECTOR = selectorOf(SET_CONTENTHASH_SIGNATURES.name)
const WORD = 32
/** The value starts after the two head words. */
const HEAD = 2 * WORD
/** The longest contenthash read: a 32-byte digest with its namespace and CID prefix is 40 bytes, so this holds any address of the three kinds and a little more. */
const MAX_VALUE = 128
const NAME = /^[a-z0-9_.-]{1,253}\.eth$/
const MAX_UNREADABLE_SHOWN = 24
/** The longest name of the DNS wire format. */
const MAX_NAME_BYTES = 255

const sameAddress = (left: string, right: string): boolean => left.toLowerCase() === right.toLowerCase()
const wordAt = (bytes: Uint8Array, at: number): bigint => BigInt(`0x${bytesToHex(bytes.subarray(at, at + WORD))}`)
const padded = (size: number): number => Math.ceil(size / WORD) * WORD
const zeros = (bytes: Uint8Array): boolean => bytes.every((byte) => byte === 0)

/** What a call names, by the node of the name or by the name's bytes in the DNS wire format. */
interface Call { readonly by: { readonly node: Uint8Array } | { readonly name: Uint8Array }, readonly value: Uint8Array }

function parseNode (args: Uint8Array): Call | null {
  if (args.length < HEAD + WORD) return null
  const offset = wordAt(args, WORD)
  const length = wordAt(args, HEAD)
  if (offset !== BigInt(HEAD) || length > BigInt(MAX_VALUE)) return null
  const size = Number(length)
  if (args.length !== HEAD + WORD + padded(size)) return null
  const value = args.subarray(HEAD + WORD, HEAD + WORD + size)
  return zeros(args.subarray(HEAD + WORD + size)) ? { by: { node: args.subarray(0, WORD) }, value } : null
}

/** The canonical encoding of `(bytes name, bytes hash)` and nothing else, the name a whole DNS-wire-format name with nothing after its end. */
function parseName (args: Uint8Array): Call | null {
  if (args.length < HEAD + 2 * WORD || wordAt(args, 0) !== BigInt(HEAD)) return null
  const nameLength = wordAt(args, HEAD)
  if (nameLength < 1n || nameLength > BigInt(MAX_NAME_BYTES)) return null
  const size = Number(nameLength)
  const valueHead = HEAD + WORD + padded(size)
  if (wordAt(args, WORD) !== BigInt(valueHead) || args.length < valueHead + WORD) return null
  const length = wordAt(args, valueHead)
  if (length > BigInt(MAX_VALUE)) return null
  const hash = Number(length)
  if (args.length !== valueHead + WORD + padded(hash)) return null
  const name = args.subarray(HEAD + WORD, HEAD + WORD + size)
  if (!isDnsName(name) || !zeros(args.subarray(HEAD + WORD + size, valueHead))) return null
  const value = args.subarray(valueHead + WORD, valueHead + WORD + hash)
  return zeros(args.subarray(valueHead + WORD + hash)) ? { by: { name }, value } : null
}

/** The arguments of a `setContenthash` call, or null when the data is anything but its canonical encoding. */
function parse (data: Uint8Array): Call | null {
  if (data.length < 4) return null
  const selector = bytesToHex(data.subarray(0, 4))
  if (selector === NODE_SELECTOR) return parseNode(data.subarray(4))
  return selector === NAME_SELECTOR ? parseName(data.subarray(4)) : null
}

/** How a contenthash reads: its address, `none` for an empty one, or the start of its bytes for one that is not an address of the three kinds. */
export function wordsOf (value: Uint8Array): { readonly text: string, readonly address: string | null } {
  if (value.length === 0) return { text: 'none', address: null }
  const address = spellContenthash(value)
  if (address !== null) return { text: address, address }
  const shown = bytesToHex(value.subarray(0, MAX_UNREADABLE_SHOWN))
  return { text: `a value the browser cannot read (0x${shown}${value.length > MAX_UNREADABLE_SHOWN ? '...' : ''})`, address: null }
}

function fits (context: NameChangeContext | undefined, contract: string, by: Call['by']): context is NameChangeContext {
  if (context === undefined || !NAME.test(context.name) || !sameAddress(context.resolver, contract)) return false
  if ('node' in by) return bytesToHex(nodeOf(context.name)) === bytesToHex(by.node)
  const encoded = dnsNameOf(context.name)
  return encoded !== null && bytesToHex(encoded) === bytesToHex(by.name)
}

/**
 * What a call to `contract` says when it is `setContenthash`, or null for any other call, for data that is not its canonical encoding
 * and for one that sends coin (a resolver takes none, so a call that does is not the change it looks like). `fee` is the row the
 * transaction's fee goes in, placed after the facts a person weighs first.
 */
export function readNameRecordCall (contract: string, chainId: bigint, data: Uint8Array, value: bigint, fee: FactRow, context?: NameChangeContext): EthReading | null {
  const call = value === 0n ? parse(data) : null
  if (call === null) return null
  const next = wordsOf(call.value)
  const network: FactRow = { label: 'Network', value: chainName(chainId) }
  const resolver: FactRow = { label: 'Resolver', value: contract }
  if (!fits(context, contract, call.by)) {
    const which: FactRow = 'node' in call.by ? { label: 'Node', value: `0x${bytesToHex(call.by.node)}` } : { label: 'Name, as the call spells it', value: `0x${bytesToHex(call.by.name)}` }
    return {
      kind: 'contract-call', contract,
      headline: 'Change where a name points, which name the browser cannot tell',
      rows: [{ label: 'New', value: next.text }, fee, which, resolver, network],
      warnings: ['The browser cannot tell which name this changes']
    }
  }
  const before = wordsOf(context.previous).text
  const address = next.address
  const published = address !== null && context.published.some((one) => one.toLowerCase() === address)
  const warnings: string[] = []
  if (call.value.length === 0) warnings.push('This removes where the name points')
  else if (address === null) warnings.push('The browser cannot read the new value')
  else if (!published) warnings.push('Not published here for this site: make sure you control it')
  if (context.otherRecords === 'inherited') warnings.push(INHERITED_WORDS)
  if (context.otherRecords === 'unknown') warnings.push(MAYBE_INHERITED_WORDS)
  const rows: FactRow[] = [
    { label: 'Name', value: visible(context.name) },
    { label: 'Now', value: context.previousProven ? before : `${before} (not verified)` },
    { label: 'New', value: next.text },
    fee
  ]
  if (published) rows.push({ label: 'Published here', value: 'Yes, for this site' })
  rows.push(resolver, network)
  return { kind: 'contract-call', contract, headline: `Change where ${shortName(context.name)} points`, rows, warnings }
}

const MAX_NAME_SHOWN = 40
const shortName = (name: string): string => name.length > MAX_NAME_SHOWN ? `${name.slice(0, MAX_NAME_SHOWN - 3)}...` : name
