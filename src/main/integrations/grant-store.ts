// The record of what a person accepted for each installed integration (`integrations/grants.json`, version 1), keyed by
// the integration's principal. Read once as untrusted text, written whole and atomically after every change. A private
// session reads the records it was copied, keeps every change in memory and writes nothing. A record of an integration
// offered from a loopback or plain-http origin is never written (T13c).
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { isPersistableOrigin, isolationKeyFromUrl } from '../../broker/policy/origin.js'
import type { Principal } from '../../broker/policy/principal.js'
import { isGroupId, parseStandardCode } from '../../broker/policy/standard-code.js'
import { INTEGRATION_TYPES } from '../../contracts/index.js'
import type { IntegrationType, StandardCode } from '../../contracts/index.js'
import { hasOwnPrincipal } from '../../integrations/grant-record.js'
import type { GrantConformance, GrantedUse, IntegrationGrant, IntegrationGrantItem } from '../../integrations/grant-record.js'
import { isPublisher } from '../../integrations/publisher.js'
import type { PublisherStop, StopReason } from '../../integrations/publisher.js'
import { BROWSER_SCOPE } from '../../integrations/registry-model.js'
import type { ConformanceFailure } from '../../standards/conformance.js'
import type { EntryScope } from '../../integrations/registry-model.js'
import { MAX_ROWS } from './entry-codec.js'
import { GRANTS_FILE, INTEGRATIONS_DIR, isRecord, readStoredFile } from './stored-file.js'
import type { Log } from './stored-file.js'
import { noteKeptGrants } from './unread-problems.js'
import { rawRows } from './unread-rows.js'

const FILE_VERSION = 1
const MAX_ITEMS = 64
const MAX_TEXT = 128
const SHA256 = /^[0-9a-f]{64}$/
const BUNDLE_HASH = /^[A-Za-z0-9:_.+/=-]{1,128}$/

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT
const isMoment = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

function scopeOf (value: unknown): EntryScope | undefined {
  if (value === BROWSER_SCOPE) return BROWSER_SCOPE
  if (isRecord(value) && typeof value.origin === 'string' && isolationKeyFromUrl(value.origin) === value.origin) return { origin: value.origin }
  return undefined
}

function itemsOf (value: unknown): IntegrationGrantItem[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_ITEMS) return undefined
  const items: IntegrationGrantItem[] = []
  for (const item of value as unknown[]) {
    if (!isRecord(item) || !isText(item.id) || typeof item.risk !== 'number' || !Number.isFinite(item.risk) || item.risk < 0) return undefined
    if (typeof item.optional !== 'boolean' || typeof item.on !== 'boolean') return undefined
    items.push({ id: item.id, risk: item.risk, optional: item.optional, on: item.on })
  }
  return items
}

function usesOf (value: unknown): GrantedUse[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_ITEMS) return undefined
  const uses: GrantedUse[] = []
  for (const use of value as unknown[]) {
    if (!isRecord(use) || typeof use.code !== 'string' || parseStandardCode(use.code) === null) return undefined
    if (!Array.isArray(use.groups) || use.groups.length > MAX_ITEMS || !use.groups.every((group): group is string => typeof group === 'string' && isGroupId(group))) return undefined
    uses.push({ code: use.code, groups: use.groups })
  }
  return uses
}

function overridesOf (value: unknown): Record<StandardCode, string> | undefined {
  if (!isRecord(value) || Object.keys(value).length > MAX_ITEMS) return undefined
  const overrides: Record<StandardCode, string> = {}
  for (const [code, id] of Object.entries(value)) {
    if (parseStandardCode(code) === null || !isText(id)) return undefined
    overrides[code] = id
  }
  return overrides
}

function conformanceOf (value: unknown): GrantConformance | undefined {
  if (!isRecord(value) || !isCount(value.passed) || !isCount(value.ran) || !isCount(value.skipped) || !isCount(value.answered) || !isMoment(value.at)) return undefined
  if (!Array.isArray(value.failed) || value.failed.length > MAX_ITEMS) return undefined
  const failed: ConformanceFailure[] = []
  for (const failure of value.failed as unknown[]) {
    if (!isRecord(failure) || typeof failure.fn !== 'string' || typeof failure.reason !== 'string' || failure.fn.length > MAX_TEXT || failure.reason.length > 512) return undefined
    failed.push({ fn: failure.fn, reason: failure.reason })
  }
  return { passed: value.passed, ran: value.ran, skipped: value.skipped, answered: value.answered, at: value.at, failed }
}

