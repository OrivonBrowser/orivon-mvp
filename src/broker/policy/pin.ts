// The pin record: what the broker persists once a bundle hash is accepted,
// and the fail-closed check over it. Pure functions, no I/O -- see
// ./README.md. The record's SHAPE and the membership rule are ADR-0009 /
// security-model.md T21; the file on disk is written and read one layer up
// (src/loader/, build step 4).
//
// WHY THIS IS SEPARATE FROM bundle-hash.ts: that file computes an identity
// from bytes the caller already has in hand. This file answers a different
// question -- "does this ALREADY-PINNED app's on-disk record still recognise
// this path?" -- against a record that arrived as JSON, off disk, and must be
// treated with the same suspicion as any other externally-supplied document
// (update.ts's patternsFor sets the precedent: Object.hasOwn plus an
// Array.isArray check on every field, because a crash inside a security
// decision is itself the failure).

import {
  collisionKey,
  describePath,
  isValidCanonicalPath,
  MANIFEST_PATH,
  MAX_BUNDLE_ENTRIES,
  type PathLeaf
} from './canonical-path.js'
import { fail } from './errors.js'
import { originFromUrl } from './origin.js'
import { isArray, isFiniteNumber, isString, ownProperty } from './own-property.js'
import format1 from './pin-format-1.json'
import { IDENTITY_TEXT } from '../../protocols/resolution/records.js'
import type { TextRecordType } from '../../protocols/resolution/record-keys.js'
import type { RecordType } from '../../protocols/resolution/records.js'
import { matchIdentifier } from '../../standards/record-type.js'
import { recordTypeDefinition } from '../../standards/record-types/index.js'

/**
 * Already-canonical or rejected, never repaired -- the same stance
 * isValidCanonicalPath takes on paths, for the same reason. `origin` says
 * which app a pin belongs to and is matched against Grant.origin; a pin
 * spelled differently from the ledger's spelling of the same origin is a bug,
 * and normalising it here would hide it rather than surface it.
 *
 * Uses origin.ts's definition rather than a second one, including its
 * trailing-DNS-dot rule (open-questions A14). Two origin definitions in one
 * broker is exactly how a grant ends up keyed to something a pin cannot find.
 */
function isCanonicalOrigin (origin: string): boolean {
  return originFromUrl(origin) === origin
}

/** The schema version this build writes: `content` in the generic shape of `ContentAddress`. Bumped, never mutated in place -- see PinRecord. */
export const PIN_SCHEMA_VERSION = 2

/** The schema versions this build reads: 1 through `pin-format-1.json`, 2 as it is written. */
const READ_SCHEMAS: ReadonlySet<number> = new Set([1, 2])

/** A bundle hash or a leaf digest, exactly: lowercase hex, never repaired into shape. */
export const BUNDLE_HASH_PATTERN = /^sha256:[0-9a-f]{64}$/

/** One entry in the pinned asset set. Same shape as bundle-hash.ts's PathLeaf. */
export type PinnedAsset = PathLeaf

/** A CIDv1 in its default base32 string form: what a schema 1 pin accepted as the CID of its content. */
export const CID_PATTERN = /^b[a-z2-7]{20,200}$/

/** The one identifier form a pin names its content in: a content id, the form of a record type that its record fixes. A pin of another form is a later decision; the disk shape holds it already. */
const CONTENT_FORM = 'cid'
const CONTENT_PREFIX = `${CONTENT_FORM}:` as const

const CONTENT_VIA: ReadonlySet<string> = new Set(['content', 'key', 'dnslink'])

/**
 * What a schema 1 pin's words stand for: the record type of its content, how the name led there, and whether the pin reads as followed content. A schema 1 pin cannot say whether the content its word names stays the same or moves
 * (a feed's), and nothing is read from the network to find out, so a word the table marks `followed` reads as the weaker claim: followed content, never "the content's own hash". The next install of the record writes the claim as
 * that install finds it. Read through `pin-format-1.json`, only for a pin written before schema 2.
 */
