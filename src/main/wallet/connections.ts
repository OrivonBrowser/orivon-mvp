// How each caller came to be connected to a wallet code, and the one thing the grant itself cannot say: that the person took a
// group of it back. A grant taken back leaves no trace in the ledger (`src/broker/grants/code-grant-ledger.ts`), so without a mark a
// site that rates Level 4 would connect again at its next `orivon.use` and the switch would do nothing. The mark names the groups
// taken back and lasts, for each, until the person switches it on or allows it on the site in an answer that remembers it, or
// Delete or Clear data forgets the caller. An answer for this time only, or one that leaves the group off, ends nothing.
//
// Only {principal, code, connectedAt, how, switchedOff} is kept here. Which group, list and account the caller was given is the
// triage's per-caller choice (`triage-store.ts`), and whether it is connected is the broker's grants: a second copy of either
// could only drift. Kept in `<userData>/wallet/connections.json`, written whole and atomically, and in memory alone when no folder
// is given (a private session) and for a page whose grants are not written to disk either (this computer, plain `http`).
import { readFileSync, renameSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { isGroupId, parseStandardCode } from '../../broker/policy/standard-code.js'
import { MAX_CHOICES, forgetSite, isChoicePrincipal } from '../../wallet/address-groups.js'
import type { TriageState } from '../../wallet/address-groups.js'
import { isLocalPrincipal } from './triage-store.js'
import type { TriageStore } from './triage-store.js'

export const CONNECTIONS_FILE = 'connections.json'
export const CONNECTIONS_ASIDE_PREFIX = `${CONNECTIONS_FILE}.unreadable-`
const FILE_VERSION = 1

/** How the connection was made: the person answered the question, or the site's Level 4 score made it without one. */
export type ConnectionHow = 'asked' | 'level-4'

export interface ConnectionRecord {
  readonly principal: string
  readonly code: string
  readonly connectedAt: number
  readonly how: ConnectionHow
  /** The groups of the code the person took back from the caller and has not put back since. */
  readonly switchedOff: readonly string[]
}

export interface ConnectionsOptions {
  /** `<userData>/wallet`. Left out, nothing is read or written. */
  readonly dir?: string
  readonly triage: Pick<TriageStore, 'state' | 'edit'>
  readonly now?: () => number
  readonly log?: (message: string) => void
  /** Told when the file could be neither read nor set aside, and again each time a Delete is refused for it. */
  readonly noteProblem?: (problem: ConnectionsProblem) => void
}

/** A problem the store notes for a report: fixed words that name no path, a code, and what else is known, which reaches the log only. */
export interface ConnectionsProblem {
  readonly summary: string
  readonly code: string
  readonly detail: string
}

/** The words of a report when the file is left as it is. */
export const CONNECTIONS_BLOCKED_WORDS = 'Orivon could not read the file that says which wallet connections you switched off, so it asks about every site again, keeps an answer for this time only, and leaves the file as it is.'

export interface Connections {
  get: (principal: string, code: string) => ConnectionRecord | undefined
  list: () => readonly ConnectionRecord[]
  /** The caller was connected to each of `codes`: by the person's answer, or by the rule. Earlier switch-offs stay. */
  connected: (principal: string, codes: readonly string[], how: ConnectionHow) => void
  /** The person took `group` of `code` back from the caller. */
  switchOff: (principal: string, code: string, group: string) => void
  /** The person put `group` of `code` back on for the caller. */
  switchOn: (principal: string, code: string, group: string) => void
  /** Whether `group` of `code` is taken back from the caller. */
  isSwitchedOff: (principal: string, code: string, group: string) => boolean
  /** Whether what the person switched off is not known, because the file that holds it could be neither read nor set aside. `isSwitchedOff` then says false for everything, which is not an answer. */
  marksUnknown: () => boolean
  /**
   * Delete for one site: its records, its marks and its per-site address choices, and those of the integrations it brought, except the principals in `keeping` (integrations
   * that stay in the browser). Throws when the choices could not be forgotten or the file was not read, and then forgets nothing.
   */
  forget: (origin: string, keeping?: readonly string[]) => void
  /** Delete for integrations that were removed from the browser: their records, marks and address choices. The site's own and every other integration's stay. Throws when the choices could not be forgotten or the file was not read, and then forgets nothing. */
  forgetPrincipals: (principals: readonly string[]) => void
  /** Clear data's "Site settings and permissions": the records, marks and address choices of every site. An integration's stay. Throws when the file was not read, and then forgets nothing. */
  forgetAllSites: () => void
  onChange: (listener: () => void) => () => void
}

const KEYS = ['principal', 'code', 'connectedAt', 'how', 'switchedOff']
const MAX_MARKED_GROUPS = 32

function readMarks (value: unknown): readonly string[] | undefined {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_MARKED_GROUPS) return undefined
  if (!value.every((group) => typeof group === 'string' && isGroupId(group)) || new Set(value).size !== value.length) return undefined
  return value as string[]
}

