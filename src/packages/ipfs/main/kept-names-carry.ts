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

/** The words a report gives when the move did not happen; the reason is in the note's code. */
export const KEPT_NAMES_NOT_MOVED_WORDS = 'The names sites kept put again were left where they are, and the IPFS node\'s page keeps none of them yet'
/** A file past this is not one an earlier version wrote: 256 records of 10 KiB in base64 and their sites. */
const MAX_BYTES = 8 * 1024 * 1024
const BOM = [0xef, 0xbb, 0xbf]

/** What the browser lends the move: the principals it knows, and the id a call for each is handed (none for one it cannot name now). */
export interface KeptNamesOwners {
  readonly principals: () => Promise<readonly string[]> | readonly string[]
  /** The id a call for `principal` is handed by the host `host`, recorded for it so a Delete of the site tells it. */
  readonly siteIdOf: (principal: string, host: string) => string | undefined
}

export interface KeptNamesCarryDeps extends Pick<KeptNamesOwners, 'principals'> {
  /** The id a call for `principal` is handed by the page the move is for. */
  readonly siteIdOf: (principal: string) => string | undefined
  /** The profile's folder. */
  readonly folder: string
  readonly say: (line: string) => void
  /** A move that did not happen, for the report: a closed code. */
  readonly refuse: (why: string) => void
}

interface Held { readonly site: string, readonly name: string, readonly record: string, readonly every: number }
type State = 'imported' | 'done'

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function entryOf (value: unknown): Held | undefined {
  if (!isRecord(value)) return undefined
  const { site, name, record, every } = value
  return typeof site === 'string' && typeof name === 'string' && typeof record === 'string' && typeof every === 'number' && Number.isSafeInteger(every) ? { site, name, record, every } : undefined
}

function readState (path: string): State | 'unreadable' | undefined {
  try {
    const { state } = JSON.parse(readFileSync(path, 'utf8')) as { state?: unknown }
    return state === 'imported' || state === 'done' ? state : 'unreadable'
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
  const record = (state: State): void => { writeFileAtomic(statePath, JSON.stringify({ state }), 0o600) }

  /** The earlier file without the names that are carried, removed when none is left. */
  async function forget (carried: ReadonlySet<Held>): Promise<void> {
    const earlier = await readEarlier(earlierPath)
    if (earlier === undefined) return
    const key = (entry: Held): string => `${entry.site}\0${entry.name}`
    const gone = new Set([...carried].map(key))
    const left = earlier.held.filter((entry) => !gone.has(key(entry)))
    if (left.length === 0) await rm(earlierPath, { force: true })
    else writeFileAtomic(earlierPath, JSON.stringify({ ...earlier.rest, version: 1, held: left }), 0o600)
  }

  return async () => {
    const state = readState(statePath)
    if (state === 'done' || state === 'unreadable') return undefined
    const earlier = await readEarlier(earlierPath)
    if (earlier === undefined) return undefined
    const ids = new Set<string>()
    for (const principal of await deps.principals()) {
      const id = deps.siteIdOf(principal)
      if (id !== undefined) ids.add(id)
    }
    const moving = earlier.held.filter((entry) => ids.has(entry.site))
    if (state === 'imported') {
      await forget(new Set(moving))
      record('done')
      return undefined
    }
    if (moving.length === 0) return undefined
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
        record('imported')
        await forget(new Set(moving))
        record('done')
        deps.say(`[orivon][carry] ${String(moving.length)} kept names were moved into the page and removed here`)
      }
    }
    return offer
  }
}
