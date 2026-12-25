// The names a site hands the node to put and keep (`IPFS_0_3`'s `namePut`, `nameKept` and `nameUnkeep`), kept by the id of the site (`IntegrationCallContext.siteId`): the record its key signed, put to the network
// once or put again as long as the node runs. A site's names are its own: another id never lists, replaces or lets go of one, and a Clear of the site's data leaves them, since the id is the one a Clear keeps; the id a
// Delete ends takes its names with it (`forget`). The page checks the record itself (the key of the name signed it, it has not ended), keeps the one book (`SiteBook`: a name two sites keep is one name and one place in
// all, and the node holds one record of it, the highest sequence anyone gave), saves the book in its own durable storage and trusts the node to put and for nothing else: no key is handed in and none signs.
import { unmarshalIPNSRecord } from 'ipns'
import { checkSignedRecord } from '../library/ipns-record-check.js'
import { putNameOf } from '../library/put-name.js'
import { MAX_KEEP_EVERY_SECONDS, MAX_KEPT_LISTED, MAX_SITE_KEPT, MIN_KEEP_EVERY_SECONDS } from '../integration/keep-protocol.js'
import type { IpfsKept, IpfsPublished } from '../integration/keep-protocol.js'
import { lacksWords } from '../integration/keep-words.js'
import type { NodeFeature } from '../integration/keep-words.js'
import type { CodeReply } from '../../../protocols/verifier-host/protocol.js'
import type { DurableList } from './durable-list.js'
import { KEPT_NAMES_CARRY_VERSION } from '../kept-names-file.js'
import { fail, isCount, isFailure, jsonOf, prepare, statusFailure } from './keep.js'
import type { KeepDeps } from './keep.js'
import { SPACE, codeFailure } from './read.js'

/** The records the node holds in all: the book never holds more names than it. */
export const NODE_KEPT_RECORDS = 256
/** One name a site keeps, as the page's durable list holds it and the earlier file lists it: the id of the site, the name, the record its key signed (base64) and the seconds between puts. */
export interface HeldName {
  readonly site: string
  readonly name: string
  readonly record: string
  readonly every: number
}
/** How long the node is given to say what a kept name has done, which a list shows beside what the book holds and never waits long for. */
const STATE_MS = 5_000
/** How long the node is given to take or let go of one record, and how long after a node that could not be asked none is asked again. */
const NODE_DEADLINE_MS = 20_000
const PAUSE_MS = 60_000
/** What a put of a record a site keeps needs of the node: the routes, a put that keeps nothing, and a put that answers before it has finished. */
export const SITE_PUT_FEATURES: readonly NodeFeature[] = ['ipns-put', 'ipns-put-once', 'ipns-put-background']
/** The seconds between puts of a record when no keeper names one. */
const DEFAULT_PUT_EVERY_SECONDS = 12 * 60 * 60
/** The most names one carried file may hold: what the book holds at most. */
const MAX_CARRIED = NODE_KEPT_RECORDS * 16
/** The name of the book in the page's durable storage. */
export const KEPT_NAMES = 'kept-names'

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const safe = (value: bigint): number | undefined => value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : undefined

export function toBase64 (bytes: Uint8Array): string {
  let text = ''
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(text)
}
const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (char) => char.charCodeAt(0))

interface Kept {
  sequence: bigint
  validUntil: number
  /** When the node last took the record, in ms; 0 when it has not. */
  putAt: number
  bytes: Uint8Array
  /** The sites that keep it, by id, and the seconds each wants between two puts. */
  readonly sites: Map<string, number>
}

/** A name a site keeps, as the book lists it. */
export interface SiteKeep {
  readonly name: string
  readonly sequence: bigint
  readonly validUntil: number
  readonly every: number
  readonly bytes: Uint8Array
}

/** The names sites keep, by the id of each: pure data and decisions, with the clock handed in. */
export class SiteBook {
  private readonly names = new Map<string, Kept>()
  constructor (private readonly now: () => number = Date.now) {}

  count (): number { this.expire(); return this.names.size }
  highest (name: string): bigint | undefined { this.expire(); return this.names.get(name)?.sequence }

