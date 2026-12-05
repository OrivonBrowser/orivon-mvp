// Whether an account may change where a `.eth` name points, judged from chain state: who controls the name (the registry that names its
// owner, as `owner.ts` reads it), the resolver that resolution reads for it (`resolver-pick.ts`), and whether that resolver itself accepts a
// `setContenthash` from the account. Approvals live in the resolver and differ between resolvers, so the last is asked of the resolver by
// running the very call at the newest verified block, never by reading a table that one resolver keeps. The call is the shape the resolver
// takes (`contenthash-forms.ts`), and is the call to send. The chain is reached through `ChainRead`, which this file does not build: it owns
// no node and no connection.

import { BaseError, ContractFunctionRevertedError, ContractFunctionZeroDataError } from 'viem'
import type { Address, Hex } from 'viem'
import { namehash } from 'viem/ens'
import { ownerAt } from '../integration/owner.js'
import type { OwnerAt } from '../integration/owner.js'
import { CANNOT_FIND_RESOLVER, CANNOT_JUDGE_RESOLVER, CANNOT_READ_OWNER, CANNOT_READ_RESOLVER, V2_RESOLVER_REFUSES_OWNER } from './manager-words.js'
import { ensNameFromHost } from '../integration/name.js'
import { contenthashCall, contenthashIn, recordsOf, setContenthashCall, setterOf } from '../integration/contenthash-forms.js'
import type { Setter } from '../integration/contenthash-forms.js'
import { pickResolver } from '../integration/resolver-pick.js'
import { chainClient, ChainLookup } from '../integration/chain-read.js'
import type { ChainCall, ChainRead, ChainReply } from '../integration/chain-read.js'

export type { ChainAnswer, ChainCall, ChainRead, ChainReply } from '../integration/chain-read.js'
export type { Setter } from '../integration/contenthash-forms.js'
export { setContenthashCall }

const ZERO = '0x0000000000000000000000000000000000000000'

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

/** Whether the owner could not be read because of what a contract answered (a revert, nothing, or an offchain lookup), not because the node could not answer. */
function ownerUnanswered (error: unknown): boolean {
  return error instanceof BaseError && error.walk((one) => one instanceof ContractFunctionRevertedError || one instanceof ContractFunctionZeroDataError || one instanceof ChainLookup) !== null
}

/**
 * Who controls the name, as `owner.ts` reads it through the same reads as the rest of the judgement: undefined when nobody does, null when
 * what the contracts answered does not say. A read the node could not make is not an answer, and throws.
 */
async function ownerOf (read: ChainRead, name: string, replies: ChainReply[]): Promise<(OwnerAt & { readonly owner: Address }) | undefined | null> {
  const unread: { failed: boolean, error?: unknown } = { failed: false }
  const { client, replies: made } = chainClient(async (call) => {
    try {
      return await read(call)
    } catch (error) {
      unread.failed = true
      unread.error = error
      throw error
    }
  })
  try {
    const at = await ownerAt(client, name)
    return at === undefined ? undefined : { ...at, owner: at.owner as Address }
  } catch (error) {
    if (unread.failed) throw unread.error
    if (ownerUnanswered(error)) return null
    throw error
  } finally {
    replies.push(...made)
  }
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
  const held = await ownerOf(read, name, replies)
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
