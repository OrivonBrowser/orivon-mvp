// The catalogue feed (docs/architecture/catalogue-feed.md): what a catalogue lists and how a need is matched against it.
// A feed is untrusted text, so `parseCatalogueFeed` keeps only the fields it knows, bounds every one and drops an entry it
// cannot read; `matchCatalogues` and `rankCandidates` are pure, so a need is answered on this computer from what was read
// before it arose. Nothing here, in the feed or in the order of the answer, can be paid for.
import { INTEGRATION_TYPES } from '../contracts/index.js'
import type { IntegrationType } from '../contracts/index.js'
import { CID_PATTERN } from '../broker/policy/pin.js'
import { parseStandardCode, satisfiesCode } from '../broker/policy/standard-code.js'
import { HIDDEN_CHARACTERS, LINE_BREAKS } from '../standards/decoders/hidden-characters.js'
import { isPackageName } from './package-name.js'

export const CATALOGUE_FORMAT = 'orivon-catalogue/1'
/**
 * The reader that made a kept file, written into it. A reader that comes to keep what an earlier one left out (an entry at a name under another top-level domain) raises it, so a file
 * the earlier reader kept is fetched again instead of staying short for good.
 */
export const FEED_READER = 2
export const MAX_FEED_ENTRIES = 2000
/** The most a feed may weigh, as text. */
export const MAX_FEED_BYTES = 1024 * 1024
const MAX_FEED_NAME = 80
const MAX_ENTRY_NAME = 80
const MAX_SUMMARY = 280
const MAX_PROVIDED = 16

const CIDV0 = /^Qm[1-9A-HJ-NP-Za-km-z]{44}$/
/** A name under any top-level domain: two to nine labels, the last of which starts with a letter, so an address of digits and dots is never one. */
const NAME = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){1,8}[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const MAX_NAME_CHARS = 253
const RECORD_TYPE = /^[a-z][a-z0-9-]{0,31}$/
const NAMESPACE = /^\.[a-z0-9][a-z0-9-]{0,62}$/
/** A surrogate with no partner: no font draws it, and it is not text. */
const LONE_SURROGATE = /\p{Cs}/gu
/** A run of white space that is not itself a hidden character: `\s` also names U+FEFF and the vertical tab, which draw as nothing and stay as written. */
const BLANK_RUN = new RegExp(String.raw`(?:(?![${HIDDEN_CHARACTERS}])\s)+`, 'gu')

/** What an entry offers, each list bounded and holding only values of its own kind. */
export interface CatalogueProvides {
  readonly codes: readonly string[]
  readonly recordTypes: readonly string[]
  readonly namespaces: readonly string[]
  readonly types: readonly IntegrationType[]
}

/**
 * One suggestion. `address` is `ipfs://<cid>` or a name (`bitcoin-node.orivonstack.eth`), whichever the feed wrote; the name forms
 * `ipfs://<name>` and `https://<name>` are read as the name. A name is read by its shape alone, under any top-level domain: whether
 * a name resolver the person has on serves it is asked when the entry is rated or offered, never when the feed is read.
 */
export interface CatalogueEntry {
  readonly address: string
  readonly name: string
  readonly summary: string
  readonly provides: CatalogueProvides
  /**
   * The name of the package the entry offers (`com.example.app`), so a package page that is not installed can list it. A claim of the catalogue: the
   * name an install gives the package is the site's own manifest's, which may differ. Absent for an entry that names none.
   */
  readonly package?: string
}

export interface CatalogueFeed {
  readonly name: string
  readonly entries: readonly CatalogueEntry[]
}

export type FeedParse =
  | { readonly ok: true, readonly feed: CatalogueFeed }
  | { readonly ok: false, readonly reason: string }

export type FeedAddress =
  | { readonly ok: true, readonly cid: string }
  | { readonly ok: false, readonly why: 'ipns' | 'web' | 'name' | 'invalid' }

const isFields = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The content identifier in `ipfs://<cid>`; a feed is read only by this form, since a name, an IPNS key or a web address can be made to say something else tomorrow. */
export function contentAddress (address: string): FeedAddress {
  if (typeof address !== 'string') return { ok: false, why: 'invalid' }
  if (address.startsWith('ipfs://')) {
    const rest = address.slice('ipfs://'.length)
    if (CID_PATTERN.test(rest) || CIDV0.test(rest)) return { ok: true, cid: rest }
    return { ok: false, why: isNameAddress(rest.replace(/\/$/, '')) ? 'name' : 'invalid' }
  }
  if (address.startsWith('ipns://')) return { ok: false, why: 'ipns' }
  if (address.startsWith('https://') || address.startsWith('http://')) return { ok: false, why: 'web' }
  return { ok: false, why: isNameAddress(address) ? 'name' : 'invalid' }
}

/** Whether `address` is a name (`bitcoin-node.orivonstack.eth`) by its shape alone: under any top-level domain, with no scheme, port or path. */
export function isNameAddress (address: string): boolean {
  return address.length <= MAX_NAME_CHARS && NAME.test(address)
}

/**
 * The address a site is added from: `https://<name>/` for an entry at a name, whichever top-level domain it is under. An entry at a
 * content address has none in this build, because adding a site reads its manifest at an https origin and `ipfs://<cid>` is not one.
 * Whether a name resolver serves the name is not asked here: the catalogue service leaves out an entry no resolver serves.
 */
export function addableUrl (address: string): string | undefined {
  return isNameAddress(address) ? `https://${address}/` : undefined
}

/**
 * One line of a feed's words within `max` characters, else null: they are shown to the person, who reads a name to decide whether to add it, and
 * are never trusted to fit. A line break or a tab reads as a space and runs of white space shrink to one; the cap counts code points. The text is
 * kept as the feed wrote it, so a stored feed reads back unchanged: whoever draws it spells the characters that draw as nothing or as a blank.
 */
function cleanText (value: unknown, max: number, required: boolean): string | null {
  if (typeof value !== 'string') return required ? null : ''
  const written = value.replace(LINE_BREAKS, ' ').replace(LONE_SURROGATE, ' ').replace(BLANK_RUN, ' ').replace(/^ | $/gu, '')
  if ([...written].length > max || (required && written === '')) return null
  return written
}

/** The canonical address of an entry, or null when it is neither a CID nor a name. */
function entryAddress (value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 300) return null
  const cid = contentAddress(value)
  if (cid.ok) return `ipfs://${cid.cid}`
  const name = /^(?:ipfs:\/\/|https:\/\/)?([^/]+)\/?$/.exec(value)?.[1]
  return name !== undefined && isNameAddress(name) ? name : null
}

