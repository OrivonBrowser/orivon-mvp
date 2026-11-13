// What a Web3 Score provider answers, read as docs/architecture/web3-score-provider.md defines
// it. Pure: fetching is ../main/browsing/score-provider-client.ts's job.

import { isMarkId, plainText } from './mark-values.js'
import { canonicalScoreName } from './name-binding.js'
import { readFunctions, readNameCalls } from './operation-functions.js'
import type { FunctionSkip, NameCallSkip, ScoreFunction } from './operation-functions.js'
import type { Assessable } from './website-level.js'

export const SCORE_STANDARD = 'orivon-web3-score/1'
export const MAX_SCORE_FILE_BYTES = 1024 * 1024

export type ScoreSubject = 'website' | 'operation' | 'connection' | 'integration'

export interface Trustlessity {
  readonly level: number
  readonly privacy: boolean
}

export interface ScorePart {
  readonly name: string
  readonly trustlessity: Trustlessity
  readonly note: string | undefined
}

/** What a provider warns a page of. A kind this client does not know is read as `other`: a warning is never dropped for being new. */
export const WARNING_KINDS = ['phishing', 'drainer', 'malware', 'web2', 'other'] as const
export type WarningKind = typeof WARNING_KINDS[number]

export interface ScoreWarning {
  readonly kind: WarningKind
  readonly note: string | undefined
}

/** The Security level a provider gave a page. Provisional: 1 to 4, until the canonical page defines its levels. */
export interface ScoreSecurity {
  readonly level: number
  readonly note: string | undefined
}

export interface Evaluation {
  readonly id: string
  readonly name: string
  readonly version: string | undefined
  readonly evaluated: string
  readonly trustlessity: Trustlessity
  readonly summary: string | undefined
  readonly operations: readonly ScorePart[]
  readonly connections: readonly ScorePart[]
  readonly evidence: readonly string[]
  /** The names the provider judged this build for (website only); empty when it lists none. */
  readonly names: readonly string[]
  /**
   * Set when the provider listed names and this client can use none of them: more than MAX_NAMES, or every entry
   * in a form it does not know. `names` is then empty, yet the evaluation binds to names and not to a manifest.
   */
  readonly namesUnusable?: true
  /** What the provider warns this page of (website and integration only); absent when it gives none. */
  readonly warnings?: readonly ScoreWarning[]
  /** The Security level the provider gives this page (website and integration only); absent when it gives none. */
  readonly security?: ScoreSecurity
  /** The id of one of the provider's own marks (website and integration only); absent when it names none or names one in a form this client does not read. */
  readonly mark?: string
  /** The functions the provider explains for the contract an operation calls (operation only), each read by shape and none matched to a call here; absent when it lists none or none could be read. */
  readonly functions?: readonly ScoreFunction[]
  /** One fixed word for each listed function that was not read, or for a list ignored whole (operation only); absent when nothing was skipped. Never changes the level. */
  readonly skippedFunctions?: readonly FunctionSkip[]
  /** The `sha256:` hashes of the name-call declarations the provider confirms, each once (operation only); absent when it lists none or none could be read. It never changes the level. */
  readonly nameCalls?: readonly string[]
  /** One fixed word for each listed hash that was not read, or for a list ignored whole (operation only); absent when nothing was skipped. */
  readonly skippedNameCalls?: readonly NameCallSkip[]
}

/** Whether an evaluation binds its judgement to names, whether or not this client can read them. */
export function evaluationListsNames (evaluation: Pick<Evaluation, 'names' | 'namesUnusable'>): boolean {
  return evaluation.names.length > 0 || evaluation.namesUnusable === true
}

export interface ProviderDescriptor {
  readonly name: string
  readonly bucketHexChars: number
  readonly about: string | undefined
}

/** Who judged: the name the provider gives itself, and the address the person typed for it. */
export interface ProviderName {
  readonly name: string
  readonly address: string
}

export type ProviderVerdict =
  | { readonly status: 'off' }
  /** A provider is set, but this page's files were not checked (DDOC), so there is nothing to ask about. */
  | { readonly status: 'not-assessable', readonly address: string }
  | { readonly status: 'pending', readonly address: string }
  /** `retryMs`: how soon asking again is worth it, longer on a slow route; absent when asking again would not help. */
  | { readonly status: 'unreachable', readonly address: string, readonly reason: string, readonly retryMs?: number }
  | { readonly status: 'no-score', readonly provider: ProviderName }
  | { readonly status: 'judged', readonly provider: ProviderName, readonly evaluation: Evaluation }

