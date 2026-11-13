// The one name lookup web3:// makes: the host of an address, read as ERC-6821 says. A name stands for the contract its `contentcontract`
// text record names, else its address record. The lookup is keyed by the namespace the name ends in, so a namespace this build does not
// read is one entry away; `eth` goes through ENS's Universal Resolver, called with `ETH_NET_0_1_READONLY`, since `NAMES_0_1` answers
// neither of these records. A name kept offchain is never followed: the Universal Resolver's answer for one is a lookup, which is refused.
import { decode } from '../protocols/web3/abi-decode.js'
import { encodeCall, selector } from '../protocols/web3/abi.js'
import { concat, toHex, utf8 } from '../protocols/web3/bytes.js'
import { ChainError } from '../protocols/web3/chain.js'
import type { Web3Chain } from '../protocols/web3/chain.js'
import type { NameRecords, Web3Names } from '../protocols/web3/names.js'
import { keccak_256 } from '@noble/hashes/sha3.js'

/** ENS's Universal Resolver on Ethereum mainnet. */
export const UNIVERSAL_RESOLVER = '0xeeeeeeee14d718c2b47d9923deab1335e144eeee'

/** Tells the Universal Resolver that a lookup is to be answered by the caller, so a name that needs one reverts with it and nothing is fetched. */
const LOCAL_BATCH_GATEWAY = 'x-batch-gateway:true'

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'
const CONTENT_CONTRACT = 'contentcontract'
const RESOLVE = 'resolveWithGateways(bytes,bytes,string[])'

/** The errors of the Universal Resolver that say a name has no resolver, as the hex of their selectors. */
const NO_RESOLVER = new Set(['ResolverNotFound(bytes)', 'ResolverNotContract(bytes,address)', 'UnreachableName(bytes)'].map(signatureId))
/** The one that says the resolver does not hold the kind of record asked: the record is absent. */
const NO_PROFILE = signatureId('UnsupportedResolverProfile(bytes4)')
/** A resolver's own revert, wrapped; its payload may say the name is unreachable. */
const RESOLVER_ERROR = signatureId('ResolverError(bytes)')
const UNREACHABLE = signatureId('UnreachableName(bytes)')
const OFFCHAIN_LOOKUP = signatureId('OffchainLookup(address,string[],bytes,bytes4,bytes)')

function signatureId (signature: string): string {
  return toHex(selector(signature))
}

/** ENS's namehash of a name already in lower case. */
export function namehash (name: string): Uint8Array {
  let node: Uint8Array = new Uint8Array(32)
  for (const label of name === '' ? [] : name.split('.').reverse()) node = keccak_256(concat(node, keccak_256(utf8(label))))
  return node
}

/** The name as a resolver takes it: each label with its length in front, ended by a zero. */
export function dnsEncode (name: string): Uint8Array {
  const parts: Uint8Array[] = []
  for (const label of name.split('.')) {
    const bytes = utf8(label)
    parts.push(Uint8Array.of(bytes.length), bytes)
  }
  return concat(...parts, Uint8Array.of(0))
}

const bad = (what: string): ChainError => new ChainError('badAnswer', `the Universal Resolver answered ${what} in a shape web3:// cannot read`)

type Reading = { readonly kind: 'value', readonly bytes: Uint8Array } | { readonly kind: 'none' } | { readonly kind: 'absent' }

/** What the Universal Resolver says to one profile call: the resolver's answer, a name with no resolver, or a record that is not held; anything else is a failure. */
async function ask (chain: Web3Chain, name: string, profile: Uint8Array, query: { readonly block: number, readonly signal?: AbortSignal }): Promise<Reading> {
  const data = encodeCall(RESOLVE, [dnsEncode(name), profile, [LOCAL_BATCH_GATEWAY]])
  const answer = await chain.call({ to: UNIVERSAL_RESOLVER, data, block: query.block, ...(query.signal === undefined ? {} : { signal: query.signal }) })
  if ('data' in answer) {
    const [result] = decode(['bytes', 'address'], answer.data)
    if (!(result instanceof Uint8Array)) throw bad('a result that is not bytes')
    return { kind: 'value', bytes: result }
  }
  const id = toHex(answer.revert.subarray(0, 4))
  if (id === OFFCHAIN_LOOKUP) throw new ChainError('offchain', `${name} asks for an offchain lookup`)
  if (NO_RESOLVER.has(id)) return { kind: 'none' }
  if (id === NO_PROFILE) return { kind: 'absent' }
  // A resolver's own revert that proves the name unreachable (ENSv2's mirror of ENSv1's registry answers so for a name it does not hold).
  if (id === RESOLVER_ERROR) {
    try {
      const [inner] = decode(['bytes'], answer.revert.subarray(4))
      if (inner instanceof Uint8Array && toHex(inner.subarray(0, 4)) === UNREACHABLE) return { kind: 'none' }
    } catch {
      // A wrapped error that cannot be read is the resolver failing.
    }
  }
  throw new ChainError('unavailable', 'the name resolver could not answer')
}

async function text (chain: Web3Chain, name: string, key: string, query: { readonly block: number, readonly signal?: AbortSignal }): Promise<string | null | 'none'> {
  const reading = await ask(chain, name, encodeCall('text(bytes32,string)', [namehash(name), key]), query)
  if (reading.kind === 'none') return 'none'
  if (reading.kind === 'absent' || reading.bytes.length === 0) return null
  const [value] = decode(['string'], reading.bytes)
  if (typeof value !== 'string') throw bad('a record that is not text')
  return value === '' ? null : value
}

async function address (chain: Web3Chain, name: string, query: { readonly block: number, readonly signal?: AbortSignal }): Promise<string | null | 'none'> {
  const reading = await ask(chain, name, encodeCall('addr(bytes32)', [namehash(name)]), query)
  if (reading.kind === 'none') return 'none'
  if (reading.kind === 'absent' || reading.bytes.length === 0) return null
  const [value] = decode(['address'], reading.bytes)
  if (typeof value !== 'string') throw bad('an address record that is not an address')
  return value.toLowerCase() === ZERO_ADDRESS ? null : value
}

interface Query {
  readonly block: number
  readonly signal?: AbortSignal
}

/** Reads the records of a name in one namespace. Null when the name has no resolver. */
type NamespaceReader = (chain: Web3Chain, name: string, query: Query) => Promise<NameRecords | null>

const ethereumName: NamespaceReader = async (chain, name, query) => {
  const contentContract = await text(chain, name, CONTENT_CONTRACT, query)
  if (contentContract === 'none') return null
  if (contentContract !== null) return { contentContract, address: null }
  const record = await address(chain, name, query)
  return record === 'none' ? null : { contentContract: null, address: record }
}

/** The namespaces this build reads a host name in, by the label a name ends in. */
const NAMESPACES: ReadonlyMap<string, NamespaceReader> = new Map([['eth', ethereumName]])

/** The label a name ends in: `eth` for `vitalik.eth`. */
export const namespaceOf = (name: string): string => name.slice(name.lastIndexOf('.') + 1)

/** The `Web3Names` of one call: a host name's records, read in the namespace it ends in. */
export function namesOver (chain: Web3Chain): Web3Names {
  return {
    async resolve (name, query) {
      const read = NAMESPACES.get(namespaceOf(name))
      if (read === undefined) throw new ChainError('invalid', `no name service of this build reads names ending in .${namespaceOf(name)}`)
      return await read(chain, name, query)
    }
  }
}
