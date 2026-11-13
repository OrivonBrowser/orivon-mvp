// The one name lookup web3:// makes: the host of an address, read as ERC-6821 says. A name stands for the contract its `web3` record names.
// The record comes from the name service of the namespace the name ends in, asked through `NAMES_0_2_READONLY` as any integration may ask it,
// so a namespace is served by whoever the person has for it and this file spells none. The one thing NAMES has no record for is the address
// of an `eth` name, which ERC-6821 falls back on: that is read from ENS's Universal Resolver through the Ethereum code the integration holds.
// A name answered offchain is never followed: the service refuses it, and the Universal Resolver's answer for one is a lookup, which is refused.
import { OFFCHAIN_NOT_FOLLOWED } from '../protocols/ens/offchain-words.js'
import { parseWeb3Target } from '../protocols/resolution/web3-target.js'
import { decode } from '../protocols/web3/abi-decode.js'
import { AbiError, encodeCall, selector } from '../protocols/web3/abi.js'
import { concat, toHex, utf8 } from '../protocols/web3/bytes.js'
import { ChainError } from '../protocols/web3/chain.js'
import type { Web3Chain } from '../protocols/web3/chain.js'
import type { NameRecords, Web3Names } from '../protocols/web3/names.js'
import { keccak_256 } from '@noble/hashes/sha3.js'
import type { CodeHandle, OrivonUse } from '../contracts/index.js'
import { chainFailure } from './chain.js'
import { NAMES_CODE } from './declaration.js'

/** ENS's Universal Resolver on Ethereum mainnet. */
export const UNIVERSAL_RESOLVER = '0xeeeeeeee14d718c2b47d9923deab1335e144eeee'

/** Tells the Universal Resolver that a lookup is to be answered by the caller, so a name that needs one reverts with it and nothing is fetched. */
const LOCAL_BATCH_GATEWAY = 'x-batch-gateway:true'

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'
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

const bad = (what: string): ChainError => new ChainError('badAnswer', `the answer holds ${what}, in a shape web3:// cannot read`)

/** `decode` for what the Universal Resolver returned: a shape that does not fit is a bad answer, which asking again at the same block would not change. */
function decoded (types: readonly string[], data: Uint8Array, what: string): readonly unknown[] {
  try {
    return decode(types, data)
  } catch (error) {
    if (error instanceof AbiError) throw bad(what)
    throw error
  }
}

type Reading = { readonly kind: 'value', readonly bytes: Uint8Array } | { readonly kind: 'none' } | { readonly kind: 'absent' }

/** What the Universal Resolver says to the address call: the resolver's answer, a name with no resolver, or a record that is not held; anything else is a failure. */
async function ask (chain: Web3Chain, name: string, profile: Uint8Array, query: { readonly block: number, readonly signal?: AbortSignal }): Promise<Reading> {
  const data = encodeCall(RESOLVE, [dnsEncode(name), profile, [LOCAL_BATCH_GATEWAY]])
  const answer = await chain.call({ to: UNIVERSAL_RESOLVER, data, block: query.block, ...(query.signal === undefined ? {} : { signal: query.signal }) })
  if ('data' in answer) {
    const [result] = decoded(['bytes', 'address'], answer.data, 'a result that is not bytes and a resolver')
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
  // A revert at the block a mount fixed is the same every time, so it is an answer web3:// cannot read, not a network failure to try again.
  throw bad('a revert the name resolver has no name for')
}

async function address (chain: Web3Chain, name: string, query: { readonly block: number, readonly signal?: AbortSignal }): Promise<string | null | 'none'> {
  const reading = await ask(chain, name, encodeCall('addr(bytes32)', [namehash(name)]), query)
  if (reading.kind === 'none') return 'none'
  if (reading.kind === 'absent' || reading.bytes.length === 0) return null
  const [value] = decoded(['address'], reading.bytes, 'an address record that is not an address')
  if (typeof value !== 'string') throw bad('an address record that is not an address')
  return value.toLowerCase() === ZERO_ADDRESS ? null : value
}

interface Query {
  readonly block: number
  readonly signal?: AbortSignal
}

/** The only namespace whose names have an address record to fall back on: NAMES answers no address, so it is read from ENS. */
const ADDRESS_NAMESPACE = 'eth'

/** The label a name ends in: `eth` for `vitalik.eth`. */
export const namespaceOf = (name: string): string => name.slice(name.lastIndexOf('.') + 1)

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

const codeOf = (error: unknown): unknown => isObject(error) ? error['code'] : undefined

/** Whether a failed call is the service saying the name is answered off the chain, which it does not follow. */
const refusedOffchain = (error: unknown): boolean => codeOf(error) === 'unavailable' && isObject(error) && typeof error['message'] === 'string' && error['message'].includes(OFFCHAIN_NOT_FOLLOWED)

/** The value of the `web3` record of an answer of `resolve`: the owner's default when it is one, else the first record of the type. Null when there is none. */
function web3Record (answer: unknown): string | null {
  if (!isObject(answer)) throw bad('an answer that is not an object')
  const { ownerDefault, records } = answer
  const recorded = isObject(ownerDefault) && ownerDefault['type'] === 'web3' ? ownerDefault : Array.isArray(records) ? records.find((record) => isObject(record) && record['type'] === 'web3') : undefined
  if (recorded === undefined) return null
  const value = (recorded as Record<string, unknown>)['value']
  if (typeof value !== 'string') throw bad('a web3 record that is not text')
  return value
}

/** A `web3` record as the client reads a contract record: the address, with the chain before it when the contract is not on Ethereum. */
function contentContractOf (record: string): string {
  const target = parseWeb3Target(record)
  if (target === undefined) throw bad('a web3 record that is not the address of a contract')
  return target.chain === 'eth' ? target.address : `${target.chain}:${target.address}`
}

/** The `Web3Names` of one call: a host name's contract, read from the name service of the namespace it ends in. */
export function namesOver (chain: Web3Chain, use: OrivonUse): Web3Names {
  let opened: Promise<CodeHandle> | undefined
  const service = async (): Promise<CodeHandle> => {
    opened ??= (async () => {
      let found: CodeHandle | null
      try {
        found = await use(NAMES_CODE)
      } catch (error) {
        throw chainFailure(error)
      }
      if (found === null) throw new ChainError('unavailable', 'no name service is set to answer')
      return found
    })()
    return await opened
  }

  return {
    async resolve (name, query) {
      const resolve = (await service())['resolve']
      if (typeof resolve !== 'function') throw new ChainError('unavailable', 'the name service does not answer resolve')
      let answer: unknown
      try {
        answer = await (resolve as (given: string) => Promise<unknown>)(name)
      } catch (error) {
        if (refusedOffchain(error)) throw new ChainError('offchain', `${name} is answered off the chain`, error)
        if (codeOf(error) === 'invalid') return null
        throw chainFailure(error)
      }
      const record = web3Record(answer)
      if (record !== null) return { contentContract: contentContractOf(record), address: null }
      if (namespaceOf(name) !== ADDRESS_NAMESPACE) return { contentContract: null, address: null }
      const owner = await address(chain, name, query)
      return owner === 'none' ? null : { contentContract: null, address: owner }
    }
  }
}
