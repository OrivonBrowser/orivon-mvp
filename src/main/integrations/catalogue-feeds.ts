// The catalogue feeds of this profile, read ahead of any need. A catalogue row names a feed by the content identifier of
// the file; the file is fetched once through the function it is handed (in the app, the verifier, which checks every block
// against the identifier), kept as `<profile>/integrations/feeds/<cid>.json` and used for as long as a row declares that
// identifier; a file an earlier reader of the format kept is offered until the feed is fetched again. A row that declares
// another one is a different file. Nothing is asked of any server when a need arises, so what a person needed is known to no catalogue.
import { mkdirSync } from 'node:fs'
import { readdir, readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { MAX_FEED_BYTES, contentAddress, parseCatalogueFeed, parseKeptFeedText, serializeCatalogueFeed } from '../../integrations/catalogue-feed.js'
import type { Catalogue, CatalogueFeed } from '../../integrations/catalogue-feed.js'
import type { FetchedJson } from '../browsing/score-provider-client.js'
import { INTEGRATIONS_DIR } from './stored-file.js'
import type { Log } from './stored-file.js'

export const FEEDS_DIR = 'feeds'
/** A feed that could not be fetched is not asked for again sooner than this. */
const RETRY_AFTER_MS = 10 * 60_000
const CACHED_FILE = /^([a-z2-7A-Z0-9]{20,200})\.json$/

/** One catalogue row of the registry, as the feeds need it. */
export interface CatalogueRow {
  readonly id: string
  readonly name: string
  readonly on: boolean
  /** Where its entries come from: a feed already in memory (a built-in), or the address its declaration gave. */
  readonly source: { readonly feed: CatalogueFeed } | { readonly address: string }
}

export interface CatalogueFeedsDeps {
  /** The profile folder; a private session passes none and so reads and keeps nothing. */
  readonly userData: string | null
  /** Every catalogue row of the registry, in the person's order. */
  readonly rows: () => readonly CatalogueRow[]
  /** Reads an address as JSON. Only ever called with `ipfs://<cid>`. */
  readonly fetchJson: (url: string) => Promise<FetchedJson>
  readonly now?: () => number
  readonly log?: Log
}

export interface CatalogueFeeds {
  /** The catalogues of the rows that are on, in the person's order, from what is held. It asks no one for anything. */
  readonly catalogues: () => Promise<readonly Catalogue[]>
  /** Fetches the feeds of the rows that are on and are not held yet, then drops the files no row declares. */
  readonly refresh: () => Promise<void>
}

export function createCatalogueFeeds (deps: CatalogueFeedsDeps): CatalogueFeeds {
  const log: Log = deps.log ?? ((message: string) => { console.warn(message) })
  const now = deps.now ?? Date.now
  const folder = deps.userData === null ? null : join(deps.userData, INTEGRATIONS_DIR, FEEDS_DIR)
  const held = new Map<string, CatalogueFeed>()
  /** The feeds held from a file an earlier reader kept: offered as they are, and fetched again, since that reader left out what it could not read. */
  const earlierReader = new Set<string>()
  const failedAt = new Map<string, number>()
  let running: Promise<void> | undefined
  let asked = false

  /** The feed of a content identifier from memory or from its file, or undefined. */
  async function heldFeed (cid: string): Promise<CatalogueFeed | undefined> {
    const known = held.get(cid)
    if (known !== undefined || folder === null) return known
    let text: string
    try {
      text = await readFile(join(folder, `${cid}.json`), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`[integrations] a catalogue feed could not be read: ${String(error)}`)
      return undefined
    }
    const parsed = parseKeptFeedText(text)
    if (!parsed.ok) {
      log(`[integrations] a kept catalogue feed is not usable and will be fetched again: ${parsed.reason}`)
      return undefined
    }
    held.set(cid, parsed.feed)
    if (!parsed.current) earlierReader.add(cid)
    return parsed.feed
  }

  async function fetchFeed (address: string, cid: string): Promise<void> {
    const fetched = await deps.fetchJson(address)
    if (fetched.kind !== 'ok') {
      failedAt.set(cid, now())
      return
    }
    const parsed = JSON.stringify(fetched.body).length > MAX_FEED_BYTES ? { ok: false as const, reason: 'the feed is larger than 1 MiB' } : parseCatalogueFeed(fetched.body)
    if (!parsed.ok) {
      failedAt.set(cid, now())
      log(`[integrations] the catalogue feed ${address} is not usable: ${parsed.reason}`)
      return
    }
    failedAt.delete(cid)
    held.set(cid, parsed.feed)
    earlierReader.delete(cid)
    if (folder === null) return
    try {
      mkdirSync(folder, { recursive: true })
      writeFileAtomic(join(folder, `${cid}.json`), serializeCatalogueFeed(parsed.feed))
    } catch (error) {
      log(`[integrations] a catalogue feed could not be kept: ${String(error)}`)
    }
  }

  /** The cached files no row declares any more go; a row that is off keeps its file. */
  async function prune (declared: ReadonlySet<string>): Promise<void> {
    if (folder === null) return
    let names: string[]
    try {
      names = await readdir(folder)
    } catch {
      return
    }
    for (const name of names) {
      const cid = CACHED_FILE.exec(name)?.[1]
      if (cid === undefined || declared.has(cid)) continue
      held.delete(cid)
      earlierReader.delete(cid)
      await unlink(join(folder, name)).catch(() => {})
    }
  }

  async function refreshAll (): Promise<void> {
    const rows = deps.rows()
    const declared = new Set<string>()
    for (const row of rows) {
      if (!('address' in row.source)) continue
      const address = contentAddress(row.source.address)
      if (!address.ok) continue
      declared.add(address.cid)
      const failed = failedAt.get(address.cid)
      if (!row.on || (failed !== undefined && now() - failed < RETRY_AFTER_MS)) continue
      if (await heldFeed(address.cid) !== undefined && !earlierReader.has(address.cid)) continue
      await fetchFeed(row.source.address, address.cid)
    }
    await prune(declared)
  }

  return {
    async catalogues () {
      const catalogues: Catalogue[] = []
      for (const row of deps.rows()) {
        if (!row.on) continue
        if ('feed' in row.source) {
          catalogues.push({ id: row.id, name: row.name, feed: row.source.feed })
          continue
        }
        const address = contentAddress(row.source.address)
        const feed = address.ok ? await heldFeed(address.cid) : undefined
        if (feed !== undefined) catalogues.push({ id: row.id, name: row.name, feed })
      }
      return catalogues
    },

    async refresh () {
      asked = true
      // A row that changes while a refresh runs is read by one more pass, so a change is never missed.
      running ??= (async () => {
        try {
          while (asked) {
            asked = false
            await refreshAll()
          }
        } catch (error) {
          log(`[integrations] the catalogue feeds could not be refreshed: ${String(error)}`)
        } finally {
          running = undefined
        }
      })()
      await running
    }
  }
}