function pinsOf (value: unknown): Record<StandardCode, string> | undefined {
  if (!isRecord(value) || Object.keys(value).length > MAX_ITEMS) return undefined
  const pins: Record<StandardCode, string> = {}
  for (const [code, pin] of Object.entries(value)) {
    if (parseStandardCode(code) === null || typeof pin !== 'string' || pin.length > MAX_TEXT) return undefined
    pins[code] = pin
  }
  return pins
}

const STOP_REASONS: readonly StopReason[] = ['new-publisher', 'not-recorded']

function stopOf (value: unknown): PublisherStop | undefined {
  if (!isRecord(value) || !(STOP_REASONS as readonly unknown[]).includes(value.reason) || !isMoment(value.at)) return undefined
  if (value.seen !== undefined && !isPublisher(value.seen)) return undefined
  return { reason: value.reason as StopReason, at: value.at, ...(value.seen === undefined ? {} : { seen: value.seen }) }
}

/** One stored record, or null. A record that names a principal other than the one its origin and declaration make is no record. */
export function grantOf (item: unknown): IntegrationGrant | null {
  if (!isRecord(item)) return null
  const { principal, origin, declarationId, type, declarationHash, bundleHash, grantedAt, conformance, publisher, stopped } = item
  if (typeof principal !== 'string' || typeof origin !== 'string' || typeof declarationId !== 'string') return null
  if (typeof type !== 'string' || !(INTEGRATION_TYPES as readonly string[]).includes(type)) return null
  if (typeof declarationHash !== 'string' || !SHA256.test(declarationHash) || !isMoment(grantedAt)) return null
  if (bundleHash !== undefined && (typeof bundleHash !== 'string' || !BUNDLE_HASH.test(bundleHash))) return null
  const scope = scopeOf(item.scope)
  const grants = itemsOf(item.grants)
  const uses = usesOf(item.uses)
  const providerOverrides = overridesOf(item.providerOverrides)
  const held = conformance === undefined ? undefined : conformanceOf(conformance)
  const pins = item.listPins === undefined ? undefined : pinsOf(item.listPins)
  if (scope === undefined || grants === undefined || uses === undefined || providerOverrides === undefined || (conformance !== undefined && held === undefined) || (item.listPins !== undefined && pins === undefined)) return null
  if (publisher !== undefined && !isPublisher(publisher)) return null
  const stop = stopped === undefined ? undefined : stopOf(stopped)
  if (stopped !== undefined && stop === undefined) return null
  const grant: IntegrationGrant = {
    principal,
    origin,
    declarationId,
    type: type as IntegrationType,
    scope,
    grants,
    uses,
    providerOverrides,
    declarationHash,
    ...(bundleHash === undefined ? {} : { bundleHash }),
    ...(held === undefined ? {} : { conformance: held }),
    ...(pins === undefined ? {} : { listPins: pins }),
    ...(publisher === undefined ? {} : { publisher }),
    ...(stop === undefined ? {} : { stopped: stop }),
    grantedAt
  }
  return hasOwnPrincipal(grant) ? grant : null
}

/** A record of the file that holds and is past the cap: where it stood in the list, and the record. */
export interface PastRecord {
  readonly index: number
  readonly grant: IntegrationGrant
}

/**
 * The records a file lists, in file order; one that does not hold, or repeats an earlier principal, is dropped and counted. When more than `MAX_ROWS`
 * hold, `grants` are the newest `MAX_ROWS` (the ones listed last, the ones the person granted last) and the older ones are `past`: this build keeps them
 * as the file has them and none of them acts.
 */
export function parseGrants (list: unknown): { readonly grants: IntegrationGrant[], readonly dropped: number, readonly past: readonly PastRecord[] } {
  if (!Array.isArray(list)) return { grants: [], dropped: 0, past: [] }
  const found: PastRecord[] = []
  const seen = new Set<Principal>()
  let dropped = 0
  for (const [index, item] of (list as unknown[]).entries()) {
    const grant = grantOf(item)
    if (grant === null || seen.has(grant.principal)) { dropped += 1; continue }
    seen.add(grant.principal)
    found.push({ index, grant })
  }
  const older = Math.max(0, found.length - MAX_ROWS)
  return { grants: found.slice(older).map(({ grant }) => grant), dropped, past: found.slice(0, older) }
}

