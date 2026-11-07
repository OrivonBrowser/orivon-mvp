// What the registry says and does about the records this build cannot read in its two files, installed.json and grants.json: the sites they are kept for, what they hold of each,
// and the set-aside of a site's, which copies each file before it writes either and puts the rows back when the records cannot be written. Plain TypeScript over the stores.
import { isolationKeyFromUrl } from '../../broker/policy/origin.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { GrantStore } from './grant-store.js'
import type { Freed, IntegrationsService } from './integrations-service.js'
import { heldAmong } from './kept-grants.js'
import { mergeKeptSites, setAsideCopiesBeside } from './kept-rows.js'
import type { RegistryStore } from './registry-store.js'
import { INSTALLED_FILE } from './stored-file.js'
import type { Log } from './stored-file.js'

export interface KeptDeps {
  /** The integrations folder of the profile, where the copies of a set-aside are kept. */
  readonly folder: string
  readonly privateSession: boolean
  readonly grants: GrantStore
  readonly store: RegistryStore
  /** The rows as everything else reads them. */
  readonly entries: () => readonly IntegrationEntry[]
  /** The rows as the registry keeps them, which a set-aside writes back beside the rows it keeps. */
  readonly rows: () => readonly IntegrationEntry[]
  readonly announce: () => void
  readonly log: Log
}

export type KeptMethods = Pick<IntegrationsService, 'keptHoldOf' | 'keptSites' | 'keptHoldsAlone' | 'setAsideCopies' | 'setAsideKept'>

export function keptMethods (deps: KeptDeps): KeptMethods {
  const { grants, store, log } = deps
  // What would still hold a principal once the records kept for the site `besides` are gone: an installed row, or a row or record the set-aside does not take.
  const stillHeldBesides = (besides: string | null) => (principal: Principal): boolean =>
    deps.entries().some((entry) => !entry.builtIn && entry.principal === principal) || grants.heldBesides(besides, principal) || store.heldBesides(besides, principal)
  const naming = (origin: string | null) => [...grants.keptNamingFor(origin), ...store.keptNamingFor(origin)]
  return {
    keptHoldOf: (origin) => {
      const rows = store.keptNamingFor(origin).length
      return { records: grants.keptNamingFor(origin).length + rows, rows, stays: store.staysAfterSetAside(origin) || grants.staysAfterSetAside(origin), bundle: origin !== null && grants.keepsBundleOf(origin) }
    },
    keptSites: () => mergeKeptSites(grants.keptSites(), store.keptSites()),
    keptHoldsAlone: (id) => {
      const origin = id.slice(0, Math.max(0, id.indexOf('#')))
      const principal = `integration:${id}`
      return naming(origin).some((kept) => kept.unnamed || kept.principals.includes(principal)) && !stillHeldBesides(origin)(principal)
    },
    setAsideCopies: () => setAsideCopiesBeside(deps.folder),
    setAsideKept: (origin, around = {}) => {
      if (deps.privateSession) return { ok: false, reason: 'private-session' }
      const going = naming(origin)
      if (going.length === 0) return { ok: false, reason: 'unknown-entry' }
      // Refused before the file of records is copied or anything its records held is taken back: the rows cannot be written while a file of the registry cannot be used.
      if (store.keptNamingFor(origin).length > 0 && store.blockedFiles.length > 0) {
        log(`[integrations] the records kept for ${origin ?? 'no site'} were not set aside: ${store.blockedFiles.join(', ')} cannot be used, so the rows kept in ${INSTALLED_FILE} cannot be written`)
        return { ok: false, reason: 'list-unreadable' }
      }
      const stillHeld = stillHeldBesides(origin)
      // Read before the write: the grants, Account use and choice of a principal it frees go in the same turn.
      const freed: Freed = {
        principals: [...new Set(going.flatMap((each) => each.principals))].filter((principal) => !stillHeld(principal)),
        sites: [...new Set(going.filter((each) => each.unnamed).flatMap((each) => each.origins).filter((each) => isolationKeyFromUrl(each) === each))],
        everySite: origin === null,
        stillHeld
      }
      const at = Date.now()
      const taken = { rows: undefined as ReturnType<RegistryStore['setAsideKept']> | undefined }
      const takeRows = (beforeWrite?: () => void): void => { taken.rows = store.setAsideKept(origin, at, deps.rows(), beforeWrite) }
      let inRecords: ReturnType<GrantStore['setAsideKept']> | undefined
      try {
        // The rows go inside the write of the records, and what the records held is taken back once both files are copied: both copies are safe by then, and the rows are
        // put back if the records cannot be written.
        const freeing = (): void => { around.freeing?.(freed) }
        inRecords = grants.keptNamingFor(origin).length > 0
          ? grants.setAsideKept(origin, at, () => {
            if (store.keptNamingFor(origin).length > 0) takeRows(freeing)
            else freeing()
          })
          : undefined
        if (inRecords === undefined) takeRows(freeing)
      } catch (error) {
        const detail = String(error)
        const rows = taken.rows
        try {
          rows?.undo()
        } catch (undoError) {
          // The rows are written without the records' file and cannot be put back: they stay set aside, with their copy, and the records are as they were.
          log(`[integrations] the rows kept for ${origin ?? 'no site'} stay set aside, and a copy of ${INSTALLED_FILE} is kept as ${rows?.copy ?? ''}, but the records were not: ${detail}; ${String(undoError)}`)
          // What only the rows held is free now, and a second press takes the records, which do not name it: its Account use and choice go with the rows.
          const staying = grants.keptNamingFor(origin)
          const heldByStaying = (principal: Principal): boolean => heldAmong(staying, principal)
          try {
            around.freed?.({ ...freed, principals: freed.principals.filter((principal) => !heldByStaying(principal)), stillHeld: (principal) => freed.stillHeld(principal) || heldByStaying(principal) })
          } catch (freedError) {
            log(`[integrations] the rows kept for ${origin ?? 'no site'} are set aside, but what only they held was not all forgotten: ${String(freedError)}`)
          }
          deps.announce()
          return { ok: false, reason: 'half-set-aside', copy: rows?.copy ?? '', detail: `${detail}; ${String(undoError)}` }
        }
        log(`[integrations] the records kept for ${origin ?? 'no site'} were not set aside: ${detail}`)
        return { ok: false, reason: 'not-saved', detail }
      }
      // Written both: nothing after this puts the rows back. A log that throws changes nothing about what was set aside.
      const say = (message: string): void => { try { log(message) } catch { /* Nothing to do about a log that fails. */ } }
      if (inRecords !== undefined) say(`[integrations] set aside ${String(inRecords.records)} records of grants.json that this build cannot read, kept for ${origin ?? 'no site'}; the file was copied to ${inRecords.copy} first`)
      if (taken.rows !== undefined) say(`[integrations] set aside ${String(taken.rows.rows)} rows of installed.json that this build cannot read, kept for ${origin ?? 'no site'}; the file was copied to ${taken.rows.copy} first`)
      let leftover: string | undefined
      try {
        around.freed?.(freed)
      } catch (error) {
        leftover = String(error)
        say(`[integrations] the records kept for ${origin ?? 'no site'} are set aside, but what they held was not all forgotten: ${leftover}`)
      }
      deps.announce()
      const copies = [inRecords?.copy, taken.rows?.copy].filter((copy): copy is string => copy !== undefined)
      return { ok: true, records: (inRecords?.records ?? 0) + (taken.rows?.rows ?? 0), copy: copies[0] ?? '', copies, freed, ...(leftover === undefined ? {} : { leftover }) }
    }
  }
}
