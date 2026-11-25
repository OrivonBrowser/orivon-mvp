// Keeping findable the IPNS names the node holds for others: the record a page's read proved, and the record a site hands in with `namePut` and `every`. The node puts
// each to the network again every few hours while it runs, so a name does not vanish a day or two after its publisher's computer went off. The record is the key holder's
// own, checked before it got here, and the node never makes a new one: the next record is the publisher's to sign. What is kept is bounded by `kept-names.ts`, and a node
// that does not advertise `ipns-put` is asked for nothing. See DESIGN.md for what this does and does not promise.

import { unmarshalIPNSRecord } from 'ipns'
import { INTERNAL_PARTITION } from './keep-protocol.js'
import type { HeldName } from './keep-protocol.js'
import { isFailure, prepare } from './ipfs-keep.js'
import type { Feature, KeepDeps } from './ipfs-keep.js'
import { CODE_PARTITION } from './code-reads.js'
import { KEPT_PUT_EVERY_SECONDS, KeptNames } from './kept-names.js'
import type { KeptLimits, RecentRecords, SiteKeep, SiteLimits } from './kept-names.js'
import type { TunnelRoute } from './protocol.js'

/** How long the node is given to take or let go of one record. */
const NODE_DEADLINE_MS = 20_000
/** How long after a node that could not be asked (it is off, or keeps no records) none is asked again: the next read does not make the host ask the node at once. */
const PAUSE_MS = 60_000
/** What a put of a record a site keeps needs of the node: the routes, a put that keeps nothing, and a put that answers before it has finished. A node without all three is asked nothing of it. */
export const SITE_PUT_FEATURES: readonly Feature[] = ['ipns-put', 'ipns-put-once', 'ipns-put-background']

export interface NameKeeper {
  /** A read for `principal` proved `name` at `sequence`: keeps it findable, unless the switch is off or the bounds say no. Never waits, and never fails the read. */
  read: (principal: string, route: TunnelRoute | undefined, name: string, sequence: bigint) => void
  /** How many names are kept now. */
  count: () => number
  /** The person's switch for the names pages read. Off lets go of every name a read keeps. */
  switchTo: (on: boolean) => void
  /** The site `principal` is deleted: what its reads alone kept is let go. */
  forgetPrincipal: (principal: string) => void
  /** The book of names sites keep (`namePut` with `every`), shared with the reads' so that the node holds one record of a name. */
  readonly sites: SiteNames
  /** Resolves when the work started so far has ended: for a test. */
  settled: () => Promise<void>
}

/** What the sites that keep names ask of the book, and what restarts it. */
export interface SiteNames {
  /** Whether `site` may keep one more name, and the highest sequence the book holds of `name`. */
  room: (site: string, name: string) => 'ok' | 'site-full' | 'node-full'
  highest: (name: string) => bigint | undefined
  /** The seconds the node waits between puts of `name` once `site` asks for `every` (none: as it is now): the shortest any keeper wants, or undefined when no one keeps it, which a put keeps nothing of. */
  everyFor: (site: string, name: string, every: number | undefined) => number | undefined
  /** The node took `site`'s record of `name`: the site keeps it from now on when it asked for `every`; a record put once keeps nothing. */
  keep: (site: string, name: string, bytes: Uint8Array, sequence: bigint, validUntil: number, every: number | undefined) => void
  /** `site` lets go of `name`: whether it kept it. The node is told to drop the record once no site and no read keeps it. */
  unkeep: (site: string, name: string) => boolean
  /** `site` is deleted, or its names are owed: lets go of every name it keeps and answers how many. */
  forget: (site: string) => number
  kept: (site: string) => SiteKeep[]
  /** Whether the names sites keep are put again: the person's switch for announcing. */
  switchTo: (on: boolean) => void
  /** The node has started or restarted: it forgot what it kept, so each name sites keep is put to it again. */
  nodeReady: () => void
  /** What the profile saves. */
  held: () => HeldName[]
}

export interface KeeperOptions {
  readonly on: boolean
  readonly limits?: KeptLimits
  readonly site?: SiteLimits
  readonly now?: () => number
  /** Called with the count of kept names whenever it changes. */
  readonly changed?: (count: number) => void
  /** The names sites kept in an earlier run, from the profile; and whether they are put again at all (the person's switch for announcing). */
  readonly siteNames?: { readonly on: boolean, readonly held: readonly HeldName[] }
  /** Called with every name sites keep whenever that changes, for the profile to save. */
  readonly heldChanged?: (held: readonly HeldName[]) => void
  readonly log?: (line: string) => void
}

/** A name a site kept, as the profile saved it, or undefined when it is no record this build can read now. */
function savedKeep (entry: HeldName): { readonly bytes: Uint8Array, readonly sequence: bigint, readonly validUntil: number } | undefined {
  try {
    const bytes = Uint8Array.from(Buffer.from(entry.record, 'base64'))
    const record = unmarshalIPNSRecord(bytes)
    const validUntil = Date.parse(record.validity)
    return Number.isFinite(validUntil) ? { bytes, sequence: record.sequence, validUntil } : undefined
  } catch {
    return undefined
  }
}

