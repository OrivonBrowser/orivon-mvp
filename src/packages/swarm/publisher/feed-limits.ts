// What a site may spend of the person's storage through its feeds, and which references it may point a feed at without asking: two small records
// per caller, kept in the secret store beside the feed keys and removed with them. A record this version cannot read is left as it is, never acts
// and is never replaced: a count that cannot be read refuses the write, and a list that cannot be read vouches for no reference.

import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import type { PageVault } from './page-vault.js'

/** The most feeds one caller may have. Provisional: a site publishes under one or two (its own, a blog); eight leaves room and bounds the manifests a caller can stamp. */
export const MAX_FEEDS_PER_CALLER = 8
/** The most feed writes (a manifest or an update, each a few chunks) one caller may stamp on one batch in a day. Provisional: a site's own feed is written when it is published, a handful of times a day; one write in half an hour all day is far past that and fills a small batch in weeks, not minutes. */
export const MAX_FEED_WRITES_PER_DAY = 48
/** The most references kept as uploaded by one caller, newest last. Provisional: a feed points at the latest upload, and the ones before it are what a roll-back reaches. */
export const MAX_UPLOADED_REFERENCES = 32
/** The most batches whose stamps are counted for one caller. */
const MAX_COUNTED_BATCHES = 8
export const DAY_MS = 86_400_000

export type LimitVault = Pick<PageVault, 'get' | 'put' | 'has' | 'remove' | 'ids'>
/** `over` is the bound reached; `unreadable` a count this version cannot read; `failed` a count that could not be kept. */
export type Stamped = 'ok' | 'over' | 'unreadable' | 'failed'

export interface FeedLimits {
  /** Counts one write on `batchId` by `caller` against the day's bound and keeps the count, before the write is made. Nothing is counted past the bound. */
  stamp: (caller: string, batchId: string, now: number) => Promise<Stamped>
  /** Keeps `reference` as one `caller` uploaded. False when the list could not be kept. */
  noteUploaded: (caller: string, reference: string) => Promise<boolean>
  /** Whether `reference` is one `caller` uploaded, as far as the list can be read. */
  uploaded: (caller: string, reference: string) => Promise<boolean>
  /** Removes both records of `caller`, trying each; rejects if one could not be removed. */
  dropCaller: (caller: string) => Promise<void>
}

const VERSION = 1
const HEX64 = /^[0-9a-f]{64}$/
const sha = (text: string): string => bytesToHex(sha256(utf8ToBytes(text)))

/** The part of every id of `caller`'s records that names the caller, so no id names a site. */
export const callerHash = (caller: string): string => sha(`caller\n${caller}`).slice(0, 24)
const countsId = (caller: string): string => `fb-${callerHash(caller)}`
const listId = (caller: string): string => `fu-${callerHash(caller)}`

type Loaded = { readonly state: 'none' } | { readonly state: 'unreadable' } | { readonly state: 'ok', readonly body: Record<string, unknown> }

async function load (vault: LimitVault, id: string): Promise<Loaded> {
  const had = vault.has(id)
  const secret = await vault.get(id)
  if (secret === undefined) return had ? { state: 'unreadable' } : { state: 'none' }
  try {
    const body: unknown = JSON.parse(secret)
    if (typeof body !== 'object' || body === null || Array.isArray(body) || (body as Record<string, unknown>)['v'] !== VERSION) return { state: 'unreadable' }
    return { state: 'ok', body: body as Record<string, unknown> }
  } catch {
    return { state: 'unreadable' }
  }
}

const isReference = (value: unknown): value is string => typeof value === 'string' && HEX64.test(value)
const isStamp = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

/** The stamps in `list` still inside the day, a time later than `now` taken as `now` so a clock that was set back cannot hold a write off for longer than a day. */
function recent (list: readonly number[], now: number): number[] {
  return list.map((at) => Math.min(at, now)).filter((at) => now - at < DAY_MS)
}

export function createFeedLimits (vault: LimitVault): FeedLimits {
  const tails = new Map<string, Promise<unknown>>()
  /** Runs `work` as the only thing touching the record `id`: two writes at once would count one. */
  async function alone<T> (id: string, work: () => Promise<T>): Promise<T> {
    const before = tails.get(id) ?? Promise.resolve()
    const run = before.then(work, work)
    const tail = run.catch(() => undefined)
    tails.set(id, tail)
    tail.then(() => { if (tails.get(id) === tail) tails.delete(id) }).catch((error: unknown) => { console.error('[swarm-publish] a feed record queue could not be released:', error) })
    return await run
  }

  return {
    async stamp (caller, batchId, now) {
      const id = countsId(caller)
      const batch = sha(`batch\n${batchId}`).slice(0, 16)
      return await alone(id, async () => {
        const found = await load(vault, id)
        if (found.state === 'unreadable') return 'unreadable'
        const body = found.state === 'ok' ? found.body : { v: VERSION }
        const batches = body['batches'] ?? {}
        if (typeof batches !== 'object' || batches === null || Array.isArray(batches)) return 'unreadable'
        const counted = batches as Record<string, unknown>
        const mine = counted[batch] ?? []
        if (!Array.isArray(mine) || !(mine as unknown[]).every(isStamp)) return 'unreadable'
        const within = recent(mine as number[], now)
        if (within.length >= MAX_FEED_WRITES_PER_DAY) {
          // Times from the future are kept as now, so the day they hold a write off for begins when the clock was put right.
          if ((mine as number[]).some((at) => at > now)) await vault.put(id, JSON.stringify({ ...body, v: VERSION, batches: { ...counted, [batch]: within } }))
          return 'over'
        }
        const next: Record<string, unknown> = { ...counted, [batch]: [...within, now] }
        const ages = Object.entries(next).flatMap(([key, list]) => Array.isArray(list) && (list as unknown[]).every(isStamp) ? [{ key, newest: Math.max(0, ...(list as number[])) }] : [])
        for (const { key } of ages.sort((a, b) => b.newest - a.newest).slice(MAX_COUNTED_BATCHES)) delete next[key]
        return await vault.put(id, JSON.stringify({ ...body, v: VERSION, batches: next })) ? 'ok' : 'failed'
      })
    },

    async noteUploaded (caller, reference) {
      if (!HEX64.test(reference)) return false
      const id = listId(caller)
      return await alone(id, async () => {
        const found = await load(vault, id)
        if (found.state === 'unreadable') return false
        const body = found.state === 'ok' ? found.body : { v: VERSION }
        const kept = body['refs'] ?? []
        if (!Array.isArray(kept)) return false
        const next = [...(kept as unknown[]).filter((each) => each !== reference), reference]
        let excess = next.filter(isReference).length - MAX_UPLOADED_REFERENCES
        const trimmed = next.filter((each) => {
          if (excess <= 0 || !isReference(each)) return true
          excess -= 1
          return false
        })
        return await vault.put(id, JSON.stringify({ ...body, v: VERSION, refs: trimmed }))
      })
    },

    async uploaded (caller, reference) {
      const found = await load(vault, listId(caller))
      if (found.state !== 'ok') return false
      const kept = found.body['refs']
      return isReference(reference) && Array.isArray(kept) && (kept as unknown[]).includes(reference)
    },

    async dropCaller (caller) {
      let failed: unknown
      for (const id of [countsId(caller), listId(caller)]) {
        try {
          await vault.remove(id)
        } catch (error) {
          failed ??= error
        }
      }
      if (failed !== undefined) throw failed instanceof Error ? failed : new Error('a record of a feed could not be removed')
    }
  }
}