function readRecord (value: unknown): ConnectionRecord | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  if (Object.keys(raw).some((key) => !KEYS.includes(key))) return undefined
  const { principal, code, connectedAt, how, switchedOff } = raw
  if (!isChoicePrincipal(principal) || parsePrincipal(principal) === null) return undefined
  if (typeof code !== 'string' || parseStandardCode(code) === null) return undefined
  if (typeof connectedAt !== 'number' || !Number.isFinite(connectedAt) || (how !== 'asked' && how !== 'level-4')) return undefined
  const marks = readMarks(switchedOff)
  return marks === undefined ? undefined : { principal, code, connectedAt, how, switchedOff: marks }
}

/** The records a file holds, or undefined when it is not a file this code wrote. */
export function parseConnections (raw: unknown): readonly ConnectionRecord[] | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const top = raw as Record<string, unknown>
  if (top['version'] !== FILE_VERSION || Object.keys(top).length !== 2 || !Array.isArray(top['records']) || top['records'].length > MAX_CHOICES) return undefined
  const records = top['records'].map(readRecord)
  if (records.some((record) => record === undefined)) return undefined
  const seen = new Set<string>()
  for (const record of records as ConnectionRecord[]) {
    const key = `${record.principal}\n${record.code}`
    if (seen.has(key)) return undefined
    seen.add(key)
  }
  return records as ConnectionRecord[]
}

/** What a file held, and, when a file is there that could be neither read nor set aside, why nothing is written over it. */
interface Loaded {
  readonly records: ConnectionRecord[]
  readonly blocked?: string
}

function load (dir: string, now: () => number, log: (message: string) => void): Loaded {
  const path = join(dir, CONNECTIONS_FILE)
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { records: [] }
    const blocked = `the site connections could not be read: ${(error as Error).message}`
    log(`[wallet] ${blocked}`)
    return { records: [], blocked }
  }
  let parsed: readonly ConnectionRecord[] | undefined
  try {
    parsed = parseConnections(JSON.parse(text))
  } catch {
    parsed = undefined
  }
  if (parsed !== undefined) return { records: [...parsed] }
  const aside = `${CONNECTIONS_ASIDE_PREFIX}${String(now())}`
  try {
    renameSync(path, join(dir, aside))
    log(`[wallet] the site connections file was not one this version wrote, and was kept as ${aside}`)
    return { records: [] }
  } catch (error) {
    const blocked = `the site connections file could not be set aside: ${(error as Error).message}`
    log(`[wallet] ${blocked}`)
    return { records: [], blocked }
  }
}

const sameCaller = (record: ConnectionRecord, principal: string, code: string): boolean => record.principal === principal && record.code === code

/** The principals of an origin's own integrations, which Delete takes with the site. */
const integrationPrefix = (origin: string): string => `integration:${origin}#`

const belongsToOrigin = (principal: string, origin: string): boolean => principal === origin || principal.startsWith(integrationPrefix(origin))

const isSitePrincipal = (principal: string): boolean => parsePrincipal(principal)?.kind === 'site'

/** The state without the per-site choices `drop` names. Groups and counters stay: what was handed out stays used. */
function withoutChoices (state: TriageState, drop: (principal: string) => boolean): TriageState {
  return [...new Set(state.choices.map((choice) => choice.principal))].filter(drop).reduce(forgetSite, state)
}