interface Format1Via { readonly type: string, readonly via: ContentAddress['via'], readonly followed: boolean }

const FORMAT_1_VIA: ReadonlyMap<string, Format1Via> = new Map(Object.entries(format1.via).map(([word, entry]): [string, Format1Via] => {
  if (recordTypeDefinition(entry.type) === undefined || !CONTENT_VIA.has(entry.via)) throw new Error(`pin-format-1.json: ${word} names a record type or a way this build does not define`)
  const followed = (entry as { followed?: unknown }).followed === true
  if (followed && entry.via === 'key') throw new Error(`pin-format-1.json: ${word} reads as followed content through a key, which a pin never holds`)
  return [word, { type: entry.type, via: entry.via as ContentAddress['via'], followed }]
}))

const FORMAT_1_RECORD: ReadonlyMap<string, string> = new Map(Object.entries(format1.record).map(([word, type]): [string, string] => {
  if (recordTypeDefinition(type)?.textKey === undefined) throw new Error(`pin-format-1.json: ${word} names a record type with no text key`)
  return [word, type]
}))

/**
 * Where a bundle fetched by a name or an address of content came from: the content id every one of its files was verified against, which is also the identifier
 * a Web3 Score provider assesses, the record type that names how such content is read, and how the name led there. Held and written in one shape.
 */
export interface ContentAddress {
  /** The content's own identifier, `<prefix>:<value>`: a form of `type` the type's data says a record fixes, which this build takes in the `cid` form alone (`contentCid`). */
  readonly identity: `${typeof CONTENT_PREFIX}${string}`
  /** The record type that reads the content, one this build defines. */
  readonly type: string
  /** What the record named: the content itself, a key whose signed value names it, or a DNS name whose published value does. */
  readonly via: 'content' | 'key' | 'dnslink'
  /** The text record of the name the bundle was installed from, a record type that has a text key; absent: the owner's contenthash. An update check reads this record again and no other. */
  readonly record?: TextRecordType
  /** The block the name was proven at, the newest the light client had verified; absent for a test build's fixture name. */
  readonly block?: number
  /** Whether every pointer from the name to the content was verified: false through a DNSLink, through a key whose latest value only a reader said, or when the node that answered cannot prove its answers. */
  readonly pointersVerified: boolean
  /** The Ethereum node that said what the name points to: its id, the name the person sees, and whether it said it proved the answer. Present only on a pin read from disk that names its node: the host sends no chain step, so a pin written now has none. Absent: proven, naming no node (a pin a `resolver` said names that resolver instead). */
  readonly answeredBy?: { readonly id: string, readonly provider: string, readonly proven: boolean }
  /**
   * The name resolver that said what the name points to: the registry id of the row (`row`, the one the Web3 Score providers rate it under), the name its row gave it, its word on whether it proved the
   * answer, and the handles of the nodes its own reads went through (as main named them to the host), which hold the page to what they are rated at. Never beside `answeredBy`: one of the two said the name.
   * A reader holds the page to the row's rating now: a pin whose `row` is absent, or is a row the browser no longer holds, reads as a name resolver nobody could check. Absent: no resolver said it.
   */
  readonly resolver?: { readonly row?: string, readonly provider: string, readonly proven: boolean, readonly provedBy?: readonly string[] }
  /**
   * The installed reader whose word is the content of a name that leads to a key whose latest value only a reader could read (`pointersVerified` is then false): the registry id of its row. Nothing here read the key's latest value, so the page
   * rests on the reader as much as on the content, and a reader holds the page to the row's rating now: a pin whose row the browser no longer holds, or no longer reads as a reader that hashes every block, is held as a page nobody checked.
   */
  readonly reader?: { readonly row: string }
  /**
   * Present when the identity is one that stays the same while the content moves (a feed's): the bundle was followed to the latest version its reader found (a feed's freshness is never provable), so the identity is never the content's own hash and the pin is
   * shown as followed content, never as fixed. Absent: the identity is the content's own hash, as a record names it. Never beside a key, whose content is the reader's word already, and only in the shape of schema 2.
   */
  readonly followed?: true
  /**
   * With `followed`: the state of the content its reader found when the bundle was read (a feed's update, as the reader names it), which is what the content was at then. The identity stays the same while the content moves, so
   * an update check holds it against the one the name gives now, and a moved feed is an update as a moved name is. Absent for a followed pin written before it was kept: such a pin cannot be told from a moved feed, and the check reads it once.
   */
  readonly version?: string
}

