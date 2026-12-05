// An address scheme an integration serves while the browser runs: what the address table is told of it, and the one check
// every claim passes wherever it arrives (main, from the registry; the verifier host, from main). Pure.
// Rationale: README.md.

import { LOADING_DETAIL_LIMIT, LOADING_TITLE_LIMIT, SCHEME } from './protocol.js'
import type { LoadingScreen } from './protocol.js'
import { isFixedReservedScheme } from './reserved-names.js'

/**
 * One scheme an integration claims, and the row that answers it. Nothing here says where the row came from: a row the browser
 * ships and one a site offered are claimed alike.
 */
export interface SchemeClaim {
  readonly scheme: string
  /** A name under a top-level domain the browser serves (`vitalik.eth`) written after the scheme opens that name's own site. */
  readonly followsNames: boolean
  readonly loadingScreen?: LoadingScreen
  /** The site a claim is for while it is held for that site's pages alone: the host answers a load nothing vouched for with a page that says the scheme opens only from it. */
  readonly onlyFrom?: string
  /** The record type whose identifier forms name what an address of the scheme serves (`ProtocolIntegration.identity`): a page it serves is judged under the identity its mount reports. Left out, under `address:<scheme>://<name>`. */
  readonly identity?: string
  /** Set when the integration that answers the scheme reaches a node, a program on this computer (`reachesNode`): a website on a tunnel of its own is read through it only while the nodes run through that tunnel. Absent: it reaches none. */
  readonly reachesNode?: true
  readonly by: {
    /** An opaque handle for the row, which only main maps back to a row of its registry. */
    readonly row: string
    /** The integration's name, shown over the words of its loading screen. */
    readonly name: string
    /** The site that offered the integration, as a person reads it: what every screen says beside the name (`integrationLabel`), so a name alone is never taken for the browser's own. Absent for an integration the browser carries. */
    readonly site?: string
  }
}

/** The most schemes claimed at once. */
export const MAX_SCHEME_CLAIMS = 64
/** The longest integration name a claim carries, as the screen shows it. */
export const MAX_CLAIM_NAME = 64
/** The longest site a claim carries, as a person reads it. */
export const MAX_CLAIM_SITE = 128
const FROM = ' from '
/** The longest name a screen gives an integration: its name, then its site, as a claim may carry them. */
export const MAX_CLAIM_LABEL = MAX_CLAIM_NAME + FROM.length + MAX_CLAIM_SITE
/** The least of a name that is kept when a label is shortened to the room a screen has. */
const LEAST_NAME = 8
const ROW_HANDLE = /^[a-z0-9]{1,32}$/
/** The shape of a record type's name. */
const IDENTITY_KIND = /^[a-z][a-z0-9-]{0,31}$/
/** Whether `value` is the shape of a row handle, which a claim carries and a call to the row hands back. */
export const isRowHandle = (value: unknown): value is string => typeof value === 'string' && ROW_HANDLE.test(value)
const UNSHOWABLE = /[\p{Cc}\p{Cf}]/u

/** `text` cut to `max` characters with an ellipsis, never between the two halves of a character. */
function clipped (text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max - 1)
  return `${(/[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut).trimEnd()}\u2026`
}

/**
 * What every screen calls the integration behind a claim: its name, and `from <site>` when a site offered it, so a name an integration chose for itself
 * (it may be the browser's own row's, or "Orivon") never stands alone for one that came from a site. An integration the browser carries is its name alone.
 * Within `max` characters, the name gives way before the site does.
 */
export function integrationLabel (by: Pick<SchemeClaim['by'], 'name' | 'site'>, max: number = MAX_CLAIM_LABEL): string {
  const { name, site } = by
  if (site === undefined) return clipped(name, max)
  const whole = `${name}${FROM}${site}`
  if (whole.length <= max) return whole
  const room = max - FROM.length - site.length
  return room >= LEAST_NAME ? `${clipped(name, room)}${FROM}${site}` : clipped(whole, max)
}