/** The records of the profile folder `userData`, read without a store; the records a private session is copied from. */
export function readStoredGrants (userData: string, log: Log = () => {}): readonly IntegrationGrant[] {
  const read = readStoredFile(join(userData, INTEGRATIONS_DIR, GRANTS_FILE), FILE_VERSION, log, { setAside: false })
  return read.kind === 'read' ? parseGrants(read.file.grants).grants : []
}

/** The records of the folder `userData`, or undefined when the file is not there or cannot be read as a file of this version: unlike `readStoredGrants`, what it does not say is not read as "no records". */
export function readStoredGrantsIfPresent (userData: string, log: Log = () => {}): readonly IntegrationGrant[] | undefined {
  const read = readStoredFile(join(userData, INTEGRATIONS_DIR, GRANTS_FILE), FILE_VERSION, log, { setAside: false })
  return read.kind === 'read' ? parseGrants(read.file.grants).grants : undefined
}

/** A record past the cap, as the file had it. It never acts; it is written back before the records that do. */
interface KeptGrant {
  readonly principal: Principal
  readonly text: string
}

/** The text of grants.json for `grants`, after the texts of `kept`, which are older than all of them. */
export const serializeGrants = (grants: readonly IntegrationGrant[], kept: readonly KeptGrant[] = []): string =>
  `{"version":${String(FILE_VERSION)},"grants":[${[...kept.map(({ text }) => text), ...grants.map((grant) => JSON.stringify(grant))].join(',')}]}`

/** The change could not be kept. */
export class GrantStoreError extends Error {}

export interface GrantStoreOptions {
  /** False for a private session: the file is read and nothing is written. */
  readonly writable: boolean
  readonly log?: Log
}

/** The records `past` the cap as the file wrote them, in file order; each is written from what was parsed when the file's text cannot be matched to its list. */
function keptOf (past: readonly PastRecord[], list: unknown, text: string): KeptGrant[] {
  const texts = rawRows(text, 'grants')
  const matched = Array.isArray(list) && texts?.length === list.length
  return past.map(({ index, grant }) => ({ principal: grant.principal, text: (matched ? texts[index] : undefined) ?? JSON.stringify(grant) }))
}

export class GrantStore {
  readonly #path: string
  readonly #writable: boolean
  readonly #log: Log
  #grants: Map<Principal, IntegrationGrant> | undefined
  /** The records past the cap that the file listed, oldest first: kept as written, never read as records. */
  #kept: readonly KeptGrant[] = []
  #held: string | undefined
  #blocked = false
  #stopped: ReadonlySet<Principal> | undefined
  /** Principals stopped in memory because the disk refused the record that says so; they read as stopped until a record is kept for them. */
  readonly #forced = new Set<Principal>()
  readonly #listeners = new Set<(principal: Principal) => void>()

  constructor (userData: string, options: GrantStoreOptions) {
    this.#path = join(userData, INTEGRATIONS_DIR, GRANTS_FILE)
    this.#writable = options.writable
    this.#log = options.log ?? ((message: string) => { console.warn(message) })
  }

  get (principal: Principal): IntegrationGrant | undefined {
    return this.#loaded().get(principal)
  }