/**
 * A content address as an origin's name gives it now: what a pin may keep of it (`ContentAddress`), and, for content followed to a version of its own, the content id a Web3 score of that version is filed under. The id is
 * set only while the word of the reader that named the version counts (a reader a provider rates Level 1 names none), and is never written into a pin.
 */
export interface ContentRead extends ContentAddress {
  readonly scored?: string
}

/** The content id of a pin's content: the value of its `cid` form; none for no content. */
export function contentCid (content: Pick<ContentAddress, 'identity'>): string
export function contentCid (content: Pick<ContentAddress, 'identity'> | undefined): string | undefined
export function contentCid (content: Pick<ContentAddress, 'identity'> | undefined): string | undefined {
  return content?.identity.slice(CONTENT_PREFIX.length)
}

/** The identity a content id is named by in a pin. */
export function identityOfCid (cid: string): ContentAddress['identity'] {
  return `${CONTENT_PREFIX}${cid}`
}

/** The longest node id or name a pin records. */
const MAX_NODE_NAME = 64

/** The longest registry id of a resolver row a pin records: an origin and a declaration id. */
const MAX_RESOLVER_ROW = 512

/** The most node handles a pin records for a resolver's reads, and the form of one: what main hands the verifier host. */
const MAX_RESOLVER_NODES = 16
const NODE_HANDLE = /^[a-z0-9]{1,32}$/
const isNodeHandles = (v: unknown): v is readonly string[] => isArray(v) && v.length <= MAX_RESOLVER_NODES && v.every((handle) => isString(handle) && NODE_HANDLE.test(handle))

/** Control and format characters (bidi overrides, zero-width joiners): a node name is shown to the person, so it carries none. */
const UNSHOWABLE = /[\p{Cc}\p{Cf}]/u

/**
 * `raw` as the content address a pin of `schema` holds, or null. Schema 2 is read strictly: the record type is one this build defines, the identity is printable text in a form of that
 * type its record fixes (the `cid` form), the way is one the type's data supports, and the text record, when there is one, is the type of the content (the record a name was installed from holds content of its own type), which has a text key. Schema 1 is read as it always was (a CID of its own pattern,
 * and four words for the way) and its words translated through `pin-format-1.json`, so a pin written before is accepted as it was and nothing is repaired; a word the table marks `followed` reads as followed content, the weaker claim,
 * since a pin of that word cannot say whether its content moves.
 */
export function parseContentAddress (raw: unknown, schema: 1 | 2 = PIN_SCHEMA_VERSION): ContentAddress | null {
  if (typeof raw !== 'object' || raw === null) return null
  const pointersVerified = ownProperty(raw, 'pointersVerified', (v): v is boolean => typeof v === 'boolean')
  if (pointersVerified === undefined) return null
  const named = schema === 1 ? parseNamed1(raw) : parseNamed2(raw)
  if (named === null) return null
  const block = ownProperty(raw, 'block', isFiniteNumber)
  if (Object.hasOwn(raw, 'block') && (block === undefined || !Number.isSafeInteger(block) || block < 0)) return null
  const answeredBy = parseAnsweredBy(raw)
  if (answeredBy === null || (answeredBy !== undefined && !answeredBy.proven && pointersVerified)) return null
  const resolver = parseResolver(raw)
  if (resolver === null || (resolver !== undefined && (answeredBy !== undefined || (!resolver.proven && pointersVerified)))) return null
  const reader = parseReader(raw)
  if (reader === null || (reader !== undefined && pointersVerified)) return null
  const written = ownProperty(raw, 'followed', (v): v is true => v === true)
  if (Object.hasOwn(raw, 'followed') && (written === undefined || schema === 1 || named.via === 'key')) return null
  const followed = written ?? named.followed
  const version = ownProperty(raw, 'version', isString)
  // Read only beside a `followed` mark the file holds itself (a schema 1 pin never wrote one, whatever its type reads as), and only as text of an identity's form.
  if (Object.hasOwn(raw, 'version') && (version === undefined || written === undefined || schema === 1 || !IDENTITY_TEXT.test(version))) return null
  return { identity: named.identity, type: named.type, via: named.via, pointersVerified, ...(block === undefined ? {} : { block }), ...(answeredBy === undefined ? {} : { answeredBy }), ...(resolver === undefined ? {} : { resolver }), ...(reader === undefined ? {} : { reader }), ...(followed === undefined ? {} : { followed }), ...(version === undefined ? {} : { version }), ...(named.record === undefined ? {} : { record: named.record }) }
}

