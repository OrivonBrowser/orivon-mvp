// Whether an account may change where a `.eth` name points, judged from chain state: who controls the name (the registry that names its
// owner, as `owner.ts` reads it), the resolver that resolution reads for it (`resolver-pick.ts`), and whether that resolver itself accepts a
// `setContenthash` from the account. Approvals live in the resolver and differ between resolvers, so the last is asked of the resolver by
// running the very call at the newest verified block, never by reading a table that one resolver keeps. The call is the shape the resolver
// takes (`contenthash-forms.ts`), and is the call to send. The chain is reached through `ChainRead`, which this file does not build: it owns
// no node and no connection.

import { decodeFunctionResult, encodeFunctionData, parseAbi } from 'viem'
import type { Address, Hex } from 'viem'
import { namehash } from 'viem/ens'
import { ENS_REGISTRY, NAME_WRAPPER } from './owner.js'
import { CANNOT_FIND_RESOLVER, CANNOT_JUDGE_RESOLVER, CANNOT_READ_OWNER, CANNOT_READ_RESOLVER, V2_RESOLVER_REFUSES_OWNER } from './manager-words.js'
import { ensNameFromHost } from './name.js'
import { contenthashCall, contenthashIn, recordsOf, setContenthashCall, setterOf } from './contenthash-forms.js'
import type { Setter } from './contenthash-forms.js'
import { pickResolver } from './resolver-pick.js'
import type { ChainCall, ChainRead, ChainReply } from './chain-read.js'

export type { ChainAnswer, ChainCall, ChainRead, ChainReply } from './chain-read.js'
export type { Setter } from './contenthash-forms.js'
export { setContenthashCall }

const ZERO = '0x0000000000000000000000000000000000000000'

const registryAbi = parseAbi(['function owner(bytes32 node) view returns (address)'])
const wrapperAbi = parseAbi(['function ownerOf(uint256 id) view returns (address)'])

