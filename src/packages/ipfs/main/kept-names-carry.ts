// The browser's half of the one-time move of the names sites kept put again, which an earlier version wrote in the profile (`ipfs-kept-names.json`: for each name the site that keeps it, the record its key signed and the seconds
// between puts), into the node's page, whose book holds them under the id of each site. A site's id is the one its calls carry now (`../../../main/verifier/site-ids.ts`): a name is carried when its site is the id of a
// principal the browser knows, and is carried under that id; a name of an id nobody carries now (a site a Delete ended, one the browser no longer knows) stays in the file. The offer is the one file of the carried
// names, which the page confirms at its size once its book holds them all; only then are those names taken out of the earlier file, and the file removed when none is left. A move the browser cannot make never
// keeps the node down: the names wait, and the next start offers them again. What is carried is public (a name and a record its key signed): nothing is sealed. Electron-free: the principals are given.
import { lstat, readFile, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'
import type { Imported } from '../../../integrations/host-offer-wire.js'
import type { HostOffer, OfferMaker } from '../../../main/integration-host/host-offer.js'
import { KEPT_NAMES_CARRY_PATH, KEPT_NAMES_CARRY_STATE, KEPT_NAMES_CARRY_VERSION, KEPT_NAMES_FILE } from '../kept-names-file.js'

/** The code the note gives when the move itself failed: the next start offers it again. */
export const KEPT_NAMES_CARRY_FAILED = 'kept-names-carry-failed'
/** The words a report gives when the move did not happen; the reason is in the note's code. */
export const KEPT_NAMES_NOT_MOVED_WORDS = 'The names sites kept put again were left where they are, and the IPFS node\'s page keeps none of them yet'
/** A file past this is not one an earlier version wrote: 256 records of 10 KiB in base64 and their sites. */
const MAX_BYTES = 8 * 1024 * 1024
const BOM = [0xef, 0xbb, 0xbf]

/** What the browser lends the move: the principals it knows, and the id a call for each is handed (none for one it cannot name now). */
export interface KeptNamesOwners {
  readonly principals: () => Promise<readonly string[]> | readonly string[]
  /** The id a call for `principal` is handed, recorded for no one. */
  readonly idOf: (principal: string) => string | undefined
  /** The id a call for `principal` is handed by the host `host`, recorded for it so a Delete of the site tells it. */
  readonly siteIdOf: (principal: string, host: string) => string | undefined
}

export interface KeptNamesCarryDeps extends Pick<KeptNamesOwners, 'principals' | 'idOf'> {
  /** The id a call for `principal` is handed by the page the move is for, recorded for it: asked only for a principal a name is carried for. */
  readonly siteIdOf: (principal: string) => string | undefined
  /** The profile's folder. */
  readonly folder: string
  readonly say: (line: string) => void
  /** A move that did not happen, for the report: a closed code. */
  readonly refuse: (why: string) => void
}

interface Held { readonly site: string, readonly name: string, readonly record: string, readonly every: number }
type State = 'imported' | 'done'
/** What the state file says: how far the move went and, once the page has the names, which it was offered (`name` and `site` joined by a NUL), so the names removed are those and no other. */
interface Progress { readonly state: State, readonly carried: readonly string[] | undefined }
const keyOf = (entry: Held): string => `${entry.site}\0${entry.name}`

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function entryOf (value: unknown): Held | undefined {
  if (!isRecord(value)) return undefined
  const { site, name, record, every } = value
  return typeof site === 'string' && typeof name === 'string' && typeof record === 'string' && typeof every === 'number' && Number.isSafeInteger(every) ? { site, name, record, every } : undefined
}

function readState (path: string): Progress | 'unreadable' | undefined {
  try {
    const { state, carried } = JSON.parse(readFileSync(path, 'utf8')) as { state?: unknown, carried?: unknown }
    if (state !== 'imported' && state !== 'done') return 'unreadable'
    return { state, carried: Array.isArray(carried) && carried.every((each) => typeof each === 'string') ? carried as string[] : undefined }
  } catch (error) {
    return (error as { code?: unknown } | null)?.code === 'ENOENT' ? undefined : 'unreadable'
  }
}

/** The earlier file, whole: its entries and the members this build does not know, or undefined for a file it cannot use (which is left as it is). */
async function readEarlier (path: string): Promise<{ readonly held: readonly Held[], readonly rest: Readonly<Record<string, unknown>> } | undefined> {
  const stat = await lstat(path).catch(() => undefined)
  if (stat === undefined || !stat.isFile() || stat.size > MAX_BYTES) return undefined
  const bytes = await readFile(path)
  const start = BOM.every((byte, index) => bytes[index] === byte) ? 3 : 0
  try {
    const parsed: unknown = JSON.parse(bytes.subarray(start).toString('utf8'))
    if (!isRecord(parsed)) return undefined
    const { version, held, ...rest } = parsed
    if (version !== 1 || !Array.isArray(held)) return undefined
    const entries = held.map(entryOf)
    return entries.every((entry) => entry !== undefined) ? { held: entries as Held[], rest } : undefined
  } catch {
    return undefined
  }
}

export function keptNamesCarryOffer (deps: KeptNamesCarryDeps): OfferMaker {
  const earlierPath = join(deps.folder, KEPT_NAMES_FILE)
  const statePath = join(deps.folder, KEPT_NAMES_CARRY_STATE)
  const record = (state: State, carried?: readonly string[]): void => { writeFileAtomic(statePath, JSON.stringify({ state, ...(carried === undefined ? {} : { carried }) }), 0o600) }
  const failed = (): undefined => {
    deps.say('[orivon][carry] the names sites kept put again could not be moved; the earlier file stays and the next start tries again')
    deps.refuse(KEPT_NAMES_CARRY_FAILED)
    return undefined
  }

  /** The earlier file without the names that are carried, removed when none is left. */
  async function forget (gone: ReadonlySet<string>): Promise<void> {
    const earlier = await readEarlier(earlierPath)
    if (earlier === undefined) return
    const left = earlier.held.filter((entry) => !gone.has(keyOf(entry)))
    if (left.length === 0) await rm(earlierPath, { force: true })
    else writeFileAtomic(earlierPath, JSON.stringify({ ...earlier.rest, version: 1, held: left }), 0o600)
  }

  const make: OfferMaker = async () => {
    const progress = readState(statePath)
    if (progress === 'unreadable' || progress?.state === 'done') return undefined
    const earlier = await readEarlier(earlierPath)
    if (earlier === undefined) return undefined
    const named: Array<{ readonly principal: string, readonly id: string }> = []
    for (const principal of await deps.principals()) {
      const id = deps.idOf(principal)
      if (id !== undefined) named.push({ principal, id })
    }
    const ids = new Set(named.map(({ id }) => id))
    const moving = earlier.held.filter((entry) => ids.has(entry.site))
    if (progress?.state === 'imported') {
      // The names the page was offered, as written when it had them: a principal that became known, or an id a Delete ended, since the move began changes none of them.
      await forget(new Set(progress.carried ?? moving.map(keyOf)))
      record('done')
      return undefined
    }
    if (moving.length === 0) return undefined
    // The id of a principal is recorded for the page only when a name is carried for it, so a Delete of any other site wakes the node for nothing.
    const carriedSites = new Set(moving.map((entry) => entry.site))
    for (const { principal, id } of named) if (carriedSites.has(id) && deps.siteIdOf(principal) === undefined) return undefined
    const bytes = new TextEncoder().encode(JSON.stringify({ v: KEPT_NAMES_CARRY_VERSION, held: moving }))
    const offer: HostOffer = {
      offered: { files: [{ path: KEPT_NAMES_CARRY_PATH, size: bytes.length }], values: {} },
      read: async (path) => path === KEPT_NAMES_CARRY_PATH ? new Blob([bytes]).stream() : undefined,
      imported: async (said: Imported) => {
        // A page that kept none of it (it says so, or lists nothing else) leaves everything where it is; the next start offers it again.
        if (!said.ok || said.files.length !== 1 || said.files[0]?.path !== KEPT_NAMES_CARRY_PATH || said.files[0].size !== bytes.length) {
          deps.say('[orivon][carry] the page did not keep the names it was offered; they stay and the next start offers them again')
          deps.refuse('kept-names-not-kept')
          return
        }
        try {
          record('imported', moving.map(keyOf))
          await forget(new Set(moving.map(keyOf)))
          record('done')
          deps.say(`[orivon][carry] ${String(moving.length)} kept names were moved into the page and removed here`)
        } catch {
          // The page has them: a start that finds the state `imported` removes the names it was offered.
          failed()
        }
      }
    }
    return offer
  }

  // A move that fails is the carry's own: it is noted and answered as no offer, so the node's page starts and the next start tries again, and no other carry lent with it fails with it.
  return async () => {
    try {
      return await make()
    } catch {
      return failed()
    }
  }
}