interface Named { readonly identity: ContentAddress['identity'], readonly type: string, readonly via: ContentAddress['via'], readonly record?: TextRecordType, readonly followed?: true }

function parseNamed2 (raw: object): Named | null {
  const type = ownProperty(raw, 'type', isString)
  const definition = type === undefined ? undefined : recordTypeDefinition(type)
  const identity = ownProperty(raw, 'identity', isString)
  const via = ownProperty(raw, 'via', isString)
  if (type === undefined || definition === undefined || identity === undefined || via === undefined || !IDENTITY_TEXT.test(identity) || !CONTENT_VIA.has(via)) return null
  const form = matchIdentifier(definition, identity)
  if (form === null || !form.fixedByRecord || form.prefix !== CONTENT_FORM) return null
  if ((via === 'key' && definition.key === undefined) || (via === 'dnslink' && definition.dnslink === undefined)) return null
  const record = ownProperty(raw, 'record', isString)
  if (Object.hasOwn(raw, 'record') && (record === undefined || record !== type || definition.textKey === undefined)) return null
  return { identity: identity as Named['identity'], type, via: via as ContentAddress['via'], ...(record === undefined ? {} : { record: record as TextRecordType }) }
}

function parseNamed1 (raw: object): Named | null {
  const cid = ownProperty(raw, 'cid', isString)
  const word = ownProperty(raw, 'via', isString)
  const way = word === undefined ? undefined : FORMAT_1_VIA.get(word)
  if (cid === undefined || !CID_PATTERN.test(cid) || way === undefined) return null
  const recordWord = ownProperty(raw, 'record', isString)
  const record = recordWord === undefined ? undefined : FORMAT_1_RECORD.get(recordWord)
  if (Object.hasOwn(raw, 'record') && record === undefined) return null
  return { identity: identityOfCid(cid), type: way.type, via: way.via, ...(record === undefined ? {} : { record: record as TextRecordType }), ...(way.followed ? { followed: true as const } : {}) }
}

/**
 * The record an update check of the app `pin` belongs to reads again: its text record, `contenthash` (the owner's) when the pin names none,
 * and undefined for an app with no pin or one not fetched through a name (an https record's bundle, a plain website), which has no name to check.
 */
export function recordOfPin (pin: Pick<PinRecord, 'content'> | null): RecordType | undefined {
  return pin?.content === undefined ? undefined : pin.content.record ?? 'contenthash'
}

/** The resolver a pin records as having answered: undefined when it records none, null when what it records is not a resolver this build can show. */
function parseResolver (raw: object): ContentAddress['resolver'] | null | undefined {
  if (!Object.hasOwn(raw, 'resolver')) return undefined
  const held = (raw as { resolver?: unknown }).resolver
  if (typeof held !== 'object' || held === null) return null
  const provider = ownProperty(held, 'provider', isString)
  const proven = ownProperty(held, 'proven', (v): v is boolean => typeof v === 'boolean')
  if (provider === undefined || provider.length === 0 || provider.length > MAX_NODE_NAME || UNSHOWABLE.test(provider) || proven === undefined) return null
  const row = ownProperty(held, 'row', isString)
  if (Object.hasOwn(held, 'row') && (row === undefined || row.length === 0 || row.length > MAX_RESOLVER_ROW || UNSHOWABLE.test(row))) return null
  const named = { ...(row === undefined ? {} : { row }), provider, proven }
  if (!Object.hasOwn(held, 'provedBy')) return named
  const handles = (held as { provedBy?: unknown }).provedBy
  return isNodeHandles(handles) ? { ...named, provedBy: [...handles] } : null
}