  list (): readonly IntegrationGrant[] {
    return [...this.#loaded().values()]
  }

  /** The principals whose integration waits for the person to accept its publisher. The same set is answered until a record changes. */
  stopped (): ReadonlySet<Principal> {
    this.#stopped ??= new Set([...this.#loaded().values()].flatMap((grant) => grant.stopped === undefined && !this.#forced.has(grant.principal) ? [] : [grant.principal]))
    return this.#stopped
  }

  /** Keeps `grant`, replacing the record of its principal. Throws `GrantStoreError`, having changed nothing, when it cannot be written. */
  put (grant: IntegrationGrant): void {
    if (!hasOwnPrincipal(grant)) throw new GrantStoreError('the record names a principal its origin and declaration do not make')
    const next = new Map(this.#loaded())
    next.set(grant.principal, grant)
    this.#commit(next, grant.principal, [], this.#keptWithout([grant.principal]))
  }

  /** Reads `principal` as stopped though its record could not be written; the next record kept for it replaces this. */
  forceStopped (principal: Principal): void {
    if (!this.#loaded().has(principal)) return
    this.#forced.add(principal)
    this.#stopped = undefined
    for (const listener of [...this.#listeners]) listener(principal)
  }

  /** Keeps every record of `grants` in one write: all of them change or none does. Throws `GrantStoreError`, having changed nothing, when it cannot be written. */
  putAll (grants: readonly IntegrationGrant[]): void {
    if (grants.length === 0) return
    if (!grants.every(hasOwnPrincipal)) throw new GrantStoreError('a record names a principal its origin and declaration do not make')
    const next = new Map(this.#loaded())
    for (const grant of grants) next.set(grant.principal, grant)
    this.#commit(next, grants[0]!.principal, grants.slice(1).map((grant) => grant.principal), this.#keptWithout(grants.map((grant) => grant.principal)))
  }

  /** Forgets the record of a principal, and the one of it past the cap; false when there was none. Throws `GrantStoreError`, having changed nothing, when it cannot be written. */
  delete (principal: Principal): boolean {
    const kept = this.#keptWithout([principal])
    if (!this.#loaded().has(principal) && kept.length === this.#kept.length) return false
    const next = new Map(this.#loaded())
    next.delete(principal)
    this.#commit(next, principal, [], kept)
    return true
  }

  /** Called with the principal after every change. Returns the removal. */
  onChange (listener: (principal: Principal) => void): () => void {
    this.#listeners.add(listener)
    return () => { this.#listeners.delete(listener) }
  }

  /** The records past the cap that stay when the records of `principals` are written or forgotten: a record is never listed twice, and a forgotten one does not come back. */
  #keptWithout (principals: readonly Principal[]): readonly KeptGrant[] {
    this.#loaded()
    return this.#kept.filter((kept) => !principals.includes(kept.principal))
  }

  #commit (next: Map<Principal, IntegrationGrant>, principal: Principal, others: readonly Principal[], kept: readonly KeptGrant[]): void {
    this.#write(next, kept)
    this.#grants = next
    this.#kept = kept
    this.#stopped = undefined
    for (const changed of [principal, ...others]) {
      this.#forced.delete(changed)
      for (const listener of [...this.#listeners]) listener(changed)
    }
  }

  #loaded (): Map<Principal, IntegrationGrant> {
    if (this.#grants !== undefined) return this.#grants
    const read = readStoredFile(this.#path, FILE_VERSION, this.#log)
    if (read.kind === 'unreadable' && !read.kept) this.#blocked = true
    const parsed = read.kind === 'read' ? parseGrants(read.file.grants) : { grants: [], dropped: 0, past: [] }
    if (parsed.dropped > 0) this.#log(`[integrations] ${String(parsed.dropped)} grant records did not hold and were left out`)
    this.#kept = read.kind === 'read' ? keptOf(parsed.past, read.file.grants, read.text) : []
    if (this.#kept.length > 0) {
      this.#log(`[integrations] ${String(this.#kept.length)} older grant records are past the ${String(MAX_ROWS)} this build reads, and are kept as the file has them`)
      noteKeptGrants(this.#kept.length)
    }
    this.#held = serializeGrants(parsed.grants, this.#kept)
    this.#grants = new Map(parsed.grants.map((grant) => [grant.principal, grant]))
    this.#stopped = undefined
    return this.#grants
  }

  #write (next: ReadonlyMap<Principal, IntegrationGrant>, kept: readonly KeptGrant[]): void {
    if (!this.#writable) return
    const text = serializeGrants([...next.values()].filter((grant) => isPersistableOrigin(grant.origin)), kept)
    if (text === this.#held) return
    if (this.#blocked) throw new GrantStoreError('grants.json could not be read and is not written over')
    try {
      mkdirSync(dirname(this.#path), { recursive: true, mode: 0o700 })
      writeFileAtomic(this.#path, text)
    } catch (error) {
      throw new GrantStoreError(`grants.json could not be written: ${String(error)}`)
    }
    this.#held = text
  }
}
