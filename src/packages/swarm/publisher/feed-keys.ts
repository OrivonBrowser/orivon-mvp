// The keys of the feeds a site publishes under, one secp256k1 key for each caller and label, made here and sealed by the secret store (the
// vault: the package's secrets seal it). The node never sees one. The record is the key, the topic, the next index and the feed manifest's
// reference; its id in the vault is a hash of the caller and the label, so the file names neither. A record this version cannot read is kept as it
// is: it never signs, is never replaced, and is removed only when its caller's feeds are.

import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex as hexOf, utf8ToBytes } from '@noble/hashes/utils.js'
import { bytesToHex, hexToBytes } from 'viem'
import { feedOwnerOf, newFeedKey } from '../library/feed-update.js'
import type { PageVault } from './page-vault.js'
import { callerHash, createFeedLimits, MAX_FEEDS_PER_CALLER } from './feed-limits.js'
import type { FeedLimits } from './feed-limits.js'

/** What the keys are kept in: the page's vault, or anything with its surface (the browser's credential vault is one). */
export type FeedVault = Pick<PageVault, 'get' | 'put' | 'has' | 'remove' | 'ids' | 'persistent' | 'read'>

export interface FeedRecord {
  readonly key: Uint8Array
  /** The owner's address, lowercase hex without `0x`. */
  readonly owner: string
  readonly topic: string
  /** The index the next update is written at. */
  readonly next: bigint
  /** The index an update was begun at and not yet recorded as written: after a crash or an update whose end is unknown, the network says where the feed ends. */
  readonly pending?: bigint
  /** The reference of the feed manifest once it is posted. */
  readonly manifest?: string
  /** Whether the secret store keeps the key past this run. */
  readonly sealed: boolean
}

export type Found =
  | { readonly state: 'ok', readonly record: FeedRecord }
  | { readonly state: 'none' }
  /** Kept but this version cannot read it, or the store will not give it back. */
  | { readonly state: 'unreadable' }
  /** The browser or the store did not answer the read (it was asked for too much at once, it timed out, it failed): the record is not known to be the trouble, and the same call answers once the read does. */
  | { readonly state: 'refused' }
export type Made =
  | { readonly state: 'ok', readonly record: FeedRecord, readonly made: boolean }
  | { readonly state: 'unreadable' }
  | { readonly state: 'refused' }
  | { readonly state: 'failed' }
  /** The caller already has the most feeds it may have. */
  | { readonly state: 'full' }

/** How a write to a kept record ended: `true` when it is kept, `'refused'` when the browser refused the read the write starts from (nothing was written, the record stands as it was and the write is asked again once it has gone quiet), else `false`. Test `=== true`: `'refused'` is truthy. */
export type Written = boolean | 'refused'

const VERSION = 1
const HEX64 = /^[0-9a-f]{64}$/
const MAX_INDEX = 2n ** 64n - 1n
const sha = (text: string): string => hexOf(sha256(utf8ToBytes(text)))

/** The prefix every id of `caller` starts with, so the feeds of a caller can be listed without reading them. */
const callerPrefix = (caller: string): string => `fk-${callerHash(caller)}-`
/** The vault's name for the feed (`caller`, `label`): a hash of each, so the file names neither. */
export const feedIdOf = (caller: string, label: string): string => `${callerPrefix(caller)}${sha(`label\n${label}`).slice(0, 24)}`

function parsed (secret: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(secret)
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
  } catch {
    return undefined
  }
}

function recordOf (body: Record<string, unknown>, sealed: boolean): FeedRecord | undefined {
  const { v, key, topic, next, manifest, pending } = body
  if (v !== VERSION || typeof key !== 'string' || !HEX64.test(key) || typeof topic !== 'string' || !HEX64.test(topic)) return undefined
  if (typeof next !== 'number' || !Number.isSafeInteger(next) || next < 0) return undefined
  if (manifest !== undefined && (typeof manifest !== 'string' || !HEX64.test(manifest))) return undefined
  if (pending !== undefined && (typeof pending !== 'number' || !Number.isSafeInteger(pending) || pending < 0)) return undefined
  const bytes = hexToBytes(`0x${key}`)
  return { key: bytes, owner: feedOwnerOf(bytes), topic, next: BigInt(next), sealed, ...(manifest === undefined ? {} : { manifest }), ...(pending === undefined ? {} : { pending: BigInt(pending) }) }
}

export interface FeedKeys extends Pick<FeedLimits, 'stamp'> {
  find: (caller: string, label: string) => Promise<Found>
  /** The feed for `caller` and `label`, made when there is none and the caller has room for another; a kept record this version cannot read is never replaced. */
  create: (caller: string, label: string) => Promise<Made>
  /** Notes that an update at `index` is about to be written, before it is. False when the record could not be written. */
  markPending: (caller: string, label: string, index: bigint) => Promise<Written>
  /** Records that update `index` was written: the next is one past it, and never lower than it was, and nothing is pending. False when the record could not be written. */
  advance: (caller: string, label: string, index: bigint) => Promise<Written>
  /** Sets the next index outright and clears what was pending, as when the network says where the feed ends after the state was lost. */
  setNext: (caller: string, label: string, next: bigint) => Promise<Written>
  setManifest: (caller: string, label: string, manifest: string) => Promise<Written>
  /** How many keys of `caller` are kept, readable or not. */
  count: (caller: string) => Promise<number>
  /** The references of the feed manifests `caller` made, for each key this version can read; a feed whose manifest is not posted yet is left out. */
  manifests: (caller: string) => Promise<readonly string[]>
  /** Removes every key of `caller`, and the records of what it may spend and what it uploaded. Resolves to the number of keys; rejects if any could not be removed, after trying every one. */
  dropCaller: (caller: string) => Promise<number>
  /** Whether a key made now outlives this run. */
  sealed: () => Promise<boolean>
  /** Runs `work` as the only thing touching the feed of `caller` and `label`. */
  exclusive: <T>(caller: string, label: string, work: () => Promise<T>) => Promise<T>
}