function boundedList<T extends string> (value: unknown, accepts: (item: string) => item is T): readonly T[] {
  if (!Array.isArray(value)) return []
  const kept: T[] = []
  for (const item of value as unknown[]) {
    if (typeof item === 'string' && accepts(item) && !kept.includes(item)) kept.push(item)
    if (kept.length === MAX_PROVIDED) break
  }
  return kept
}

const isCode = (item: string): item is string => parseStandardCode(item) !== null
const isRecordType = (item: string): item is string => RECORD_TYPE.test(item)
const isNamespace = (item: string): item is string => NAMESPACE.test(item)
const isType = (item: string): item is IntegrationType => (INTEGRATION_TYPES as readonly string[]).includes(item)

function providesOf (value: unknown): CatalogueProvides {
  const fields = isFields(value) ? value : {}
  return {
    codes: boundedList(fields['codes'], isCode),
    recordTypes: boundedList(fields['recordTypes'], isRecordType),
    namespaces: boundedList(fields['namespaces'], isNamespace),
    types: boundedList(fields['types'], isType)
  }
}

function entryOf (raw: unknown): CatalogueEntry | null {
  if (!isFields(raw)) return null
  const address = entryAddress(raw['address'])
  const name = cleanText(raw['name'], MAX_ENTRY_NAME, true)
  const summary = cleanText(raw['summary'], MAX_SUMMARY, false)
  if (address === null || name === null || summary === null) return null
  // A package name the grammar refuses is read as no name: the rest of the entry stays.
  const named = raw['package']
  return { address, name, summary, provides: providesOf(raw['provides']), ...(typeof named === 'string' && isPackageName(named) ? { package: named } : {}) }
}

/**
 * A feed out of a value read from JSON. Refused whole when the format is not ours, the name is missing or the list is too
 * long. An entry that cannot be read is left out and the rest stay; so is a second entry at an address already listed.
 * Fields the format does not define are not copied, so a feed cannot carry a ranking or a payment through to a match.
 */
export function parseCatalogueFeed (value: unknown): FeedParse {
  if (!isFields(value)) return { ok: false, reason: 'the feed is not an object' }
  if (value['format'] !== CATALOGUE_FORMAT) return { ok: false, reason: `the feed's format is not ${CATALOGUE_FORMAT}` }
  const name = cleanText(value['name'], MAX_FEED_NAME, true)
  if (name === null) return { ok: false, reason: `the feed has no name of at most ${String(MAX_FEED_NAME)} characters` }
  const raw = value['entries']
  if (!Array.isArray(raw)) return { ok: false, reason: 'the feed has no list of entries' }
  if (raw.length > MAX_FEED_ENTRIES) return { ok: false, reason: `the feed lists more than ${String(MAX_FEED_ENTRIES)} entries` }
  const seen = new Set<string>()
  const entries: CatalogueEntry[] = []
  for (const item of raw as unknown[]) {
    const entry = entryOf(item)
    if (entry === null || seen.has(entry.address)) continue
    seen.add(entry.address)
    entries.push(entry)
  }
  return { ok: true, feed: { name, entries } }
}

