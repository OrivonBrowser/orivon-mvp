// The registry of this process: the rows (built-ins and installed integrations), the record of what the person accepted
// for each installed one, and the one place a change is checked, kept and announced. Published as `ctx.integrations`.
// Plain TypeScript over the stores. A private session starts from the copies it was given, holds every change in memory,
// and refuses the changes that would make it a different registry: installs, removals and the private-windows switch.
import type { IntegrationType } from '../../contracts/index.js'
import { add, removeIntegration, setPrivateWindows } from '../../integrations/registry-edit.js'
import type { NewBuiltIn, NewInstalled, RegistryEdit, RegistryRefusal, RegistryReplacement } from '../../integrations/registry-edit.js'
import { findEntry, providersFor } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { BuiltInChoice } from './entry-codec.js'
import { GrantStore } from './grant-store.js'
import { choiceKey, choicesToKeep, privateView, repaired, withBuiltIns } from './registry-assembly.js'
import { RegistryStore } from './registry-store.js'
import type { Log } from './stored-file.js'

/** Why a change was not made. `private-session` is a change a private window does not make, `not-saved` one the disk refused. */
export type ChangeRefusal = RegistryRefusal | 'private-session' | 'not-saved'

export type ChangeResult =
  | { readonly ok: true, readonly entries: readonly IntegrationEntry[], readonly replaced?: IntegrationEntry | undefined }
  | { readonly ok: false, readonly reason: ChangeRefusal }

export type RegistryChange = (entries: readonly IntegrationEntry[]) => RegistryEdit | RegistryReplacement

export interface IntegrationsService {
  /** Fixed for the life of the process. */
  readonly privateSession: boolean
  /** What the person accepted for each installed integration. In a private session it changes in memory only. */
  readonly grants: GrantStore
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
}

export interface IntegrationsOptions {
  /** The profile folder (a private session's own). */
  readonly userData: string
  readonly privateSession: boolean
  readonly log?: Log
}

const refused = (reason: ChangeRefusal): ChangeResult => ({ ok: false, reason })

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
  const asMap = (choices: readonly BuiltInChoice[]): ReadonlyMap<string, BuiltInChoice> => new Map(choices.map((choice) => [choiceKey(choice), choice]))
  let remembered = asMap(stored.choices)
  let rows: readonly IntegrationEntry[] = repaired(stored.installed)
  if (privateSession) rows = privateView(rows, stored.handBack)
  const listeners = new Set<() => void>()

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
    if (privateSession && !sameRows(rows, next)) return refused('private-session')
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

  return {
    privateSession,
    grants,
    entries: () => rows,
    providersFor: (type, key) => providersFor(rows, type, key),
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
    setPrivateWindows: (id, allowed) => privateSession ? refused('private-session') : apply(setPrivateWindows(rows, id, allowed))
  }
}