/** `text` trimmed when a screen may show it as one line of at most `limit` characters. */
function shown (text: unknown, limit: number): string | undefined {
  if (typeof text !== 'string') return undefined
  const trimmed = text.trim()
  return trimmed.length === 0 || trimmed.length > limit || UNSHOWABLE.test(trimmed) ? undefined : trimmed
}

function wordsOf (raw: unknown): LoadingScreen | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const { title: asked, detail: more } = raw as { readonly title?: unknown, readonly detail?: unknown }
  const title = shown(asked, LOADING_TITLE_LIMIT)
  if (title === undefined) return undefined
  if (more === undefined) return { title }
  const detail = shown(more, LOADING_DETAIL_LIMIT)
  return detail === undefined ? undefined : { title, detail }
}

/** Why `candidate` is no claim, or the claim in its one shape, with nothing of it dropped that the table reads and nothing added. */
function checked (candidate: unknown): SchemeClaim | string {
  if (typeof candidate !== 'object' || candidate === null) return 'it is not an object'
  const { scheme, followsNames, loadingScreen, onlyFrom: forSite, identity, reachesNode, by } = candidate as Record<string, unknown>
  if (typeof scheme !== 'string' || !SCHEME.test(scheme)) return `${JSON.stringify(scheme)} is not a scheme that can be a host label`
  if (isFixedReservedScheme(scheme)) return `${scheme} is a scheme the browser or the internet keeps`
  if (typeof followsNames !== 'boolean') return `the claim of ${scheme} does not say whether it follows names`
  const { row, name: asked, site: offeredBy } = (typeof by === 'object' && by !== null ? by : {}) as { readonly row?: unknown, readonly name?: unknown, readonly site?: unknown }
  const name = shown(asked, MAX_CLAIM_NAME)
  const site = shown(offeredBy, MAX_CLAIM_SITE)
  if (typeof row !== 'string' || !ROW_HANDLE.test(row) || name === undefined) return `the claim of ${scheme} names no row or integration that can be shown`
  // A site that cannot be shown would leave the integration reading as one the browser carries: the claim is refused, never read as the browser's own.
  if (offeredBy !== undefined && site === undefined) return `the claim of ${scheme} names no site that can be shown`
  const words = loadingScreen === undefined ? undefined : wordsOf(loadingScreen)
  // A claim held for one site that cannot say which would be read as a claim for the whole browser: it is refused, never widened.
  const onlyFrom = forSite === undefined ? undefined : shown(forSite, MAX_CLAIM_SITE)
  if (forSite !== undefined && onlyFrom === undefined) return `the claim of ${scheme} names no site that can be shown`
  if (identity !== undefined && (typeof identity !== 'string' || !IDENTITY_KIND.test(identity))) return `the claim of ${scheme} names an identity that is no record type`
  return { scheme, followsNames, ...(words === undefined ? {} : { loadingScreen: words }), ...(onlyFrom === undefined ? {} : { onlyFrom }), ...(identity === undefined ? {} : { identity }), ...(reachesNode === true ? { reachesNode: true as const } : {}), by: { row, name, ...(site === undefined ? {} : { site }) } }
}

/**
 * The claims of `list` that are what main sends, in order, each scheme once and at most `MAX_SCHEME_CLAIMS`. A claim that is
 * malformed or whose scheme is reserved or `taken` (a descriptor serves it) is left out and `dropped` says why; words that a
 * screen may not show are left out of their claim, which stays.
 */
export function acceptedClaims (list: readonly unknown[], dropped: (why: string) => void = () => {}, taken: (scheme: string) => boolean = () => false): SchemeClaim[] {
  const kept = new Map<string, SchemeClaim>()
  for (const candidate of list) {
    if (kept.size >= MAX_SCHEME_CLAIMS) { dropped(`more than ${String(MAX_SCHEME_CLAIMS)} schemes are claimed; the last are not served`); break }
    const claim = checked(candidate)
    if (typeof claim === 'string') { dropped(claim); continue }
    if (taken(claim.scheme)) { dropped(`${claim.scheme} is served by the browser itself`); continue }
    if (!kept.has(claim.scheme)) kept.set(claim.scheme, claim)
  }
  return [...kept.values()]
}