export function createFeedKeys (vault: FeedVault): FeedKeys {
  const tails = new Map<string, Promise<unknown>>()
  const limits = createFeedLimits(vault)

  /** Runs `work` after the work before it under the same `id`, so it is the only thing touching what `id` names. */
  async function queued<T> (id: string, work: () => Promise<T>): Promise<T> {
    const before = tails.get(id) ?? Promise.resolve()
    const run = before.then(work, work)
    tails.set(id, run.catch(() => undefined))
    return await run
  }

  async function read (id: string): Promise<{ readonly found: Found, readonly body?: Record<string, unknown> }> {
    const got = await vault.read(id)
    if (got.state !== 'ok') return { found: { state: got.state } }
    const body = parsed(got.secret)
    const record = body === undefined ? undefined : recordOf(body, await vault.persistent())
    return record === undefined || body === undefined ? { found: { state: 'unreadable' } } : { found: { state: 'ok', record }, body }
  }

  /**
   * Rewrites the record of `id` with `change` applied to the members this version knows, carrying the rest. A write is a read and a put of the whole record, so the writes of one record take turns:
   * one that read before another put would put back what the other changed. Its turn is not the one `exclusive` gives, so an update that holds that one can write.
   */
  async function rewrite (id: string, change: (body: Record<string, unknown>, record: FeedRecord) => Record<string, unknown>): Promise<Written> {
    return await queued(`write ${id}`, async () => {
      const { found, body } = await read(id)
      if (found.state === 'refused') return 'refused'
      if (found.state !== 'ok' || body === undefined) return false
      return await vault.put(id, JSON.stringify(change(body, found.record)))
    })
  }

  return {
    stamp: limits.stamp,

    async find (caller, label) {
      return (await read(feedIdOf(caller, label))).found
    },

    async create (caller, label) {
      // One key is made at a time for a caller: two made at once would both count the room that is left.
      return await queued(callerPrefix(caller), async () => {
        const id = feedIdOf(caller, label)
        const { found } = await read(id)
        if (found.state === 'ok') return { state: 'ok', record: found.record, made: false }
        if (found.state === 'unreadable' || found.state === 'refused') return { state: found.state }
        const prefix = callerPrefix(caller)
        if (vault.ids().filter((one) => one.startsWith(prefix)).length >= MAX_FEEDS_PER_CALLER) return { state: 'full' }
        const key = newFeedKey()
        const topic = bytesToHex(crypto.getRandomValues(new Uint8Array(32))).slice(2)
        const body = { v: VERSION, key: bytesToHex(key).slice(2), topic, next: 0 }
        if (!await vault.put(id, JSON.stringify(body))) return { state: 'failed' }
        // The record is what was just kept: it is not read back, since a read of a sealed record is a call to the browser that its budget may refuse, and the key is kept either way.
        const record = recordOf(body, await vault.persistent())
        return record === undefined ? { state: 'failed' } : { state: 'ok', record, made: true }
      })
    },

    async markPending (caller, label, index) {
      if (index < 0n || index > BigInt(Number.MAX_SAFE_INTEGER)) return false
      return await rewrite(feedIdOf(caller, label), (body) => ({ ...body, pending: Number(index) }))
    },

    async advance (caller, label, index) {
      if (index < 0n || index >= BigInt(Number.MAX_SAFE_INTEGER)) return false
      return await rewrite(feedIdOf(caller, label), ({ pending: _, ...body }, record) => ({ ...body, next: Number(index + 1n > record.next ? index + 1n : record.next) }))
    },

    async setNext (caller, label, next) {
      if (next < 0n || next > MAX_INDEX || next > BigInt(Number.MAX_SAFE_INTEGER)) return false
      return await rewrite(feedIdOf(caller, label), ({ pending: _, ...body }) => ({ ...body, next: Number(next) }))
    },

    async setManifest (caller, label, manifest) {
      if (!HEX64.test(manifest)) return false
      return await rewrite(feedIdOf(caller, label), (body) => ({ ...body, manifest }))
    },

    async count (caller) {
      const prefix = callerPrefix(caller)
      return vault.ids().filter((id) => id.startsWith(prefix)).length
    },

    async manifests (caller) {
      const prefix = callerPrefix(caller)
      const found: string[] = []
      for (const id of vault.ids().filter((one) => one.startsWith(prefix))) {
        const { found: read1 } = await read(id)
        if (read1.state === 'ok' && read1.record.manifest !== undefined) found.push(read1.record.manifest)
      }
      return found
    },

    async dropCaller (caller) {
      const prefix = callerPrefix(caller)
      const ids = vault.ids().filter((id) => id.startsWith(prefix))
      let failed: unknown
      for (const id of ids) {
        try {
          await vault.remove(id)
        } catch (error) {
          failed ??= error
        }
      }
      try {
        await limits.dropCaller(caller)
      } catch (error) {
        failed ??= error
      }
      if (failed !== undefined) throw failed instanceof Error ? failed : new Error('a feed key could not be removed')
      return ids.length
    },

    sealed: async () => await vault.persistent(),

    async exclusive (caller, label, work) {
      return await queued(feedIdOf(caller, label), work)
    }
  }
}