  /** Whether `site` may keep `name` put again: one it keeps already, always; a further one needs room in the site's own count and in the node's records. */
  room (site: string, name: string): 'ok' | 'site-full' | 'node-full' {
    this.expire()
    if (this.names.get(name)?.sites.has(site) === true) return 'ok'
    if (this.of(site).length >= MAX_SITE_KEPT) return 'site-full'
    return this.names.has(name) || this.names.size < NODE_KEPT_RECORDS ? 'ok' : 'node-full'
  }

  /** `site` keeps `name` at `sequence` (put again every `every` seconds), the node having taken the record. A record put once keeps nothing, but replaces the record of a name that is kept when it is not older. */
  keep (site: string, name: string, bytes: Uint8Array, sequence: bigint, validUntil: number, every?: number): void {
    this.expire()
    let held = this.names.get(name)
    if (held === undefined) {
      if (every === undefined) return
      held = { sequence, validUntil, putAt: this.now(), bytes, sites: new Map() }
      this.names.set(name, held)
    } else if (sequence >= held.sequence) Object.assign(held, { sequence, validUntil, bytes, putAt: this.now() })
    if (every !== undefined) held.sites.set(site, every)
  }

  /** `site` lets go of `name`: whether it kept it, and whether no one keeps it any more (the node is told to drop it). */
  unkeep (site: string, name: string): { readonly kept: boolean, readonly gone: boolean } {
    const held = this.names.get(name)
    if (held === undefined || !held.sites.delete(site)) return { kept: false, gone: false }
    if (held.sites.size > 0) return { kept: true, gone: false }
    this.names.delete(name)
    return { kept: true, gone: true }
  }

  /** Lets go of everything `site` keeps; the names no one else keeps are answered, for the node to drop. */
  forget (site: string): string[] { return this.of(site).filter((name) => this.unkeep(site, name).gone) }

  list (site: string): SiteKeep[] {
    this.expire()
    return this.of(site).map((name) => { const held = this.names.get(name) as Kept; return { name, sequence: held.sequence, validUntil: held.validUntil, every: held.sites.get(site) as number, bytes: held.bytes } })
  }

  every (): { readonly site: string, readonly keep: SiteKeep }[] {
    this.expire()
    return [...this.names].flatMap(([name, held]) => [...held.sites].map(([site, every]) => ({ site, keep: { name, sequence: held.sequence, validUntil: held.validUntil, every, bytes: held.bytes } })))
  }

  /** The seconds between puts the keepers of `name` ask for, the shortest; `replace` puts a site's new wish in place of its old one. */
  period (name: string, replace?: { readonly site: string, readonly every: number }): number | undefined {
    const wishes = [...(this.names.get(name)?.sites ?? [])].filter(([site]) => site !== replace?.site).map(([, every]) => every)
    if (replace !== undefined) wishes.push(replace.every)
    return wishes.length === 0 ? undefined : Math.min(...wishes)
  }

  taken (name: string, sequence: bigint): void {
    const held = this.names.get(name)
    if (held !== undefined && held.sequence === sequence) held.putAt = this.now()
  }

  private of (site: string): string[] { return [...this.names].filter(([, held]) => held.sites.has(site)).map(([name]) => name) }

  /** Drops the names whose record has ended: the node drops them itself and there is nothing to put again. */
  private expire (): void {
    const now = this.now()
    for (const [name, held] of [...this.names]) if (held.validUntil <= now) this.names.delete(name)
  }
}

export interface SiteNamesDeps {
  readonly node: KeepDeps
  /** The page's durable storage for the book: one entry per name a site keeps. */
  readonly store: DurableList
  /** Whether the names sites keep are put again: the person's switch for announcing. */
  readonly on: () => boolean
  readonly now?: () => number
  readonly log?: (line: string) => void
}

type Answer = Promise<CodeReply<{ published: IpfsPublished }>>