/** What the resolver's own call and its reasons say of a name, for the transaction and the sheet that follow. */
export interface Managed {
  readonly kind: 'ok'
  readonly name: string
  readonly node: Hex
  readonly resolver: Address
  readonly owner: Address
  readonly wrapped: boolean
  /** Which registry names the owner, and the name whose entry in it does. */
  readonly registry: 'v1' | 'v2'
  readonly entry: string
  /** The account controls the name, or the resolver accepts it as a manager the owner approved. */
  readonly via: 'owner' | 'approved'
  /** The shape of the resolver's setter, and the call the account was tried with, which is the call to send to `resolver`. */
  readonly setter: Setter
  readonly data: Hex
  /** A composite resolver handed the name to `resolver`, as the ENSv1 mirror does for a name still held in ENSv1. */
  readonly mirrored: boolean
  /** When the change would end the name's other records: it has none of its own and the resolver has a default (`inherited`), or it does not say. */
  readonly otherRecords?: 'inherited' | 'unknown'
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

export { CANNOT_FIND_RESOLVER, CANNOT_JUDGE_RESOLVER, CANNOT_READ_OWNER, CANNOT_READ_RESOLVER, V2_RESOLVER_REFUSES_OWNER }

const sameAddress = (left: string, right: string): boolean => left.toLowerCase() === right.toLowerCase()

function provenAt (replies: readonly ChainReply[]): { readonly proven: boolean, readonly block?: number } {
  const blocks = replies.map((reply) => reply.block).filter((block): block is number => block !== undefined)
  return { proven: replies.every((reply) => reply.proven), ...(blocks.length === 0 ? {} : { block: Math.min(...blocks) }) }
}

interface Held {
  readonly owner: Address
  readonly wrapped: boolean
  readonly registry: 'v1' | 'v2'
  readonly entry: string
}

function addressOf (reply: ChainReply, abi: typeof registryAbi | typeof wrapperAbi, functionName: string): Address | null {
  if (reply.kind !== 'data') return null
  try {
    return (decodeFunctionResult({ abi, functionName, data: reply.data } as never) as string).toLowerCase() as Address
  } catch {
    return null
  }
}

/** Who controls the name, and the replies that said so: undefined when nobody does, null when it could not be read. */
async function heldBy (read: ChainRead, name: string, replies: ChainReply[]): Promise<Held | undefined | null> {
  const node = namehash(name)
  const asked = async (call: ChainCall): Promise<ChainReply> => {
    const reply = await read(call)
    replies.push(reply)
    return reply
  }
  const registry = await asked({ to: ENS_REGISTRY, data: encodeFunctionData({ abi: registryAbi, functionName: 'owner', args: [node] }) })
  const held = addressOf(registry, registryAbi, 'owner')
  if (held === null) return null
  const wrapped = held === NAME_WRAPPER
  const owner = wrapped ? addressOf(await asked({ to: NAME_WRAPPER, data: encodeFunctionData({ abi: wrapperAbi, functionName: 'ownerOf', args: [BigInt(node)] }) }), wrapperAbi, 'ownerOf') : held
  if (owner === null) return null
  return owner === ZERO ? undefined : { owner, wrapped, registry: 'v1', entry: name }
}

/**
 * Whether `account` may set the contenthash of `name` to `hash`. The owner is the one the registries name; the resolver is the one resolution
 * reads; the resolver then runs the change as `account` without sending it, which is how an approved manager is told from a stranger on every
 * resolver. Throws a `ResolutionError` for a name that is not a `.eth` name in normal form, and whatever `read` throws for a read it could not
 * make; every other outcome is a value.
 */
export async function readManagement (read: ChainRead, name: string, account: Address, hash: Hex): Promise<Management> {
  ensNameFromHost(name)
  const replies: ChainReply[] = []
  const asked = async (call: ChainCall): Promise<ChainReply> => {
    const reply = await read(call)
    replies.push(reply)
    return reply
  }
  const held = await heldBy(read, name, replies)
  if (held === null) return { kind: 'unjudged', words: CANNOT_READ_OWNER }
  if (held === undefined) return { kind: 'not-manager', owner: ZERO }
  const owns = sameAddress(held.owner, account)
  const picked = await pickResolver(read, name)
  replies.push(...picked.replies)
  if (picked.kind === 'cannot') return { kind: 'unjudged', words: CANNOT_FIND_RESOLVER }
  if (picked.kind === 'none') return owns ? { kind: 'no-resolver' } : { kind: 'not-manager', owner: held.owner }
  const { resolver, mirrored } = picked
  const form = await setterOf(read, resolver)
  replies.push(form.reply)
  const { setter } = form
  const { node, data } = setContenthashCall(name, hash, setter)
  const heldNow = await asked(contenthashCall(resolver, name, setter))
  const tried = await asked({ to: resolver, from: account, data })
  const refused = held.registry === 'v2' ? V2_RESOLVER_REFUSES_OWNER : CANNOT_JUDGE_RESOLVER
  if (tried.kind !== 'data') return owns ? { kind: 'unjudged', words: refused } : { kind: 'not-manager', owner: held.owner }
  const previous = contenthashIn(heldNow, setter)
  if (previous === null) return { kind: 'unjudged', words: CANNOT_READ_RESOLVER }
  const records = setter === 'name' ? await recordsOf(read, resolver, name) : undefined
  if (records !== undefined) replies.push(...records.replies)
  return {
    kind: 'ok', name, node, resolver, owner: held.owner, wrapped: held.wrapped, registry: held.registry, entry: held.entry, via: owns ? 'owner' : 'approved', setter, data, mirrored,
    ...(records?.records === undefined ? {} : { otherRecords: records.records }), previous, ...provenAt(replies)
  }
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
  const picked = await pickResolver(read, name)
  if (picked.kind !== 'resolver') return { resolver: null, hash: null, ...provenAt(picked.replies) }
  const form = await setterOf(read, picked.resolver)
  const hashReply = await read(contenthashCall(picked.resolver, name, form.setter))
  return { resolver: picked.resolver, hash: contenthashIn(hashReply, form.setter), ...provenAt([...picked.replies, form.reply, hashReply]) }
}
