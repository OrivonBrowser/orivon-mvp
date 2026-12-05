// How the file of the records of what a person accepted is read: each stored record is untrusted text until it holds, and an item that does not is dropped and counted, or kept as the file has it
// by the store (`unread-grants.ts`). Pure: no file is read here.
import { isolationKeyFromUrl } from '../../broker/policy/origin.js'
import type { Principal } from '../../broker/policy/principal.js'
import { isGroupId, parseStandardCode } from '../../broker/policy/standard-code.js'
import { INTEGRATION_TYPES } from '../../contracts/index.js'
import type { IntegrationType, StandardCode } from '../../contracts/index.js'
import { hasOwnPrincipal } from '../../integrations/grant-record.js'
import type { GrantConformance, GrantedUse, IntegrationGrant, IntegrationGrantItem } from '../../integrations/grant-record.js'
import { publisherOf } from '../../integrations/publisher.js'
import type { PublisherStop, StopReason } from '../../integrations/publisher.js'
import { BROWSER_SCOPE } from '../../integrations/registry-model.js'
import type { ConformanceFailure } from '../../standards/conformance.js'
import type { EntryScope } from '../../integrations/registry-model.js'
import { MAX_ROWS, isRecordedVersion } from './entry-codec.js'
import type { UnreadItem } from './entry-codec.js'
import { isRecord } from './stored-file.js'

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

const STOP_REASONS: readonly StopReason[] = ['new-publisher', 'not-recorded', 'update-undone']

function stopOf (value: unknown): PublisherStop | undefined {
  if (!isRecord(value) || !(STOP_REASONS as readonly unknown[]).includes(value.reason) || !isMoment(value.at)) return undefined
  const seen = publisherOf(value.seen)
  return value.seen !== undefined && seen === undefined ? undefined : { reason: value.reason as StopReason, at: value.at, ...(seen === undefined ? {} : { seen }) }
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
  const recorded = publisherOf(publisher)
  if (scope === undefined || grants === undefined || uses === undefined || providerOverrides === undefined || (conformance !== undefined && held === undefined) || (item.listPins !== undefined && pins === undefined) || (publisher !== undefined && recorded === undefined)) return null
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
    ...(isRecordedVersion(item.version) ? { version: item.version } : {}),
    ...(held === undefined ? {} : { conformance: held }),
    ...(pins === undefined ? {} : { listPins: pins }),
    ...(recorded === undefined ? {} : { publisher: recorded }),
    ...(stop === undefined ? {} : { stopped: stop }),
    grantedAt
  }
  return hasOwnPrincipal(grant) ? grant : null
}

export interface ParsedGrants {
  readonly grants: IntegrationGrant[]
  /** The index in the list each of `grants` came from. */
  readonly indexes: number[]
  readonly dropped: number
  /** The objects of the list that are not read as records, for the store to keep as they are: ones that do not hold, and the older records past the cap. */
  readonly unread: UnreadItem[]
  /** How many of `unread` are records that hold and are older than the newest `MAX_ROWS`, which this build can read and does not. */
  readonly past: number
}

/**
 * The records a file lists, in file order. An item that does not hold, or repeats an earlier principal, is dropped and counted; the ones that are
 * objects and do not hold are also named in `unread`, for the store to keep as they are. Every item is read, wherever it stands. When more than
 * `MAX_ROWS` records hold, the last `MAX_ROWS` in the order the file lists them are the records and the older ones are named in `unread` too (marked
 * `past`). A record keeps its place when it is granted again, so the file lists records by when each principal was first granted, which is not the
 * order `installed.json` lists the rows in: over the cap the two files can keep different integrations as their newest.
 */
export function parseGrants (list: unknown): ParsedGrants {
  if (!Array.isArray(list)) return { grants: [], indexes: [], dropped: 0, unread: [], past: 0 }
  const grants: IntegrationGrant[] = []
  const indexes: number[] = []
  const unread: UnreadItem[] = []
  const seen = new Set<Principal>()
  let dropped = 0
  for (const [index, item] of (list as unknown[]).entries()) {
    const grant = grantOf(item)
    if (grant === null) {
      dropped += 1
      if (isRecord(item)) unread.push({ index, position: grants.length })
      continue
    }
    if (seen.has(grant.principal)) { dropped += 1; continue }
    seen.add(grant.principal)
    grants.push(grant)
    indexes.push(index)
  }
  const older = Math.max(0, grants.length - MAX_ROWS)
  if (older === 0) return { grants, indexes, dropped, unread, past: 0 }
  grants.splice(0, older)
  const demoted = indexes.splice(0, older).map((index): UnreadItem => ({ index, position: 0, past: true }))
  const kept = [...unread.map((item): UnreadItem => ({ ...item, position: Math.max(0, item.position - older) })), ...demoted].sort((a, b) => a.index - b.index)
  return { grants, indexes, dropped: dropped + older, unread: kept, past: older }
}
