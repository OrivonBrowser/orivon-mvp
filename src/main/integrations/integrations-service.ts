// The registry of this process: the rows (built-ins and installed integrations), the record of what the person accepted
// for each installed one, and the one place a change is checked, kept and announced. Published as `ctx.integrations`.
// Plain TypeScript over the stores. A private session starts from the copies it was given, holds every change in memory,
// and refuses the changes that would make it a different registry: installs, removals and the private-windows switch.
import type { IntegrationType } from '../../contracts/index.js'
import type { Principal } from '../../broker/policy/principal.js'
import { add, removeIntegration, setPrivateWindows } from '../../integrations/registry-edit.js'
import type { NewBuiltIn, NewInstalled, RegistryEdit, RegistryRefusal, RegistryReplacement } from '../../integrations/registry-edit.js'
import { findEntry, providersFor } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { EMPTY_REVOCATIONS, indexRevocations } from '../../integrations/revocations.js'
import type { RevocationList, RevocationSubject } from '../../integrations/revocations.js'
import { leavesRevokedRowRunning, revocationReasonOf, turnOffRevoked } from '../../integrations/revoked-rows.js'
import type { BuiltInChoice } from './entry-codec.js'
import { GrantStore } from './grant-store.js'
import type { KeptSite } from './grant-store.js'
import { choiceKey, choicesToKeep, privateView, repaired, withBuiltIns } from './registry-assembly.js'
import { RegistryStore, isKept } from './registry-store.js'
import type { Log } from './stored-file.js'

/** Why a change was not made. `private-session` is a change a private window does not make, `not-saved` one the disk refused, `full` one that would write more rows than the file holds. */
export type ChangeRefusal = RegistryRefusal | 'private-session' | 'not-saved' | 'full'

export type ChangeResult =
  | { readonly ok: true, readonly entries: readonly IntegrationEntry[], readonly replaced?: IntegrationEntry | undefined }
  | { readonly ok: false, readonly reason: ChangeRefusal }

/** What records this build cannot read hold of a site: the records of grants.json (which can be set aside), whether a row of installed.json is kept for it (which cannot), and whether a record says it runs from a bundle of the site's files. */
export interface KeptHold {
  readonly records: number
  readonly rows: boolean
  readonly bundle: boolean
}

export type SetAsideResult =
  | { readonly ok: true, readonly records: number, readonly copy: string }
  | { readonly ok: false, readonly reason: 'private-session' | 'not-saved' | 'unknown-entry' }

export type RegistryChange = (entries: readonly IntegrationEntry[]) => RegistryEdit | RegistryReplacement

export interface IntegrationsService {
  /** Fixed for the life of the process. */
  readonly privateSession: boolean
  /**
   * Whether every installed row of the site `origin` and every grant record was read at the start: the whole files were, or the only items they left out were kept
   * as the files have them and name other sites. Nothing may be concluded from a row or a record that is missing when it is false. Fixed for the life of the process.
   */
  loadedWholeFor: (origin: string) => boolean
  /** How many more rows (and records of grants.json) the registry may hold: each file holds at most 1024, the items this build cannot read counting as the others do. */
  roomForRows: () => number
  /** Whether a row of installed.json or a record of grants.json that this build could not read is kept for the site `origin`: the site holds something here whatever `entries` and `grants` say. */
  holdsUnreadable: (origin: string) => boolean
  /** Whether a row or a grant record this build could not read is kept under `id`: an integration with that id is in the browser already, and a change that writes another is refused. */
  holdsUnreadableId: (id: string) => boolean
  /** The principals the rows and grant records kept for the site `origin` name, and whether one of them names none although it should: then which principals of the site are not installed cannot be told. */
  unreadPrincipalsOf: (origin: string) => { readonly principals: readonly string[], readonly unnamed: boolean }
  /** What records this build cannot read hold of the site `origin`. */
  keptHoldOf: (origin: string) => KeptHold
  /** The sites records of grants.json this build cannot read are kept for. */
  keptSites: () => readonly KeptSite[]
  /**
   * Sets aside the records of grants.json kept for the site `origin`, on the person's say: the file is copied first and written without them, the listeners hear of it,
   * and the site holds nothing here any more. Refused in a private session, which writes nothing.
   */
  setAsideKept: (origin: string) => SetAsideResult
  /** What the person accepted for each installed integration. In a private session it changes in memory only. */
  readonly grants: GrantStore
  /** The rows as everything else reads them: a row of an integration that waits for the person to accept its publisher is off whatever state the person left it in, and is back in that state once they accept. */
  entries: () => readonly IntegrationEntry[]
  /** The rows a call of this type and key walks, in the person's order. */
  providersFor: (type: IntegrationType, key: string) => IntegrationEntry[]
  /** Called after every change to the rows. Returns the removal. */
  onChange: (listener: () => void) => () => void
  /** Describes the built-ins this build ships. Safe to call again: a row that is there keeps the person's choices. */
  seedBuiltIns: (builtIns: readonly NewBuiltIn[]) => void
  /** Any change that moves, switches or defaults rows. It never removes a built-in, and in a private session it adds and removes no row. */
  change: (edit: RegistryChange) => ChangeResult
  /** Refused in a private session. */
  install: (input: NewInstalled) => ChangeResult
  /** Removes every row of an installed integration and its record. Refused for a built-in, and in a private session. */
  uninstall: (id: string) => ChangeResult
  /** The person's answer to 'Allow in private windows'. Refused in a private session. */
  setPrivateWindows: (id: string, allowed: boolean) => ChangeResult
  /** The revocation list in force now. */
  revocations: () => RevocationList
  /** Why Orivon turned this row off, or undefined when the list does not name its integration. A built-in is never named. */
  revocationOf: (entry: IntegrationEntry) => string | undefined
  /** Why Orivon has turned off what `subject` names, or undefined. */
  revocationFor: (subject: RevocationSubject) => string | undefined
  /**
   * Takes `list` when it was issued after the one in force: every row it names is turned off, kept, and announced, and a row
   * it names stays off whatever asks to turn it on. Returns whether the list was taken. In a private session the rows change in memory only.
   */
  setRevocations: (list: RevocationList) => boolean
}