export type BucketLookup =
  | { readonly kind: 'found', readonly evaluation: Evaluation }
  | { readonly kind: 'none' }
  | { readonly kind: 'malformed', readonly reason: string }

const SCALES: Readonly<Record<ScoreSubject, { readonly max: number, readonly privacyFrom: number }>> = {
  website: { max: 4, privacyFrom: 4 },
  operation: { max: 5, privacyFrom: 4 },
  connection: { max: 3, privacyFrom: 3 },
  integration: { max: 4, privacyFrom: 4 }
}

const MAX_PARTS = 32
const MAX_EVIDENCE = 10
const MAX_NAMES = 16
const MAX_WARNINGS = 8
const SECURITY_LEVELS = 4
const BUNDLE_HASH = /^sha256:[0-9a-f]{64}$/
const ARWEAVE_ID = /^[A-Za-z0-9_-]{43}$/
/** A SHA-256 multihash: code 0x12, length 0x20, then the 32-byte digest. */
const TORRENT_MULTIHASH = /^1220[0-9a-f]{64}$/
const TORRENT_INFOHASH = /^[0-9a-f]{40}$/
/** The pointer of an EthFS file: the 20 bytes of its address, without the `0x`. */
const ETHFS_POINTER = /^[0-9a-f]{40}$/
/** The address a protocol integration serves: its scheme, `://`, and a canonical name, which fits one host label (lower-case letters, digits, dots and hyphens, none at either end). */
const SERVED_ADDRESS = /^[a-z][a-z0-9]{0,30}:\/\/[a-z0-9](?:[a-z0-9.-]{0,61}[a-z0-9])?$/
const DATE = /^\d{4}-\d{2}-\d{2}$/

type Fields = Readonly<Record<string, unknown>>

