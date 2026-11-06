// What a person is shown of the records a build cannot read in grants.json, and the copy a set-aside keeps of the file before it writes: the sites the records
// are kept for, what each names, the copies already made, and a write that is proved by reading it back. The store (`grant-store.ts`) holds the records.
import { closeSync, fsyncSync, openSync, readFileSync, readdirSync, unlinkSync, writeSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { isolationKeyFromUrl } from '../../broker/policy/origin.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { UnreadGrant } from './unread-grants.js'

/** A site that records this build cannot read are kept for: how many, whether one of them says it runs from a bundle of the site's files, and the other sites those records name. */
export interface KeptSite {
  readonly origin: string
  readonly records: number
  readonly bundle: boolean
  /** The other sites a record kept for this one names too: setting the record aside takes it from their cards as well. */
  readonly alsoFor: readonly string[]
}

/** What one kept record names: the sites, the integration principals, and whether it names a site but no principal. */
export interface KeptNaming {
  readonly origins: readonly string[]
  readonly principals: readonly Principal[]
  readonly unnamed: boolean
}

/** A copy `setAsideKept` made of grants.json, by its file name and when it was made. */
export interface SetAsideCopy {
  readonly name: string
  readonly at: number
}

const COPY_NAME = /^grants\.set-aside-(\d{1,16})\.json$/
/** How many copies are listed: the newest. */
const MAX_COPIES_LISTED = 50

/** The file name of the copy a set-aside made at the moment `at`. */
export const setAsideCopyName = (at: number): string => `grants.set-aside-${String(at)}.json`

/** Whether a record this build cannot read is kept for the site `origin`: it names the site, or names none and so is held for every site. A readable record past the cap is not one. */
export const heldFor = (kept: { readonly origins: readonly string[], readonly past?: true }, origin: string): boolean => kept.past !== true && (kept.origins.length === 0 || kept.origins.includes(origin))

/** The sites the records are kept for, by the origin the registry spells, in that order. A record that names two sites is counted for each, and each lists the other. */
export function keptSitesOf (unread: readonly UnreadGrant[]): readonly KeptSite[] {
  const sites = new Map<string, { records: number, bundle: boolean, also: Set<string> }>()
  for (const kept of unread) {
    if (kept.past === true) continue
    const named = kept.origins.filter((each) => isolationKeyFromUrl(each) === each)
    for (const origin of named) {
      const held = sites.get(origin) ?? { records: 0, bundle: false, also: new Set<string>() }
      for (const other of named) if (other !== origin) held.also.add(other)
      sites.set(origin, { records: held.records + 1, bundle: held.bundle || kept.bundleHash !== undefined || kept.bundleUnreadable, also: held.also })
    }
  }
  return [...sites].map(([origin, held]) => ({ origin, records: held.records, bundle: held.bundle, alsoFor: [...held.also].sort() })).sort((a, b) => a.origin < b.origin ? -1 : a.origin > b.origin ? 1 : 0)
}

/** The copies of grants.json in `folder`, the newest first and at most the newest fifty. */
export function setAsideCopiesIn (folder: string): readonly SetAsideCopy[] {
  let names: string[]
  try {
    names = readdirSync(folder)
  } catch {
    return []
  }
  return names.flatMap((name) => {
    const at = COPY_NAME.exec(name)?.[1]
    return at === undefined ? [] : [{ name, at: Number(at) }]
  }).sort((a, b) => b.at - a.at).slice(0, MAX_COPIES_LISTED)
}

/** Writes `text` to a new file `path`, which must not exist yet, forces it to disk and reads it back. A copy that cannot be proved is taken away. */
export function writeNewFileDurably (path: string, text: Buffer): void {
  const fd = openSync(path, 'wx', 0o600)
  try {
    try {
      writeSync(fd, text)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    if (!readFileSync(path).equals(text)) throw new Error('the copy does not read back as the file')
  } catch (error) {
    try {
      unlinkSync(path)
    } catch {
      // The copy stays beside the file, listed with the others.
    }
    throw error
  }
}

/** Copies the file at `path` beside itself as a set-aside copy made at `at`, forced to disk and read back. Throws `failed`'s error when it cannot; `remove` takes the copy away again. */
export function copyBeside (path: string, at: number, failed: (message: string) => Error): { readonly copy: string, readonly remove: () => void } {
  const copy = setAsideCopyName(at)
  const copyPath = join(dirname(path), copy)
  try {
    writeNewFileDurably(copyPath, readFileSync(path))
  } catch (error) {
    throw failed(`${basename(path)} could not be copied, so nothing was set aside: ${String(error)}`)
  }
  return { copy, remove: () => { try { unlinkSync(copyPath) } catch { /* The copy stays beside the file, listed with the others. */ } } }
}

/** Whether a record in `unread` that is not kept for the site `besides` still holds `principal`: it names it, or names its site and no principal. */
export function heldBesides (unread: readonly UnreadGrant[], besides: string, principal: Principal): boolean {
  const parsed = parsePrincipal(principal)
  const site = parsed?.kind === 'integration' ? parsed.origin : undefined
  return site !== undefined && unread.some((kept) => !heldFor(kept, besides) && kept.origins.includes(site) && (kept.unnamed || kept.principals.includes(principal)))
}