/** The reader a pin records as having said a key's CID: undefined when it records none, null when what it records is not a row id. */
function parseReader (raw: object): ContentAddress['reader'] | null | undefined {
  if (!Object.hasOwn(raw, 'reader')) return undefined
  const held = (raw as { reader?: unknown }).reader
  if (typeof held !== 'object' || held === null) return null
  const row = ownProperty(held, 'row', isString)
  return row === undefined || row.length === 0 || row.length > MAX_RESOLVER_ROW || UNSHOWABLE.test(row) ? null : { row }
}

/** The node a pin records as having answered: undefined when it records none, null when what it records is not a node. */
function parseAnsweredBy (raw: object): ContentAddress['answeredBy'] | null | undefined {
  if (!Object.hasOwn(raw, 'answeredBy')) return undefined
  const held = (raw as { answeredBy?: unknown }).answeredBy
  if (typeof held !== 'object' || held === null) return null
  const id = ownProperty(held, 'id', isString)
  const provider = ownProperty(held, 'provider', isString)
  const proven = ownProperty(held, 'proven', (v): v is boolean => typeof v === 'boolean')
  if (id === undefined || id.length === 0 || id.length > MAX_NODE_NAME || UNSHOWABLE.test(id)) return null
  if (provider === undefined || provider.length === 0 || provider.length > MAX_NODE_NAME || UNSHOWABLE.test(provider) || proven === undefined) return null
  return { id, provider, proven }
}

/**
 * What the broker persists once a bundle is accepted (TOFU or a re-consented
 * update). Deliberately does NOT carry `versionFloor`: that value survives a
 * browser restart (A57), which this record does not need to -- it lives in
 * the grant ledger / browser-secrets tier instead (ADR-0003's four-tier
 * table, which this record is a fifth thing next to). Unlike this record,
 * the floor is NOT meant to survive a full "remove this app" action --
 * `ADR-0009`'s 2026-09-04 amendment corrects its own earlier claim that it
 * must survive that too.
 */
export interface PinRecord {
  /**
   * Bumped on any change to this shape, never mutated in place -- an
   * existing pin on disk must stay readable by a broker that has since moved
   * to a newer schema. The version of the file this record was read from, or
   * `PIN_SCHEMA_VERSION` for one built here: a pin read as schema 1 holds its
   * `content` in the same shape as any other (`parseContentAddress`), and only
   * `fromBundleTree` makes a record to write.
   */
  readonly schema: 1 | 2
  /** The web origin this pin belongs to. Matches Grant.origin's definition. */
  readonly origin: string
  /** The bundle hash this pin was computed for -- see ./bundle-hash.js. */
  readonly bundleHash: string
  /**
   * THE PINNED ASSET SET. Load-bearing, not bookkeeping: this is the only
   * thing that can answer security-model.md T21's fail-closed question ("is
   * this requested path one this bundle ever claimed?"). The root alone
   * cannot -- a root is a single opaque digest, not a membership index.
   */
  readonly assets: readonly PinnedAsset[]
  /** `Manifest.version` of the pinned bundle. */
  readonly version: string
  /** When this pin was written, epoch milliseconds. */
  readonly pinnedAt: number
  /** Present only for a bundle fetched by the address of its content, through a name or not. Optional, so a pin with none still reads. */
  readonly content?: ContentAddress
}

