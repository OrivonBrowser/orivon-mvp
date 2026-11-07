// What a person is shown of the records a build cannot read in grants.json, and the copy a set-aside keeps of the file before it writes: the sites the records
// are kept for, what each names, the copies already made, and a write that is proved by reading it back. The store (`grant-store.ts`) holds the records.
import { readFileSync, readdirSync, unlinkSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { isolationKeyFromUrl } from '../../broker/policy/origin.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import { writeCopy } from './stored-file.js'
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

/**
 * Whether a record this build cannot read is kept for the site `origin`: it names the site. A record that names no site is kept for none, so no site's card lists it and
 * no site's set-aside takes it, and it holds every site as long as it stays: it has a card of its own, asked for with `null`. A readable record past the cap is not one either.
 */
export const namesSite = (kept: { readonly origins: readonly string[], readonly past?: true }, origin: string | null): boolean => kept.past !== true && (origin === null ? kept.origins.length === 0 : kept.origins.includes(origin))

/**
 * The principals the records in `unread` name for the site `origin`, and whether one of them names a site but no principal, or names no site at all: then which
 * principals of the site are not held cannot be told. With `named`, a record that names no site is left out: it stands for no site's integrations.
 */
export function principalsKeptFor (unread: readonly UnreadGrant[], origin: string, named: boolean): { readonly principals: readonly Principal[], readonly unnamed: boolean } {
  const kept = unread.filter((each) => each.origins.includes(origin) || (!named && each.origins.length === 0))
  return { principals: kept.flatMap((each) => each.principals), unnamed: kept.some((each) => each.unnamed || each.origins.length === 0) }
}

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

/** Copies the file at `path` beside itself as a set-aside copy made at `at`, forced to disk and read back. Throws `failed`'s error when it cannot; `remove` takes the copy away again. */
export function copyGrantsAside (path: string, at: number, failed: (message: string) => Error): { readonly copy: string, readonly remove: () => void } {
  const copy = setAsideCopyName(at)
  const copyPath = join(dirname(path), copy)
  try {
    writeCopy(copyPath, readFileSync(path))
  } catch (error) {
    throw failed(`${basename(path)} could not be copied, so nothing was set aside: ${String(error)}`)
  }
  return { copy, remove: () => { try { unlinkSync(copyPath) } catch { /* The copy stays beside the file, listed with the others. */ } } }
}

/** Whether a record in `kept` holds `principal`: it names it, or names its site and no principal, or names no site at all and so holds every integration. */
export function heldAmong (kept: readonly KeptNaming[], principal: Principal): boolean {
  const parsed = parsePrincipal(principal)
  const site = parsed?.kind === 'integration' ? parsed.origin : undefined
  return site !== undefined && kept.some((each) => each.origins.length === 0 || (each.origins.includes(site) && (each.unnamed || each.principals.includes(principal))))
}

/** Whether a record in `unread` that is not kept for the site `besides` still holds `principal` (`heldAmong`). With `null` the records that name no site are the ones going. */
export function heldBesides (unread: readonly UnreadGrant[], besides: string | null, principal: Principal): boolean {
  return heldAmong(unread.filter((kept) => !namesSite(kept, besides)), principal)
}