export interface SiteNames {
  /** Reads what an earlier run saved, once: the names whose record has not ended are kept again. Never rejects. */
  readonly load: () => Promise<void>
  readonly put: (site: string, name: string, record: Uint8Array, every: number | undefined, cancelled?: AbortSignal, deadlineMs?: number) => Answer
  readonly kept: (site: string, cancelled?: AbortSignal) => Answer
  readonly unkeep: (site: string, name: string) => Promise<CodeReply<{ published: IpfsPublished }>>
  /** The names `site` kept are let go of, as a Delete of the site does: false while the node has not let go of one, which the next call asks for again. */
  readonly forget: (site: string) => Promise<boolean>
  /** The node has started: each name sites keep is put to it again, and one it could not be asked to take is put again after a pause. */
  readonly nodeReady: () => void
  /** How many names sites keep, for the node's hold. */
  readonly count: () => number
  /** Keeps the names an earlier version's file held, as the browser offers them (`../kept-names-file.ts`), each under the id of the site it is for: all of them or none, and a name this page holds already is its own and is left as it is. */
  readonly take: (text: string) => Promise<'carried' | 'failed'>
  /** Resolves when the work started so far has ended: for a test. */
  readonly settled: () => Promise<void>
}

export function createSiteNames (deps: SiteNamesDeps): SiteNames {
  const now = deps.now ?? Date.now
  const book = new SiteBook(now)
  const log = deps.log ?? (() => {})
  let pausedUntil = 0
  let loaded: Promise<void> | undefined
  let queue: Promise<void> = Promise.resolve()
  const enqueue = (work: () => Promise<void>): void => { queue = queue.then(work).catch((error: unknown) => { log(`keeping a name findable failed: ${error instanceof Error ? error.message : String(error)}`) }) }

  /** Written after every change, one write after the one before: what the page answered for is what a restart finds. A write that failed is said once per change, and the answer stands. */
  const save = async (): Promise<void> => {
    const held = book.every().map(({ site, keep }): string => JSON.stringify({ site, name: keep.name, record: toBase64(keep.bytes), every: keep.every } satisfies HeldName))
    try { await deps.store.write(held) } catch { log('[ipfs-node] the names sites keep could not be written down') }
  }
  let writing: Promise<void> = Promise.resolve()
  const saved = async (): Promise<void> => { writing = writing.then(save, save); await writing }

  const load = async (): Promise<void> => {
    let entries: readonly string[]
    try { entries = await deps.store.read() } catch { log('[ipfs-node] the names sites kept could not be read'); return }
    for (const text of entries) {
      try {
        const entry = JSON.parse(text) as Partial<HeldName>
        if (typeof entry.site !== 'string' || !SPACE.test(entry.site) || typeof entry.name !== 'string' || typeof entry.record !== 'string' || typeof entry.every !== 'number') continue
        const bytes = fromBase64(entry.record)
        const record = unmarshalIPNSRecord(bytes)
        const validUntil = Date.parse(record.validity)
        if (!Number.isFinite(validUntil) || validUntil <= now() || book.room(entry.site, entry.name) !== 'ok') continue
        book.keep(entry.site, entry.name, bytes, record.sequence, validUntil, entry.every)
      } catch { /* an entry this build cannot read is left out */ }
    }
  }

  /** One turn for each name: a put and a let-go of one name never cross. */
  const turns = new Map<string, Promise<unknown>>()
  async function inTurn<T> (name: string, work: () => Promise<T>): Promise<T> {
    const next = (turns.get(name) ?? Promise.resolve()).then(work)
    const over: Promise<void> = next.then(() => {}, () => {}).then(() => { if (turns.get(name) === over) turns.delete(name) })
    turns.set(name, over)
    return await next
  }

  /** The node taking `name`'s record: `later` when it could not be asked or was too busy, `refused` when it said no. `every` is the seconds the node waits before it puts the record again. */
  async function putToNode (name: string, bytes: Uint8Array, every: number): Promise<'taken' | 'refused' | 'later'> {
    if (now() < pausedUntil) return 'later'
    try {
      const ready = await prepare(deps.node, undefined, SITE_PUT_FEATURES, undefined, NODE_DEADLINE_MS, { anonymous: true })
      if (isFailure(ready)) { pausedUntil = now() + PAUSE_MS; return 'later' }
      const response = await deps.node.send(`${ready.endpoint}/orivon/ipns/put`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, record: toBase64(bytes), republishSeconds: every, background: true }), signal: ready.signal })
      await response.body?.cancel()
      // A 409 is the node holding a newer record of the name already: it is kept, only not by this one.
      if (response.ok || response.status === 409) return 'taken'
      log(`the node did not keep a record that was handed to it: it answered ${String(response.status)}`)
      return response.status === 429 || response.status >= 500 ? 'later' : 'refused'
    } catch (error) {
      log(`a record could not be handed to the node: ${error instanceof Error ? error.message : String(error)}`)
      return 'later'
    }
  }

  /** The names the node has not taken since it started, and the timer that puts them again. */
  const missed = new Set<string>()
  let again: ReturnType<typeof setTimeout> | undefined

  /** Puts each kept name to the node, or only those of `only`. */
  async function handOver (only?: ReadonlySet<string>): Promise<void> {
    await ready()
    const latest = new Map<string, SiteKeep>()
    for (const { keep } of book.every()) latest.set(keep.name, keep)
    missed.clear()
    for (const keep of latest.values()) {
      if (only !== undefined && !only.has(keep.name)) continue
      await inTurn(keep.name, async () => {
        // Let go of, or replaced by a newer put, since the list was read: there is nothing of this one to put.
        if (book.highest(keep.name) !== keep.sequence) return
        const outcome = await putToNode(keep.name, keep.bytes, book.period(keep.name) ?? DEFAULT_PUT_EVERY_SECONDS)
        if (outcome === 'taken') book.taken(keep.name, keep.sequence)
        else if (outcome === 'later') missed.add(keep.name)
      })
    }
    if (missed.size > 0) {
      again ??= setTimeout(() => {
        again = undefined
        pausedUntil = 0
        if (deps.on()) enqueue(async () => { await handOver(new Set(missed)) })
      }, PAUSE_MS)
    }
  }

  /** Whether the node no longer keeps `name` for anyone: a name kept again since it was let go of is not dropped. Never rejects. */
  async function letGo (name: string): Promise<boolean> {
    return await inTurn(name, async () => {
      if (book.highest(name) !== undefined) return true
      try {
        const ready = await prepare(deps.node, undefined, 'ipns-put', undefined, NODE_DEADLINE_MS, { anonymous: true })
        // A node that cannot put records holds none.
        if (isFailure(ready)) return !ready.ok && ready.reason === lacksWords('ipns-put')
        const response = await deps.node.send(`${ready.endpoint}/orivon/ipns/kept/${encodeURIComponent(name)}`, { method: 'DELETE', signal: ready.signal })
        await response.body?.cancel()
        if (response.ok || response.status === 404) return true
        log(`the node did not let go of a kept record: it answered ${String(response.status)}`)
      } catch (error) {
        log(`the node could not be asked to let go of a kept record: ${error instanceof Error ? error.message : String(error)}`)
      }
      return false
    })
  }
  const letGoOf = (names: readonly string[]): void => { if (names.length > 0) enqueue(async () => { for (const name of names) await letGo(name) }) }
  /** The names of each ended site that the node has not let go of. In memory: a node that starts again holds only what it is handed again. */
  const owed = new Map<string, Set<string>>()

  /** What the node says it has done with each name it keeps: when a peer last took it and how many hold it. Whatever it cannot say is left out. */
  async function stateOf (cancelled: AbortSignal | undefined): Promise<Map<string, { readonly published?: number, readonly peers?: number }>> {
    const state = new Map<string, { readonly published?: number, readonly peers?: number }>()
    try {
      const ready = await prepare(deps.node, undefined, 'ipns-put', cancelled, STATE_MS, { anonymous: true })
      if (isFailure(ready)) return state
      const response = await deps.node.send(`${ready.endpoint}/orivon/ipns/kept`, { method: 'GET', headers: {}, signal: ready.signal })
      if (!response.ok) { await response.body?.cancel(); return state }
      const said = await jsonOf(response)
      for (const entry of isRecord(said) && Array.isArray(said['kept']) ? said['kept'] : []) {
        if (!isRecord(entry) || typeof entry['name'] !== 'string') continue
        const { published, peers } = entry
        state.set(entry['name'], { ...(isCount(published) && published > 0 && { published }), ...(isCount(peers) && { peers }) })
      }
    } catch { /* the list is what the book holds; the node's state only adds to it */ }
    return state
  }

  const ready = async (): Promise<void> => { loaded ??= load(); await loaded }

  return {
    load: ready,
    async put (site, rawName, record, every, cancelled, deadlineMs) {
      await ready()
      const name = putNameOf(rawName)
      if (name === undefined) return fail('refused', 'the name is not an IPNS key in its canonical base36 spelling')
      if (!SPACE.test(site)) return fail('refused', 'names are kept only for the site that asks')
      if (!(record instanceof Uint8Array)) return fail('refused', 'the record is not bytes')
      if (every !== undefined && !(Number.isSafeInteger(every) && every >= MIN_KEEP_EVERY_SECONDS && every <= MAX_KEEP_EVERY_SECONDS)) return fail('refused', `a name is put again every ${String(MIN_KEEP_EVERY_SECONDS)} to ${String(MAX_KEEP_EVERY_SECONDS)} seconds`)
      const checked = await checkSignedRecord(name, record, now)
      if (!checked.ok) return fail('refused', checked.reason)
      const { sequence, validUntil } = checked.record
      if (every !== undefined) {
        const room = book.room(site, name)
        if (room === 'site-full') return fail('limit', `a site keeps at most ${String(MAX_SITE_KEPT)} names`)
        if (room === 'node-full') return fail('limit', 'the node keeps as many records as it can')
      }
      const highest = book.highest(name)
      const seen = highest === undefined ? undefined : safe(highest)
      if (highest !== undefined && sequence < highest) return { ok: true, published: { op: 'name-put', verdict: 'stale', ...(seen !== undefined && { highest: seen }) } }
      const node = await prepare(deps.node, undefined, SITE_PUT_FEATURES, cancelled, deadlineMs, { anonymous: true })
      if (isFailure(node)) return node
      return await inTurn(name, async (): Answer => {
        try {
          const body = { name, record: toBase64(record), republishSeconds: book.period(name, every === undefined ? undefined : { site, every }) ?? 0, background: true }
          const response = await deps.node.send(`${node.endpoint}/orivon/ipns/put`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: node.signal })
          if (response.status === 409) {
            const said = await jsonOf(response).catch(() => undefined)
            const newer = isRecord(said) && isCount(said['highest']) ? said['highest'] : undefined
            return { ok: true, published: { op: 'name-put', verdict: 'stale', ...(newer !== undefined && { highest: newer }) } }
          }
          // A 400 is the node saying the record does not verify, which the page has checked: the site's to fix.
          if (response.status === 400) { await response.body?.cancel(); return fail('refused', 'the node would not take that record') }
          if (!response.ok) return await statusFailure(response, 'the record')
          const said = await jsonOf(response)
          if (!isRecord(said) || !isCount(said['sequence']) || BigInt(said['sequence']) !== sequence || !isCount(said['peers']) || (said['put'] !== 'done' && said['put'] !== 'pending')) return fail('unavailable', 'the node answered a put with something unexpected')
          const checkedBy = said['sequenceChecked'] === 'local' ? 'local' : 'network'
          book.keep(site, name, record, sequence, validUntil, every)
          // A record put once replaces the one of a name that is kept, which is written down too.
          if (every !== undefined || book.highest(name) !== undefined) await saved()
          const exact = safe(sequence)
          return { ok: true, published: { op: 'name-put', verdict: 'ok', ...(exact !== undefined && { sequence: exact }), validUntil, checked: checkedBy, put: said['put'], ...(said['put'] === 'done' && { peers: said['peers'] }) } }
        } catch (error) {
          if (node.signal.aborted) return fail('unavailable', 'the put was stopped, or did not finish in the time this call was given')
          return codeFailure(error)
        }
      })
    },
    async kept (site, cancelled) {
      await ready()
      const mine = book.list(site).sort((a, b) => a.name < b.name ? -1 : 1).slice(0, MAX_KEPT_LISTED)
      const state = mine.length === 0 ? new Map() : await stateOf(cancelled)
      const listed = mine.map((keep): IpfsKept => {
        const sequence = safe(keep.sequence)
        return { name: keep.name, value: unmarshalIPNSRecord(keep.bytes).value, ...(sequence !== undefined && { sequence }), validUntil: keep.validUntil, every: keep.every, ...state.get(keep.name) }
      })
      return { ok: true, published: { op: 'name-kept', kept: listed } }
    },
    async unkeep (site, rawName) {
      await ready()
      const name = putNameOf(rawName)
      if (name === undefined) return fail('refused', 'the name is not an IPNS key in its canonical base36 spelling')
      const outcome = book.unkeep(site, name)
      if (outcome.gone) letGoOf([name])
      if (outcome.kept) await saved()
      return { ok: true, published: { op: 'name-unkeep', kept: outcome.kept } }
    },
    async forget (site) {
      await ready()
      const kept = book.list(site).length
      const left = new Set([...owed.get(site) ?? [], ...book.forget(site)])
      if (left.size > 0) owed.set(site, left)
      if (kept > 0) await saved()
      for (const name of left) if (await letGo(name)) left.delete(name)
      if (left.size === 0) owed.delete(site)
      return left.size === 0
    },
    nodeReady () {
      if (!deps.on()) return
      enqueue(async () => { await handOver() })
    },
    take: async (text) => {
      await ready()
      let offered: unknown
      try { offered = JSON.parse(text) } catch { return 'failed' }
      const { v, held: listed } = (isRecord(offered) ? offered : {}) as { v?: unknown, held?: unknown }
      if (v !== KEPT_NAMES_CARRY_VERSION || !Array.isArray(listed) || listed.length > MAX_CARRIED) return 'failed'
      const fresh: Array<HeldName & { readonly bytes: Uint8Array, readonly sequence: bigint, readonly validUntil: number }> = []
      for (const entry of listed as unknown[]) {
        if (!isRecord(entry)) return 'failed'
        const { site, name, record, every } = entry
        if (typeof site !== 'string' || !SPACE.test(site) || typeof name !== 'string' || typeof record !== 'string' || typeof every !== 'number' || !Number.isSafeInteger(every)) return 'failed'
        try {
          const bytes = fromBase64(record)
          const unmarshalled = unmarshalIPNSRecord(bytes)
          const validUntil = Date.parse(unmarshalled.validity)
          // A name whose record has ended is nothing to put again; it goes with the file.
          if (!Number.isFinite(validUntil) || validUntil <= now()) continue
          fresh.push({ site, name, record, every, bytes, sequence: unmarshalled.sequence, validUntil })
        } catch { return 'failed' }
      }
      // The book takes each name its site may keep; the durable list is written with the whole book, and a write that fails takes them back, so the page keeps none and the browser keeps the file. A name the book
      // has no room for is never dropped with the file: the move answers `failed` and takes back what it added, so every name stays in the browser's file until the book can hold them all.
      const held = new Set(book.every().map(({ site, keep }) => `${site}\0${keep.name}`))
      const added: typeof fresh = []
      for (const entry of fresh) {
        if (held.has(`${entry.site}\0${entry.name}`)) continue
        if (book.room(entry.site, entry.name) !== 'ok') {
          for (const done of added) book.unkeep(done.site, done.name)
          return 'failed'
        }
        book.keep(entry.site, entry.name, entry.bytes, entry.sequence, entry.validUntil, entry.every)
        held.add(`${entry.site}\0${entry.name}`)
        added.push(entry)
      }
      try {
        await deps.store.write(book.every().map(({ site, keep }): string => JSON.stringify({ site, name: keep.name, record: toBase64(keep.bytes), every: keep.every } satisfies HeldName)))
      } catch {
        for (const entry of added) book.unkeep(entry.site, entry.name)
        return 'failed'
      }
      return 'carried'
    },
    count: () => book.count(),
    settled: async () => { await queue }
  }
}
