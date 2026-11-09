// The registry side of setting aside the records this build cannot read: the copy of installed.json a set-aside keeps beside the file, listed with the copies of grants.json,
// and the sites that rows and records are kept for, as one list. The store (`registry-store.ts`) holds the rows; `kept-grants.ts` is the same for grants.json.
import { readFileSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { KeptSite, SetAsideCopy } from './kept-grants.js'
import { setAsideCopiesIn } from './kept-grants.js'
import { writeCopy } from './stored-file.js'
import type { UnreadGrant } from './unread-grants.js'
import type { UnreadRow } from './unread-rows.js'

/** A site that rows of installed.json and records of grants.json this build cannot read are kept for: `records` counts both, `rows` the ones of installed.json among them. */
export interface KeptSiteAll extends KeptSite {
  readonly rows: number
}

const ROWS_COPY_NAME = /^installed\.set-aside-(\d{1,16})\.json$/
/** How many copies are listed: the newest. */
const MAX_COPIES_LISTED = 50

/** The file name of the copy of installed.json a set-aside made at the moment `at`. */
export const setAsideRowsCopyName = (at: number): string => `installed.set-aside-${String(at)}.json`

/**
 * The rows read as the records of grants.json are, which name a site and principals and say nothing of a bundle, so what is shared between the two stores (`namesSite`,
 * `keptSitesOf`, `heldBesides`) is written once.
 */
export const asGrants = (rows: readonly UnreadRow[]): readonly UnreadGrant[] => rows.map((row) => ({ ...row, bundleHash: undefined, bundleUnreadable: false }))

/**
 * Copies the file at `path` beside itself as a set-aside copy made at `at`, forced to disk and read back, and holds the bytes it copied so a set-aside that fails later can put them back.
 * Throws when it cannot, and when a copy of that name is there already: nothing is ever written over a copy. `remove` takes the copy away again, and leaves it where it is when the disk refuses.
 */
export function copyRowsAside (path: string, at: number): { readonly copy: string, readonly bytes: Buffer, readonly remove: () => void } {
  const copy = setAsideRowsCopyName(at)
  const copyPath = join(dirname(path), copy)
  const bytes = readFileSync(path)
  writeCopy(copyPath, bytes)
  return { copy, bytes, remove: () => { try { rmSync(copyPath, { force: true }) } catch { /* The copy stays beside the file, listed with the others. */ } } }
}

/** The copies of installed.json in `folder`, the newest first and at most the newest fifty. */
function rowsCopiesIn (folder: string): readonly SetAsideCopy[] {
  let names: string[]
  try {
    names = readdirSync(folder)
  } catch {
    return []
  }
  return names.flatMap((name) => {
    const at = ROWS_COPY_NAME.exec(name)?.[1]
    return at === undefined ? [] : [{ name, at: Number(at) }]
  }).sort((a, b) => b.at - a.at).slice(0, MAX_COPIES_LISTED)
}

/** The copies of installed.json and of grants.json that set-asides kept in `folder`, the newest first and at most the newest fifty. */
export const setAsideCopiesBeside = (folder: string): readonly SetAsideCopy[] => [...setAsideCopiesIn(folder), ...rowsCopiesIn(folder)].sort((a, b) => b.at - a.at).slice(0, MAX_COPIES_LISTED)

/** The sites of `grants` and of `rows`, in the order of their origins. A site both are kept for is one entry: the records added, and each of the other sites that either names. */
export function mergeKeptSites (grants: readonly KeptSite[], rows: readonly KeptSite[]): readonly KeptSiteAll[] {
  const sites = new Map<string, KeptSiteAll>(grants.map((site) => [site.origin, { ...site, rows: 0 }]))
  for (const site of rows) {
    const held = sites.get(site.origin)
    sites.set(site.origin, held === undefined
      ? { ...site, rows: site.records }
      : { origin: site.origin, records: held.records + site.records, rows: site.records, bundle: held.bundle, alsoFor: [...new Set([...held.alsoFor, ...site.alsoFor])].sort() })
  }
  return [...sites.values()].sort((a, b) => a.origin < b.origin ? -1 : a.origin > b.origin ? 1 : 0)
}