export interface IntegrationsOptions {
  /** The profile folder (a private session's own). */
  readonly userData: string
  readonly privateSession: boolean
  /** The list in force when the service starts: the newest of the build's and the profile's. Without one, none is. */
  readonly revocations?: RevocationList
  readonly log?: Log
}

const refused = (reason: ChangeRefusal): ChangeResult => ({ ok: false, reason })

/** `rows` with each row of a stopped integration switched off; the same array when none is stopped. */
function withStops (rows: readonly IntegrationEntry[], stops: ReadonlySet<Principal>): readonly IntegrationEntry[] {
  if (stops.size === 0 || !rows.some((entry) => entry.principal !== undefined && stops.has(entry.principal) && entry.state !== 'off')) return rows
  return rows.map((entry) => entry.principal !== undefined && stops.has(entry.principal) && entry.state !== 'off' ? { ...entry, state: 'off' as const } : entry)
}

/** Whether a change left the same rows, each with the same answer to the private-windows switch. */
function sameRows (before: readonly IntegrationEntry[], after: readonly IntegrationEntry[]): boolean {
  return before.length === after.length && before.every((entry) => findEntry(after, entry)?.privateWindows === entry.privateWindows)
}

export function createIntegrationsService (options: IntegrationsOptions): IntegrationsService {
  const log: Log = options.log ?? ((message: string) => { console.warn(message) })
  const privateSession = options.privateSession
  const store = new RegistryStore(options.userData, { writable: !privateSession, log })
  const grants = new GrantStore(options.userData, { writable: !privateSession, log })
  const stored = store.load()
  const holdsId = (id: string): boolean => store.unreadIds.has(id) || grants.holdsUnreadableId(id)
  const asMap = (choices: readonly BuiltInChoice[]): ReadonlyMap<string, BuiltInChoice> => new Map(choices.map((choice) => [choiceKey(choice), choice]))
  let remembered = asMap(stored.choices)
  let revoked = indexRevocations(options.revocations ?? EMPTY_REVOCATIONS)
  let rows: readonly IntegrationEntry[] = repaired(stored.installed, { closeLists: false })
  if (privateSession) rows = privateView(rows, stored.handBack)
  rows = turnOffRevoked(rows, revoked)
  const listeners = new Set<() => void>()
  let seen: { readonly rows: readonly IntegrationEntry[], readonly stops: ReadonlySet<Principal>, readonly view: readonly IntegrationEntry[] } | undefined
  const visible = (): readonly IntegrationEntry[] => {
    const stops = grants.stopped()
    if (seen?.rows !== rows || seen.stops !== stops) seen = { rows, stops, view: withStops(rows, stops) }
    return seen.view
  }

  const announce = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch (error) {
        log(`[integrations] a listener failed: ${String(error)}`)
      }
    }
  }

  /** Checks `edit` against what the registry may never do, keeps it, and tells the listeners. */
  const apply = (edit: RegistryEdit | RegistryReplacement): ChangeResult => {
    if (!edit.ok) return refused(edit.reason)
    const next = edit.entries
    if (rows.some((entry) => entry.builtIn && findEntry(next, entry) === undefined)) return refused('built-in')
    if (leavesRevokedRowRunning(next, revoked)) return refused('not-switchable')
    if (privateSession && !sameRows(rows, next)) return refused('private-session')
    if (next.some((entry) => !entry.builtIn && !rows.some((row) => row.id === entry.id) && holdsId(entry.id))) return refused('duplicate')
    if (!privateSession && next.filter(isKept).length > rows.filter(isKept).length && !store.fits(next)) return refused('full')
    if (!privateSession) {
      const choices = choicesToKeep(next, remembered)
      try {
        store.save(choices, next)
      } catch (error) {
        log(`[integrations] a change was not kept: ${String(error)}`)
        return refused('not-saved')
      }
      remembered = asMap(choices)
    }
    rows = next
    announce()
    return 'replaced' in edit ? { ok: true, entries: next, replaced: edit.replaced } : { ok: true, entries: next }
  }

  // A record that gains or loses its stop changes what the rows read as, so whoever listens to the rows hears of it.
  let stoppedNow = [...grants.stopped()].sort().join('\n')
  grants.onChange(() => {
    const now = [...grants.stopped()].sort().join('\n')
    if (now === stoppedNow) return
    stoppedNow = now
    announce()
  })

  return {
    privateSession,
    loadedWholeFor: (origin) => store.readWholeFor(origin) && grants.readWholeFor(origin),
    roomForRows: () => Math.min(store.roomForRows(), grants.roomForRecords()),
    holdsUnreadable: (origin) => store.unreadOrigins.has(origin) || grants.holdsUnreadable(origin),
    holdsUnreadableId: holdsId,
    unreadPrincipalsOf: (origin) => {
      const rows = store.unreadPrincipalsOf(origin)
      const records = grants.unreadPrincipalsOf(origin)
      return { principals: [...rows.principals, ...records.principals], unnamed: rows.unnamed || records.unnamed }
    },
    keptHoldOf: (origin) => ({ records: grants.unreadCountOf(origin), rows: store.unreadOrigins.has(origin), bundle: grants.keepsBundleOf(origin) }),
    keptSites: () => grants.keptSites(),
    setAsideKept: (origin) => {
      if (privateSession) return { ok: false, reason: 'private-session' }
      try {
        const done = grants.setAsideKept(origin, Date.now())
        log(`[integrations] set aside ${String(done.records)} records of grants.json that this build cannot read, kept for ${origin}; the file was copied to ${done.copy} first`)
        announce()
        return { ok: true, ...done }
      } catch (error) {
        log(`[integrations] the records kept for ${origin} were not set aside: ${String(error)}`)
        return { ok: false, reason: grants.unreadCountOf(origin) === 0 ? 'unknown-entry' : 'not-saved' }
      }
    },
    grants,
    entries: visible,
    providersFor: (type, key) => providersFor(visible(), type, key),
    onChange: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    seedBuiltIns: (builtIns) => {
      const seeded = withBuiltIns(rows, builtIns, remembered, log)
      const next = privateSession ? privateView(seeded, stored.handBack) : seeded
      if (JSON.stringify(next) === JSON.stringify(rows)) return
      rows = next
      announce()
    },
    change: (edit) => apply(edit(rows)),
    install: (input) => privateSession ? refused('private-session') : apply(add(rows, input)),
    uninstall: (id) => {
      if (privateSession) return refused('private-session')
      const principals = new Set(rows.filter((entry) => entry.id === id).map((entry) => entry.principal))
      const result = apply(removeIntegration(rows, id))
      if (!result.ok) return result
      for (const principal of principals) {
        if (principal === undefined) continue
        try {
          grants.delete(principal)
        } catch (error) {
          log(`[integrations] the record of ${principal} could not be removed: ${String(error)}`)
        }
      }
      return result
    },
    setPrivateWindows: (id, allowed) => privateSession ? refused('private-session') : apply(setPrivateWindows(rows, id, allowed)),
    revocations: () => revoked.list,
    revocationOf: (entry) => revocationReasonOf(revoked, entry),
    revocationFor: (subject) => revoked.reasonFor(subject),
    setRevocations: (list) => {
      if (list.issued <= revoked.list.issued) return false
      revoked = indexRevocations(list)
      const next = turnOffRevoked(rows, revoked)
      if (next !== rows) {
        // A row stays off in memory even when the disk refuses: the next start turns it off again from the list.
        if (!privateSession) {
          try {
            store.save(choicesToKeep(next, remembered), next)
          } catch (error) {
            log(`[integrations] a row turned off by Orivon was not kept: ${String(error)}`)
          }
        }
        rows = next
      }
      announce()
      return true
    }
  }
}