function isFields (value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A string a provider sent for a person to read: plain text in Unicode form C, `plainText`'s rules, so no control, bidirectional or zero-width character reaches a screen. */
const text = plainText

function optionalText (fields: Fields, key: string, max: number): string | undefined | null {
  if (!Object.hasOwn(fields, key)) return undefined
  return text(fields[key], 0, max) ?? null
}

/** The identifier a provider files a page's content under, or undefined for a value of the wrong shape. */
export function scoreIdOf (assessable: Assessable): string | undefined {
  switch (assessable.kind) {
    case 'bundle-hash': return BUNDLE_HASH.test(assessable.value) ? assessable.value : undefined
    case 'cid': return /^[a-z2-7]+$/.test(assessable.value) ? `cid:${assessable.value}` : undefined
    case 'arw': return ARWEAVE_ID.test(assessable.value) ? `arw:${assessable.value}` : undefined
    case 'btmh': return TORRENT_MULTIHASH.test(assessable.value) ? `btmh:${assessable.value}` : undefined
    case 'btih': return TORRENT_INFOHASH.test(assessable.value) ? `btih:${assessable.value}` : undefined
    case 'ethfs': return ETHFS_POINTER.test(assessable.value) ? `ethfs:${assessable.value}` : undefined
    case 'address': return SERVED_ADDRESS.test(assessable.value) ? `address:${assessable.value}` : undefined
  }
}

/**
 * The identifier a connection evaluation files an installed integration under: the identifier of the content the
 * integration was pinned from, as that content's website evaluation files it (a bundle hash, or `cid:`). Undefined for
 * text that is neither, so a value that breaks its shape is never looked up.
 */
export function connectionIdOf (pinned: string): string | undefined {
  if (pinned.startsWith('cid:')) return scoreIdOf({ kind: 'cid', value: pinned.slice('cid:'.length) })
  return scoreIdOf({ kind: 'bundle-hash', value: pinned })
}

const REPORTED_KINDS: ReadonlySet<string> = new Set(['arw', 'btmh', 'btih', 'ethfs'])

/**
 * The identifier for an identity a data source reported (`<type>:<value>`), or undefined when the type is not
 * one a source may report here or the value breaks that type's shape. `cid` and `sha256` are not accepted:
 * those are the core's to derive, so a source cannot claim a CID a provider has rated.
 */
export function scoreIdOfReported (identity: string): string | undefined {
  const colon = identity.indexOf(':')
  const kind = identity.slice(0, colon)
  if (colon < 0 || !REPORTED_KINDS.has(kind)) return undefined
  return scoreIdOf({ kind: kind as 'arw' | 'btmh' | 'btih' | 'ethfs', value: identity.slice(colon + 1) })
}

export function parseDescriptor (value: unknown): ProviderDescriptor | undefined {
  if (!isFields(value) || value['standard'] !== SCORE_STANDARD) return undefined
  const name = text(value['name'], 1, 80)
  const bucketHexChars = value['bucketHexChars']
  const about = optionalText(value, 'about', 2048)
  if (name === undefined || about === null) return undefined
  // Wider buckets would mostly hold one known site each, so the request would name it.
  if (bucketHexChars !== 1 && bucketHexChars !== 2) return undefined
  return { name, bucketHexChars, about }
}

function parseTrustlessity (value: unknown, subject: ScoreSubject): Trustlessity | undefined {
  if (!isFields(value)) return undefined
  const { max, privacyFrom } = SCALES[subject]
  const level = value['level']
  const privacy = value['privacy'] ?? false
  if (typeof level !== 'number' || !Number.isInteger(level) || level < 1 || level > max) return undefined
  if (typeof privacy !== 'boolean' || (privacy && level < privacyFrom)) return undefined
  return { level, privacy }
}

function parseParts (value: unknown, subject: ScoreSubject): ScorePart[] | undefined {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_PARTS) return undefined
  const parts: ScorePart[] = []
  for (const item of value) {
    if (!isFields(item)) return undefined
    const name = text(item['name'], 1, 80)
    const trustlessity = parseTrustlessity(item['trustlessity'], subject)
    const note = optionalText(item, 'note', 300)
    if (name === undefined || trustlessity === undefined || note === null) return undefined
    parts.push({ name, trustlessity, note })
  }
  return parts
}

function parseEvidence (value: unknown): string[] | undefined {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_EVIDENCE) return undefined
  const evidence = value.map((item) => text(item, 1, 2048))
  return evidence.every((item) => item !== undefined) ? evidence : undefined
}

/**
 * The names an evaluation lists. A field that is not a list is ignored. A list past MAX_NAMES, and an entry in a form
 * this client does not know, give no name, because a name form added later must not hide the whole evaluation from
 * an older client; the list is still a list of names, so `unusable` is set when a non-empty list gave none, and the
 * evaluation then binds to names and counts at no name.
 */
function parseNames (value: unknown): { names: string[], unusable: boolean } {
  if (!Array.isArray(value)) return { names: [], unusable: false }
  const names: string[] = []
  if (value.length <= MAX_NAMES) {
    for (const item of value) {
      const name = typeof item === 'string' ? canonicalScoreName(item) : undefined
      if (name !== undefined && !names.includes(name)) names.push(name)
    }
  }
  return { names, unusable: value.length > 0 && names.length === 0 }
}

const isWarningKind = (kind: string): kind is WarningKind => (WARNING_KINDS as readonly string[]).includes(kind)

/** The warnings an evaluation gives: none when the field is absent, `undefined` when it breaks the standard. An entry of a kind this client does not know is an `other`. */
function parseWarnings (value: unknown): ScoreWarning[] | undefined {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_WARNINGS) return undefined
  const warnings: ScoreWarning[] = []
  for (const item of value) {
    if (!isFields(item) || typeof item['kind'] !== 'string') return undefined
    const note = optionalText(item, 'note', 300)
    if (note === null) return undefined
    warnings.push({ kind: isWarningKind(item['kind']) ? item['kind'] : 'other', note })
  }
  return warnings
}

/** The Security level an evaluation gives: `undefined` when the field is absent, `null` when it breaks the standard. */
function parseSecurity (value: unknown): ScoreSecurity | undefined | null {
  if (value === undefined) return undefined
  if (!isFields(value)) return null
  const level = value['level']
  const note = optionalText(value, 'note', 300)
  if (typeof level !== 'number' || !Number.isInteger(level) || level < 1 || level > SECURITY_LEVELS || note === null) return null
  return { level, note }
}

