// Whether an account may change where a `.eth` name points, judged from chain state: the name's resolver, who controls the name
// (the registry's owner, or the owner the NameWrapper holds for a wrapped name, as `owner.ts` reads it), and whether the resolver
// itself accepts a `setContenthash` from the account. Approvals live in the resolver and differ between resolvers, so the last is
// asked of the resolver by running the very call at the newest verified block, never by reading a table that one resolver keeps.
// The chain is reached through `ChainRead`, which this file does not build: it owns no node and no connection.

import { decodeFunctionResult, encodeFunctionData, parseAbi } from 'viem'
import type { Address, Hex } from 'viem'
import { namehash } from 'viem/ens'
import { ENS_REGISTRY, NAME_WRAPPER } from './owner.js'
import { ensNameFromHost } from './name.js'

const ZERO = '0x0000000000000000000000000000000000000000'

const registryAbi = parseAbi(['function owner(bytes32 node) view returns (address)', 'function resolver(bytes32 node) view returns (address)'])
const wrapperAbi = parseAbi(['function ownerOf(uint256 id) view returns (address)'])
const resolverAbi = parseAbi(['function contenthash(bytes32 node) view returns (bytes)', 'function setContenthash(bytes32 node, bytes hash)'])

/** What a read of the chain answered: the data, a revert, or an offchain lookup the node was told not to follow. */
export type ChainAnswer =
  | { readonly kind: 'data', readonly data: Hex }
  | { readonly kind: 'revert' }
  | { readonly kind: 'lookup' }

/** An answer with whether the node checked it and the block it was read at. A read that could not be made throws. */
export type ChainReply = ChainAnswer & { readonly proven: boolean, readonly block?: number }

export interface ChainCall {
  readonly to: Address
  readonly data: Hex
  /** The account the call is made as. */
  readonly from?: Address
}

/** One call at the newest block the node has verified. */
export type ChainRead = (call: ChainCall) => Promise<ChainReply>

/** What the resolver's own call and its reasons say of a name, for the transaction and the sheet that follow. */
export interface Managed {
  readonly kind: 'ok'
  readonly name: string
  readonly node: Hex
  readonly resolver: Address
  readonly owner: Address
  readonly wrapped: boolean
  /** The account controls the name, or the resolver accepts it as a manager the owner approved. */
  readonly via: 'owner' | 'approved'
  /** The contenthash the resolver holds now: `0x` when it holds none. */
  readonly previous: Hex
  /** Every read was checked by the node that gave it. */
  readonly proven: boolean
  readonly block?: number
}

export type Management =
  | Managed
  | { readonly kind: 'no-resolver' }
  | { readonly kind: 'not-manager', readonly owner: Address }
  /** A name this build cannot judge, with the words the person is told. */
  | { readonly kind: 'unjudged', readonly words: string }

export const CANNOT_JUDGE_RESOLVER = "this name's resolver did not accept the change when it was tried, so nothing was sent"
export const CANNOT_READ_RESOLVER = "this name's resolver did not give the contenthash it holds now, so nothing was sent"
export const CANNOT_READ_OWNER = 'the owner and the resolver of this name could not be read from the registry'

/** The call that makes `hash` the contenthash of `name`, and the node it is for. */
export function setContenthashCall (name: string, hash: Hex): { readonly node: Hex, readonly data: Hex } {
  const node = namehash(name)
  return { node, data: encodeFunctionData({ abi: resolverAbi, functionName: 'setContenthash', args: [node, hash] }) }
}

const sameAddress = (left: string, right: string): boolean => left.toLowerCase() === right.toLowerCase()

function addressOf (reply: ChainReply, abi: typeof registryAbi | typeof wrapperAbi, functionName: string): Address | null {
  if (reply.kind !== 'data') return null
  try {
    return (decodeFunctionResult({ abi, functionName, data: reply.data } as never) as string).toLowerCase() as Address
  } catch {
    return null
  }
}

function hashOf (reply: ChainReply): Hex | null {
  if (reply.kind !== 'data') return null
  try {
    return decodeFunctionResult({ abi: resolverAbi, functionName: 'contenthash', data: reply.data })
  } catch {
    return null
  }
}