/** `parseCatalogueFeed` over the text of a file; a file past the bound or that is not JSON is refused. */
export function parseCatalogueFeedText (text: string): FeedParse {
  if (text.length > MAX_FEED_BYTES) return { ok: false, reason: 'the feed is larger than 1 MiB' }
  try {
    return parseCatalogueFeed(JSON.parse(text))
  } catch {
    return { ok: false, reason: 'the feed is not JSON' }
  }
}

/** The text a parsed feed is kept as. It parses back to the same feed, and names the reader that made it. */
export function serializeCatalogueFeed (feed: CatalogueFeed): string {
  return JSON.stringify({ format: CATALOGUE_FORMAT, name: feed.name, entries: feed.entries, reader: FEED_READER })
}

/** A kept file read back: the feed, and whether this reader made the file (`current`) or an earlier one did, which left out the entries it could not read. */
export type KeptFeedParse =
  | { readonly ok: true, readonly feed: CatalogueFeed, readonly current: boolean }
  | { readonly ok: false, readonly reason: string }

/** `parseCatalogueFeedText` for a file this browser kept. */
export function parseKeptFeedText (text: string): KeptFeedParse {
  const parsed = parseCatalogueFeedText(text)
  if (!parsed.ok) return parsed
  // The text is JSON and an object: it just parsed as a feed.
  const kept = (JSON.parse(text) as Record<string, unknown>)['reader']
  return { ok: true, feed: parsed.feed, current: kept === FEED_READER }
}

/** What a need is: one code, record type, namespace or integration type to find a provider for. */
export type CatalogueQuery =
  | { readonly code: string }
  | { readonly recordType: string }
  | { readonly namespace: string }
  | { readonly type: IntegrationType }
  /** The entries that offer the package of this name. */
  | { readonly package: string }

/** A catalogue as the matcher reads it: where it stands in the person's order, and the feed it was read from. */
export interface Catalogue {
  /** The registry row it belongs to. */
  readonly id: string
  /** The row's name, the one the person saw when it was added: never the feed's own word for itself. */
  readonly name: string
  readonly feed: CatalogueFeed
}

export interface CatalogueCandidate {
  readonly entry: CatalogueEntry
  readonly catalogue: { readonly id: string, readonly name: string }
  /** The place of its catalogue in the person's order, from 0. */
  readonly catalogueIndex: number
  /** The place of the entry in its feed, from 0. */
  readonly position: number
}

function answers (entry: CatalogueEntry, query: CatalogueQuery): boolean {
  const { provides } = entry
  if ('code' in query) return provides.codes.some((provided) => satisfiesCode(provided, query.code))
  if ('recordType' in query) return provides.recordTypes.includes(query.recordType)
  if ('namespace' in query) return provides.namespaces.includes(query.namespace)
  if ('package' in query) return entry.package === query.package
  return provides.types.includes(query.type)
}

/**
 * The entries that provide what `query` asks, catalogue by catalogue in the order given and entry by entry in each feed's
 * own order. An address listed by two catalogues counts for the first. Payment, a score and a sponsor take no part: the
 * feed has no field for them.
 */
export function matchCatalogues (catalogues: readonly Catalogue[], query: CatalogueQuery): CatalogueCandidate[] {
  const found: CatalogueCandidate[] = []
  const seen = new Set<string>()
  catalogues.forEach((catalogue, catalogueIndex) => {
    catalogue.feed.entries.forEach((entry, position) => {
      if (seen.has(entry.address) || !answers(entry, query)) return
      seen.add(entry.address)
      found.push({ entry, catalogue: { id: catalogue.id, name: catalogue.name }, catalogueIndex, position })
    })
  })
  return found
}

/**
 * The candidates in the order they are offered: by catalogue in the person's order, and within a catalogue the higher Web3
 * Score level first, an unrated entry after the rated, ties in the feed's order.
 */
export function rankCandidates (candidates: readonly CatalogueCandidate[], levelOf: (address: string) => number | undefined): CatalogueCandidate[] {
  const level = (candidate: CatalogueCandidate): number => levelOf(candidate.entry.address) ?? -1
  return [...candidates].sort((a, b) => a.catalogueIndex - b.catalogueIndex || level(b) - level(a) || a.position - b.position)
}
