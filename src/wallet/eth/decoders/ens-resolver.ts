// Reads a call to an ENS resolver's `setContenthash(bytes32,bytes)`: the change that points a name at a site. The new value is read
// from the call's own bytes and spelled as the address it holds. What the call cannot say (which name the node stands for, what the
// name pointed at before, which addresses this browser published for the caller) comes from the wallet as a `NameChangeContext`, and
// is used only when the call proves it fits: the node must be the hash of the context's name and the call must go to the resolver the
// context read. A context that does not fit is dropped, and the call reads as a change of a name the browser cannot name. Pure, and
// imports nothing but noble and its siblings, because the main process loads it as a decoder.
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { nodeOf, spellContenthash } from '../eth-contenthash.js'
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
}

const SELECTOR = bytesToHex(keccak_256(utf8ToBytes('setContenthash(bytes32,bytes)')).subarray(0, 4))
const WORD = 32
/** The value starts after the two head words. */
const HEAD = 2 * WORD
/** The longest contenthash read: a 32-byte digest with its namespace and CID prefix is 40 bytes, so this holds any address of the three kinds and a little more. */
const MAX_VALUE = 128
const NAME = /^[a-z0-9_.-]{1,253}\.eth$/
const MAX_UNREADABLE_SHOWN = 24

const sameAddress = (left: string, right: string): boolean => left.toLowerCase() === right.toLowerCase()

interface Call { readonly node: Uint8Array, readonly value: Uint8Array }

/** The arguments of a `setContenthash` call, or null when the data is anything but its canonical encoding. */
function parse (data: Uint8Array): Call | null {
  if (data.length < 4 + HEAD + WORD || bytesToHex(data.subarray(0, 4)) !== SELECTOR) return null
  const args = data.subarray(4)
  const offset = BigInt(`0x${bytesToHex(args.subarray(WORD, HEAD))}`)
  const length = BigInt(`0x${bytesToHex(args.subarray(HEAD, HEAD + WORD))}`)
  if (offset !== BigInt(HEAD) || length > BigInt(MAX_VALUE)) return null
  const size = Number(length)
  const padded = Math.ceil(size / WORD) * WORD
  if (args.length !== HEAD + WORD + padded) return null
  const value = args.subarray(HEAD + WORD, HEAD + WORD + size)
  return args.subarray(HEAD + WORD + size).every((byte) => byte === 0) ? { node: args.subarray(0, WORD), value } : null
}

/** How a contenthash reads: its address, `none` for an empty one, or the start of its bytes for one that is not an address of the three kinds. */
function wordsOf (value: Uint8Array): { readonly text: string, readonly address: string | null } {
  if (value.length === 0) return { text: 'none', address: null }
  const address = spellContenthash(value)
  if (address !== null) return { text: address, address }
  const shown = bytesToHex(value.subarray(0, MAX_UNREADABLE_SHOWN))
  return { text: `a value the browser cannot read (0x${shown}${value.length > MAX_UNREADABLE_SHOWN ? '...' : ''})`, address: null }
}

function fits (context: NameChangeContext | undefined, contract: string, node: Uint8Array): context is NameChangeContext {
  return context !== undefined && NAME.test(context.name) && sameAddress(context.resolver, contract) && bytesToHex(nodeOf(context.name)) === bytesToHex(node)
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
  if (!fits(context, contract, call.node)) {
    return {
      kind: 'contract-call', contract,
      headline: 'Change where a name points, which name the browser cannot tell',
      rows: [{ label: 'New', value: next.text }, fee, { label: 'Node', value: `0x${bytesToHex(call.node)}` }, resolver, network],
      warnings: ['The browser cannot tell which name this changes, or whether this contract is its resolver']
    }
  }
  const before = wordsOf(context.previous).text
  const address = next.address
  const published = address !== null && context.published.some((one) => one.toLowerCase() === address)
  const warnings: string[] = []
  if (call.value.length === 0) warnings.push('This removes where the name points')
  else if (address === null) warnings.push('The browser cannot read the new value')
  else if (!published) warnings.push('This address was not published from this browser for this site: make sure you control it')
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