/** One entry, or undefined when any field breaks the standard: the spec treats that as no evaluation at all. */
function parseEvaluation (entry: Fields, subject: ScoreSubject, id: string): Evaluation | undefined {
  const name = text(entry['name'], 1, 80)
  const evaluated = entry['evaluated']
  const trustlessity = parseTrustlessity(entry['trustlessity'], subject)
  const version = optionalText(entry, 'version', 40)
  const summary = optionalText(entry, 'summary', 600)
  const operations = subject === 'website' ? parseParts(entry['operations'], 'operation') : []
  const connections = subject === 'website' ? parseParts(entry['connections'], 'connection') : []
  const evidence = parseEvidence(entry['evidence'])
  const { names, unusable } = subject === 'website' ? parseNames(entry['names']) : { names: [], unusable: false }
  const judgesContent = subject === 'website' || subject === 'integration'
  const warnings = judgesContent ? parseWarnings(entry['warnings']) : []
  const security = judgesContent ? parseSecurity(entry['security']) : undefined
  // How a verdict is drawn is never whether it counts: a mark this client cannot read leaves the verdict standing, unmarked.
  const mark = judgesContent && isMarkId(entry['mark']) ? entry['mark'] : undefined
  const listed = readFunctions(subject === 'operation' ? entry['functions'] : undefined)
  const confirmed = readNameCalls(subject === 'operation' ? entry['nameCalls'] : undefined)
  if (name === undefined || trustlessity === undefined || version === null || summary === null) return undefined
  if (typeof evaluated !== 'string' || !DATE.test(evaluated) || Number.isNaN(Date.parse(evaluated))) return undefined
  if (operations === undefined || connections === undefined || evidence === undefined || warnings === undefined || security === null) return undefined
  return {
    id, name, version, evaluated, trustlessity, summary, operations, connections, evidence, names,
    ...(unusable && { namesUnusable: true as const }),
    ...(warnings.length > 0 && { warnings }),
    ...(security !== undefined && { security }),
    ...(mark !== undefined && { mark }),
    ...(listed.functions.length > 0 && { functions: listed.functions }),
    ...(listed.skipped.length > 0 && { skippedFunctions: listed.skipped }),
    ...(confirmed.hashes.length > 0 && { nameCalls: confirmed.hashes }),
    ...(confirmed.skipped.length > 0 && { skippedNameCalls: confirmed.skipped })
  }
}

/** `id`'s evaluation in the bucket file a provider served for `subject`/`bucket`. */
export function findEvaluation (file: unknown, subject: ScoreSubject, bucket: string, id: string): BucketLookup {
  if (!isFields(file) || file['standard'] !== SCORE_STANDARD) return { kind: 'malformed', reason: `not an ${SCORE_STANDARD} file` }
  if (file['subject'] !== subject || file['bucket'] !== bucket) return { kind: 'malformed', reason: 'it answered for a different bucket' }
  const entries = file['entries']
  if (!Array.isArray(entries)) return { kind: 'malformed', reason: 'it lists no entries' }
  const entry: unknown = entries.find((item) => isFields(item) && item['id'] === id)
  if (!isFields(entry)) return { kind: 'none' }
  const evaluation = parseEvaluation(entry, subject, id)
  return evaluation === undefined ? { kind: 'none' } : { kind: 'found', evaluation }
}

/** A verdict that answers the question: the provider gave a score, or said it has none. */
export function isSettled (verdict: ProviderVerdict): verdict is Extract<ProviderVerdict, { status: 'judged' | 'no-score' }> {
  return verdict.status === 'judged' || verdict.status === 'no-score'
}

/**
 * What to show for a lookup: a provider that could not be asked (still under way, or unreachable) does not
 * withdraw what it last settled for the same page; an answer it gives now, higher or lower, replaces it.
 */
export function verdictToShow (fresh: ProviderVerdict, lastSettled: ProviderVerdict | undefined): ProviderVerdict {
  return (fresh.status === 'pending' || fresh.status === 'unreachable') && lastSettled !== undefined ? lastSettled : fresh
}