export function createNameKeeper (deps: KeepDeps, recent: RecentRecords, options: KeeperOptions): NameKeeper {
  const now = options.now ?? Date.now
  const books = new KeptNames(options.limits, now, options.site)
  const log = options.log ?? ((line: string): void => { console.error(`[verifier] ${line}`) })
  let on = options.on
  let sitesOn = options.siteNames?.on ?? true
  let pausedUntil = 0
  let said = 0
  let savedAs = JSON.stringify(options.siteNames?.held ?? [])
  let queue: Promise<void> = Promise.resolve()

  const heldNow = (): HeldName[] => books.everySiteKeep().flatMap(({ site, keep }) => keep.bytes === undefined ? [] : [{ site, name: keep.name, record: Buffer.from(keep.bytes).toString('base64'), every: keep.every }])

  const tell = (): void => {
    const count = books.count()
    if (count !== said) {
      said = count
      options.changed?.(count)
    }
    const held = heldNow()
    const signature = JSON.stringify(held)
    if (signature === savedAs) return
    savedAs = signature
    options.heldChanged?.(held)
  }

  const enqueue = (work: () => Promise<void>): void => {
    queue = queue.then(work).catch((error: unknown) => { log(`keeping a name findable failed: ${error instanceof Error ? error.message : String(error)}`) }).then(tell)
  }

  /** The node taking `name`'s record, or the reason it did not (`false`: it was not asked, or it said no). `every` is the seconds the node waits before it puts the record again. */
  async function put (route: TunnelRoute | undefined, name: string, bytes: Uint8Array, every: number, features: Feature | readonly Feature[] = 'ipns-put'): Promise<boolean> {
    if (now() < pausedUntil) return false
    const ready = await prepare(deps, INTERNAL_PARTITION, route, features, undefined, NODE_DEADLINE_MS)
    if (isFailure(ready)) {
      pausedUntil = now() + PAUSE_MS
      return false
    }
    const body = { name, record: Buffer.from(bytes).toString('base64'), republishSeconds: every, ...(features !== 'ipns-put' && { background: true }) }
    const response = await ready.write(`${ready.endpoint}/orivon/ipns/put`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ready.signal })
    await response.body?.cancel()
    // A 409 is the node holding a newer record of the name already: it is kept, only not by this one.
    if (response.ok || response.status === 409) return true
    log(`the node did not keep a record that was handed to it: it answered ${String(response.status)}`)
    return false
  }

  async function letGo (name: string): Promise<void> {
    const ready = await prepare(deps, INTERNAL_PARTITION, undefined, 'ipns-put', undefined, NODE_DEADLINE_MS)
    if (isFailure(ready)) return
    const response = await ready.write(`${ready.endpoint}/orivon/ipns/kept/${encodeURIComponent(name)}`, { method: 'DELETE', signal: ready.signal })
    await response.body?.cancel()
  }

  const letGoOf = (names: readonly string[]): void => {
    if (names.length > 0) enqueue(async () => { for (const name of names) await letGo(name) })
  }

  /** The period a put of `name` is asked for: the shortest any keeper wants. */
  const periodOf = (name: string): number => books.periodOf(name) ?? KEPT_PUT_EVERY_SECONDS

  // Names kept in an earlier run are in the book at once, and put to the node when it is ready: a put of them waits for the node, and no call of a page does.
  for (const entry of options.siteNames?.held ?? []) {
    const saved = CODE_PARTITION.test(entry.site) ? savedKeep(entry) : undefined
    if (saved === undefined || saved.validUntil <= now() || books.siteRoom(entry.site, entry.name) !== 'ok') continue
    books.keepSite(entry.site, entry.name, saved.bytes, saved.sequence, saved.validUntil, entry.every)
  }

  const sites: SiteNames = {
    room: (site, name) => books.siteRoom(site, name),
    highest: (name) => books.highest(name),
    everyFor: (site, name, every) => books.periodOf(name, every === undefined ? undefined : { site, every }),
    keep: (site, name, bytes, sequence, validUntil, every) => {
      books.keepSite(site, name, bytes, sequence, validUntil, every)
      tell()
    },
    unkeep: (site, name) => {
      const outcome = books.unkeepSite(site, name)
      if (outcome.gone) letGoOf([name])
      tell()
      return outcome.kept
    },
    forget: (site) => {
      const kept = books.siteKeeps(site).length
      letGoOf(books.forgetSite(site))
      tell()
      return kept
    },
    kept: (site) => books.siteKeeps(site),
    switchTo: (next) => { sitesOn = next },
    nodeReady: () => {
      if (!sitesOn) return
      const every = new Map<string, SiteKeep>()
      for (const { keep } of books.everySiteKeep()) every.set(keep.name, keep)
      if (every.size === 0) return
      enqueue(async () => {
        for (const keep of every.values()) {
          if (keep.bytes === undefined) continue
          if (await put(undefined, keep.name, keep.bytes, periodOf(keep.name), SITE_PUT_FEATURES)) books.taken(keep.name, keep.sequence)
        }
      })
    },
    held: heldNow
  }
  tell()

  return {
    read (principal, route, name, sequence) {
      if (!on) return
      const record = recent.take(name, sequence)
      if (record === undefined) return
      const admission = books.admit(principal, name, sequence, record.validUntil, record.bytes)
      if (!admission.put && admission.release.length === 0) return
      enqueue(async () => {
        for (const gone of admission.release) await letGo(gone)
        if (!admission.put) return
        if (await put(route, name, record.bytes, periodOf(name))) books.taken(name, sequence)
        else books.failed(name)
      })
    },
    count: () => books.count(),
    switchTo (next) {
      if (next === on) return
      on = next
      if (!next) {
        letGoOf(books.clear())
        tell()
      }
    },
    forgetPrincipal (principal) {
      letGoOf(books.forgetPrincipal(principal))
      tell()
    },
    sites,
    settled: async () => { await queue }
  }
}