export function createConnections (options: ConnectionsOptions): Connections {
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const now = options.now ?? Date.now
  const { dir, triage } = options
  const loaded: Loaded = dir === undefined ? { records: [] } : load(dir, now, log)
  let records: ConnectionRecord[] = loaded.records
  const listeners = new Set<() => void>()
  let told = false

  function note (): void {
    if (loaded.blocked === undefined) return
    options.noteProblem?.({ summary: CONNECTIONS_BLOCKED_WORDS, code: 'connections-blocked', detail: loaded.blocked })
  }
  note()

  /** A Delete or Clear data that cannot see the file cannot say what it forgot: it throws, before anything is forgotten, so it is reported and never counted as done. */
  function mustBeRead (): void {
    if (loaded.blocked === undefined) return
    note()
    throw new Error(`${loaded.blocked}, so nothing was forgotten`)
  }

  /** Never throws: what is held in memory stands for this run, and a disk that refuses must not undo the person's switch. */
  function save (): void {
    if (loaded.blocked !== undefined) {
      if (!told) log(`[wallet] ${loaded.blocked}, so nothing is written over it and a change holds for this run only`)
      told = true
    } else if (dir !== undefined) {
      try {
        mkdirSync(dir, { recursive: true, mode: 0o700 })
        const kept = records.filter((record) => !isLocalPrincipal(record.principal))
        writeFileAtomic(join(dir, CONNECTIONS_FILE), `${JSON.stringify({ version: FILE_VERSION, records: kept })}\n`, 0o600)
      } catch (error) {
        log(`[wallet] the site connections could not be saved: ${(error as Error).message}`)
      }
    }
    for (const listener of [...listeners]) listener()
  }

  function put (record: ConnectionRecord): void {
    records = [...records.filter((held) => !sameCaller(held, record.principal, record.code)), record]
  }

  function forgetChoices (drop: (principal: string) => boolean): void {
    const edit = triage.edit((state) => ({ ok: true, state: withoutChoices(state, drop) }))
    if (!edit.ok) throw new Error(`the address choices could not be forgotten: ${edit.reason}`)
  }

  function forgetWhere (goes: (principal: string) => boolean): void {
    mustBeRead()
    forgetChoices(goes)
    const before = records.length
    records = records.filter((record) => !goes(record.principal))
    if (records.length !== before) save()
  }

  return {
    get: (principal, code) => records.find((record) => sameCaller(record, principal, code)),
    list: () => records,
    connected (principal, codes, how) {
      if (!isChoicePrincipal(principal) || records.length + codes.length > MAX_CHOICES) return
      for (const code of codes) put({ principal, code, connectedAt: now(), how, switchedOff: records.find((record) => sameCaller(record, principal, code))?.switchedOff ?? [] })
      save()
    },
    isSwitchedOff: (principal, code, group) => records.find((record) => sameCaller(record, principal, code))?.switchedOff.includes(group) === true,
    marksUnknown: () => loaded.blocked !== undefined,
    switchOff (principal, code, group) {
      if (!isChoicePrincipal(principal) || parseStandardCode(code) === null || !isGroupId(group)) return
      const held = records.find((record) => sameCaller(record, principal, code))
      if (held === undefined && records.length >= MAX_CHOICES) return
      if (held?.switchedOff.includes(group) === true || (held?.switchedOff.length ?? 0) >= MAX_MARKED_GROUPS) return
      put({ principal, code, connectedAt: held?.connectedAt ?? now(), how: held?.how ?? 'asked', switchedOff: [...held?.switchedOff ?? [], group] })
      save()
    },
    switchOn (principal, code, group) {
      const held = records.find((record) => sameCaller(record, principal, code))
      if (held === undefined || !held.switchedOff.includes(group)) return
      put({ ...held, switchedOff: held.switchedOff.filter((marked) => marked !== group), how: 'asked' })
      save()
    },
    forget (origin, keeping = []) {
      forgetWhere((principal) => belongsToOrigin(principal, origin) && !keeping.includes(principal))
    },
    forgetPrincipals (principals) {
      forgetWhere((principal) => principals.includes(principal))
    },
    forgetAllSites () {
      mustBeRead()
      forgetChoices(isSitePrincipal)
      const before = records.length
      records = records.filter((record) => !isSitePrincipal(record.principal))
      if (records.length !== before) save()
    },
    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}