/**
 * Parses a value read from disk into a PinRecord, or null if it does not
 * validate. NEVER THROWS -- a malformed pin file must deny gracefully
 * (nothing is pinned, so nothing runs from cache), not crash the broker.
 *
 * Every field is checked as an OWN property with the expected primitive
 * shape before being trusted, the same discipline update.ts's patternsFor
 * applies to a manifest: a `__proto__` key must not resolve through the
 * prototype chain to something that looks valid, and a wrong-shaped value
 * must not throw partway through validation.
 */
export function parsePinRecord (raw: unknown): PinRecord | null {
  if (typeof raw !== 'object' || raw === null) return null

  const schema = ownProperty(raw, 'schema', isFiniteNumber)
  if (schema === undefined || !READ_SCHEMAS.has(schema)) return null

  const origin = ownProperty(raw, 'origin', isString)
  if (origin === undefined || !isCanonicalOrigin(origin)) return null

  const bundleHash = ownProperty(raw, 'bundleHash', isString)
  if (bundleHash === undefined || !BUNDLE_HASH_PATTERN.test(bundleHash)) return null

  const version = ownProperty(raw, 'version', isString)
  if (version === undefined || version.length === 0) return null

  const pinnedAt = ownProperty(raw, 'pinnedAt', isFiniteNumber)
  if (pinnedAt === undefined) return null

  const assets = parseAssets(raw)
  if (assets === null) return null

  const read = schema === 1 ? 1 : 2
  if (!Object.hasOwn(raw, 'content')) return { schema: read, origin, bundleHash, assets, version, pinnedAt }
  const content = parseContentAddress((raw as { content?: unknown }).content, read)
  if (content === null) return null
  return { schema: read, origin, bundleHash, assets, version, pinnedAt, content }
}

/**
 * Every rule bundleTree() applies to an entry set, applied again to a record
 * read off disk. The two MUST refuse the same things: if this one is the more
 * permissive, then the untrusted-input path is the one that decides what the
 * code cache reconstructs, which is backwards. Before 2026-08-27 this accepted
 * an empty asset set, a set with no manifest leaf, colliding paths, and an
 * unbounded number of them.
 */
function parseAssets (raw: object): readonly PinnedAsset[] | null {
  const value = ownProperty(raw, 'assets', isArray)
  if (value === undefined) return null
  if (value.length === 0 || value.length > MAX_BUNDLE_ENTRIES) return null

  const assets: PinnedAsset[] = []
  const seenPaths = new Set<string>()
  const seenKeys = new Set<string>()
  let hasManifest = false
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) return null
    const path = ownProperty(entry, 'path', isString)
    const leaf = ownProperty(entry, 'leaf', isString)
    // Held to bundle-hash.ts's definition, not merely "a non-empty string".
    // A record that reaches here did not necessarily come from bundleTree():
    // it came off disk. The pinned asset set is both T21's allowlist and the
    // map the code cache is laid out from, so a traversal segment or a NUL
    // byte surviving into it is a path the broker itself would then write.
    if (path === undefined || !isValidCanonicalPath(path)) return null
    if (leaf === undefined || !BUNDLE_HASH_PATTERN.test(leaf)) return null
    // A pin record with a duplicated path is malformed -- it cannot have come
    // from bundleTree(), which rejects duplicate/colliding paths before
    // producing a root at all. Nor can one whose paths merely COLLIDE: the
    // record is the code cache's layout map, so two paths naming one file
    // here are two writes to one file there.
    if (seenPaths.has(path)) return null
    const key = collisionKey(path)
    if (seenKeys.has(key)) return null
    seenPaths.add(path)
    seenKeys.add(key)
    if (path === MANIFEST_PATH) hasManifest = true
    assets.push({ path, leaf })
  }

  // bundleTree() cannot produce a root without one, so a record claiming
  // otherwise did not come from a bundle this broker ever hashed.
  if (!hasManifest) return null

  return assets
}