const registryCall = (functionName: 'owner' | 'resolver', node: Hex): ChainCall => ({ to: ENS_REGISTRY, data: encodeFunctionData({ abi: registryAbi, functionName, args: [node] }) })
const contenthashCall = (resolver: Address, node: Hex): ChainCall => ({ to: resolver, data: encodeFunctionData({ abi: resolverAbi, functionName: 'contenthash', args: [node] }) })

function provenAt (replies: readonly ChainReply[]): { readonly proven: boolean, readonly block?: number } {
  const blocks = replies.map((reply) => reply.block).filter((block): block is number => block !== undefined)
  return { proven: replies.every((reply) => reply.proven), ...(blocks.length === 0 ? {} : { block: Math.min(...blocks) }) }
}

/**
 * Whether `account` may set the contenthash of `name` to `hash`. The owner is the registry's, or the wrapper's for a wrapped name; the
 * resolver then runs the change as `account` without sending it, which is how an approved manager is told from a stranger on every
 * resolver. Throws a `ResolutionError` for a name that is not a `.eth` name in normal form, and whatever `read` throws for a read it
 * could not make; every other outcome is a value.
 */
export async function readManagement (read: ChainRead, name: string, account: Address, hash: Hex): Promise<Management> {
  ensNameFromHost(name)
  const { node, data } = setContenthashCall(name, hash)
  const ownerReply = await read(registryCall('owner', node))
  const held = addressOf(ownerReply, registryAbi, 'owner')
  if (held === null) return { kind: 'unjudged', words: CANNOT_READ_OWNER }
  const wrapped = held === NAME_WRAPPER
  const wrapperReply = wrapped ? await read({ to: NAME_WRAPPER, data: encodeFunctionData({ abi: wrapperAbi, functionName: 'ownerOf', args: [BigInt(node)] }) }) : undefined
  const owner = wrapperReply === undefined ? held : addressOf(wrapperReply, wrapperAbi, 'ownerOf')
  if (owner === null) return { kind: 'unjudged', words: CANNOT_READ_OWNER }
  if (owner === ZERO) return { kind: 'not-manager', owner }
  const resolverReply = await read(registryCall('resolver', node))
  const resolver = addressOf(resolverReply, registryAbi, 'resolver')
  if (resolver === null) return { kind: 'unjudged', words: CANNOT_READ_OWNER }
  const owns = sameAddress(owner, account)
  if (resolver === ZERO) return owns ? { kind: 'no-resolver' } : { kind: 'not-manager', owner }
  const heldNow = await read(contenthashCall(resolver, node))
  const tried = await read({ to: resolver, from: account, data })
  if (tried.kind !== 'data') return owns ? { kind: 'unjudged', words: CANNOT_JUDGE_RESOLVER } : { kind: 'not-manager', owner }
  const previous = hashOf(heldNow)
  if (previous === null) return { kind: 'unjudged', words: CANNOT_READ_RESOLVER }
  return { kind: 'ok', name, node, resolver, owner, wrapped, via: owns ? 'owner' : 'approved', previous, ...provenAt([ownerReply, ...(wrapperReply === undefined ? [] : [wrapperReply]), resolverReply, heldNow, tried]) }
}

/** The contenthash of `name` as its resolver holds it now, where it was read and whether the node checked it. */
export interface CurrentContenthash {
  readonly resolver: Address | null
  readonly hash: Hex | null
  readonly proven: boolean
  readonly block?: number
}

export async function readContenthash (read: ChainRead, name: string): Promise<CurrentContenthash> {
  ensNameFromHost(name)
  const node = namehash(name)
  const resolverReply = await read(registryCall('resolver', node))
  const resolver = addressOf(resolverReply, registryAbi, 'resolver')
  if (resolver === null || resolver === ZERO) return { resolver: null, hash: null, ...provenAt([resolverReply]) }
  const hashReply = await read(contenthashCall(resolver, node))
  return { resolver, hash: hashOf(hashReply), ...provenAt([resolverReply, hashReply]) }
}
