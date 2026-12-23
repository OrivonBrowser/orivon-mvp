// Reads a call to `setContenthash(bytes,bytes)`, the change of where a name points in the form ENSv2's permissioned resolvers take, at a contract no declaration names: each owner has a resolver of
// their own, so no name system can list its address. The name is decoded from the call's own DNS bytes and the value the name holds is read from the contract called. Nothing about that contract
// is checked, and the reading says so. Pure.
import { bytesToHex } from '@noble/hashes/utils.js'
import { decodeArguments, parseSignature, selectorOf } from '../../../coin-lib/eth/abi-read.js'
import type { AbiType } from '../../../coin-lib/eth/abi-read.js'
import { readCallData } from './name-call-read-data.js'
import { wordsOf } from '../../../coin-lib/eth/decoders/contenthash-words.js'
import { readDnsName } from '../../../coin-lib/eth/dns-name.js'
import { nodeOf } from '../../../coin-lib/eth/eth-contenthash.js'
import { MAX_NAME_CALL_LINE, visible } from '../../../coin-lib/eth/eth-facts.js'
import type { EthReading, FactRow } from '../../../coin-lib/eth/eth-facts.js'
import { chainName } from '../../../coin-lib/eth/eth-known.js'

export const NAME_SETTER_SIGNATURE = 'setContenthash(bytes,bytes)'
const SELECTOR = selectorOf(NAME_SETTER_SIGNATURE)
const GETTER = { signature: 'contenthash(bytes32)', args: ['name'], returns: 'contenthash' } as const
const RESOLVE = { signature: 'resolve(bytes,bytes)', args: ['name', 'key'], returns: 'contenthash' } as const
/** The longest contenthash read: a 32-byte digest with its namespace and CID prefix is 40 bytes, so this holds any address of the three kinds and a little more. */
const MAX_VALUE = 128
const NAME = /^[a-z0-9_.-]{1,253}\.eth$/
const MAX_HEADLINE_NAME = 40

export const NOT_CHECKED_CAUTION = 'The code of this contract was not checked'
const NOT_PUBLISHED = 'Not published here for this site: make sure you control it'
/** Said when the browser handed no list, which it does only for a call a declaration names: whether the address is this site's own is not known, and is not guessed. */
export const PUBLISHED_UNKNOWN = 'Make sure you control the new address'
const NAME_NOT_KNOWN = 'The browser cannot tell which name this changes'
const NOW_UNREAD = 'The browser could not read what it holds now'

const typesOf = (signature: string): readonly AbiType[] => {
  const parsed = parseSignature(signature)
  if (!parsed.ok) throw new Error(`not a signature: ${signature}`)
  return parsed.types
}
const BYTES: readonly AbiType[] = [{ kind: 'bytes' }]

export interface ResolverCall {
  /** The name as the bytes spell it. */
  readonly wire: Uint8Array
  /** The name the bytes hold, or undefined when they are not a lower-case ASCII `.eth` name. */
  readonly name: string | undefined
  readonly value: Uint8Array
}

/** The arguments of the call, or undefined for data that is not the canonical encoding of a name and a contenthash, and for a call that sends coin (a resolver takes none). */
export function resolverCall (data: Uint8Array, value: bigint): ResolverCall | undefined {
  if (value !== 0n || data.length < 4 || `0x${bytesToHex(data.subarray(0, 4))}` !== SELECTOR) return undefined
  const decoded = decodeArguments(typesOf(NAME_SETTER_SIGNATURE), data.subarray(4))
  if (!decoded.ok) return undefined
  const [wire, hash] = decoded.values
  if (wire?.kind !== 'bytes' || hash?.kind !== 'bytes' || hash.value.length > MAX_VALUE) return undefined
  const dotted = readDnsName(wire.value)
  if (dotted === undefined || dotted === '') return undefined
  return { wire: wire.value, name: NAME.test(dotted) ? dotted : undefined, value: hash.value }
}

/** The call that reads the contenthash the resolver holds for the name, which a permissioned resolver answers only through `resolve`. */
export function readOfNow (wire: Uint8Array, name: string): Uint8Array | undefined {
  const signer = `0x${'0'.repeat(40)}`
  const inner = readCallData(GETTER, { name: { kind: 'fixed-bytes', value: `0x${bytesToHex(nodeOf(name))}` }, signer })
  return inner === undefined ? undefined : readCallData(RESOLVE, { name: { kind: 'bytes', value: wire }, key: { kind: 'bytes', value: inner }, signer })
}

/** The contenthash an answer of `resolve` holds, or undefined when it is not the strict encoding of one. */
export function nowIn (answer: Uint8Array): Uint8Array | undefined {
  const outer = decodeArguments(BYTES, answer)
  const held = outer.ok ? outer.values[0] : undefined
  if (held?.kind !== 'bytes') return undefined
  const inner = decodeArguments(BYTES, held.value)
  const found = inner.ok ? inner.values[0] : undefined
  return found?.kind === 'bytes' ? found.value : undefined
}

export interface ResolverReading {
  readonly contract: string
  readonly chainId: bigint
  readonly call: ResolverCall
  /** What the contract answered it holds now; undefined when it was not read. */
  readonly now: Uint8Array | undefined
  /** The addresses this browser published for the site that asked, or undefined when it did not say. */
  readonly published: readonly string[] | undefined
  readonly fee: FactRow
}

/** What the sheet says of the call. The value held now is never "verified": the contract that answered it is not one that was checked. */
export function readResolverCall (input: ResolverReading): EthReading {
  const { contract, chainId, call, fee } = input
  const next = wordsOf(call.value)
  const resolver: FactRow = { label: 'Resolver', value: contract }
  const network: FactRow = { label: 'Network', value: chainName(chainId) }
  const shared = { kind: 'contract-call' as const, contract, maxLine: MAX_NAME_CALL_LINE }
  if (call.name === undefined) {
    return {
      ...shared,
      headline: 'Change where a name points, which name the browser cannot tell',
      rows: [{ label: 'New', value: next.text }, fee, { label: 'Name, as the call spells it', value: `0x${bytesToHex(call.wire)}` }, resolver, network],
      warnings: [NAME_NOT_KNOWN, NOT_CHECKED_CAUTION]
    }
  }
  const address = next.address
  const published = address !== null && (input.published ?? []).some((one) => one.toLowerCase() === address.toLowerCase())
  const warnings: string[] = []
  if (call.value.length === 0) warnings.push('This removes where the name points')
  else if (address === null) warnings.push('The browser cannot read the new value')
  else if (!published) warnings.push(input.published === undefined ? PUBLISHED_UNKNOWN : NOT_PUBLISHED)
  if (input.now === undefined) warnings.push(NOW_UNREAD)
  warnings.push(NOT_CHECKED_CAUTION)
  const rows: FactRow[] = [
    { label: 'Name', value: visible(call.name) },
    { label: 'Now', value: input.now === undefined ? 'the browser could not read it' : `${wordsOf(input.now).text} (not verified)` },
    { label: 'New', value: next.text },
    fee,
    ...(published ? [{ label: 'Published here', value: 'Yes, for this site' }] : []),
    resolver,
    network
  ]
  const shown = call.name.length > MAX_HEADLINE_NAME ? `${call.name.slice(0, MAX_HEADLINE_NAME - 3)}...` : call.name
  return { ...shared, headline: `Change where ${shown} points`, rows, warnings }
}