/**
 * THE FAIL-CLOSED CHECK (security-model.md T21). True only if `canonicalPath`
 * is EXACTLY one of the paths this pin claims -- an allowlist membership
 * test, nothing more.
 *
 * Deliberately does no normalisation of its own: no trailing-slash strip, no
 * case fold, no percent-decode. `canonicalPath` must already be the output of
 * bundle-hash.ts's `canonicalAssetPath` (or an equivalently-derived string),
 * exactly as it was when the bundle was hashed. A path that differs from
 * every pinned path by so much as one character -- trailing slash, case,
 * percent-encoding -- is NOT in the set and is denied. That is the fail-
 * closed rule ADR-0005's amendment names directly: "a same-origin request
 * whose path is not in the pinned set is denied, not fetched," which is what
 * stops "one unsigned `<script>` into a code-split chunk the pinned asset set
 * never covered."
 */
export function isPinnedPath (pin: Pick<PinRecord, 'assets'>, canonicalPath: string): boolean {
  return pin.assets.some((asset) => asset.path === canonicalPath)
}

/** Fails 'invalid' rather than silently pinning nothing if the tree is empty. */
export function fromBundleTree (
  origin: string,
  bundleHash: string,
  assets: readonly PinnedAsset[],
  version: string,
  pinnedAt: number,
  content?: ContentAddress
): PinRecord {
  if (!isCanonicalOrigin(origin)) throw fail('invalid', `not a canonical origin: ${describePath(origin)}`)
  if (!BUNDLE_HASH_PATTERN.test(bundleHash)) throw fail('invalid', `not a bundle hash: ${bundleHash}`)
  if (assets.length === 0) throw fail('invalid', 'a pin record needs at least one pinned asset')
  if (version.length === 0) throw fail('invalid', 'a pin record needs a non-empty version')
  if (!Number.isFinite(pinnedAt)) throw fail('invalid', 'pinnedAt must be a finite number')

  // This constructor is exported, so it is reachable with an asset list that
  // did NOT come from bundleTree(). Every property the name promises is
  // therefore checked here rather than assumed -- otherwise the two ways of
  // building a record (this and parsePinRecord) hold different lines.
  if (assets.length > MAX_BUNDLE_ENTRIES) {
    throw fail('invalid', `pin record exceeds MAX_BUNDLE_ENTRIES (${assets.length} > ${MAX_BUNDLE_ENTRIES})`)
  }

  const seenPaths = new Set<string>()
  const seenKeys = new Set<string>()
  for (const asset of assets) {
    if (!isValidCanonicalPath(asset.path)) {
      throw fail('invalid', `not a valid canonical path: ${describePath(asset.path)}`)
    }
    if (!BUNDLE_HASH_PATTERN.test(asset.leaf)) {
      throw fail('invalid', `not a leaf digest: ${describePath(asset.leaf)}`)
    }
    if (seenPaths.has(asset.path)) {
      throw fail('invalid', `duplicate pinned path: ${describePath(asset.path)}`)
    }
    const key = collisionKey(asset.path)
    if (seenKeys.has(key)) {
      throw fail('invalid', `pinned paths collide under folding: ${describePath(asset.path)}`)
    }
    seenPaths.add(asset.path)
    seenKeys.add(key)
  }

  // The last asymmetry closed: parsePinRecord rejects a record with no
  // manifest leaf, so building one here would produce a record that cannot be
  // read back. Every rule bundleTree() applies now holds on both paths.
  if (!seenPaths.has(MANIFEST_PATH)) {
    throw fail('invalid', `a pin record needs a leaf at the reserved manifest path ${MANIFEST_PATH}`)
  }

  // COPIED, NOT ALIASED. `readonly` is a compile-time claim; storing the
  // caller's array by reference means every check above can be undone after
  // this returns, and what it would be undone on is T21's allowlist.
  // parsePinRecord already builds a fresh array; this path did not.
  const copied = assets.map((a) => ({ ...a }))
  if (content === undefined) return { schema: PIN_SCHEMA_VERSION, origin, bundleHash, assets: copied, version, pinnedAt }
  const checked = parseContentAddress(content, PIN_SCHEMA_VERSION)
  if (checked === null) throw fail('invalid', `not a content address: ${JSON.stringify(content)}`)
  return { schema: PIN_SCHEMA_VERSION, origin, bundleHash, assets: copied, version, pinnedAt, content: checked }
}
