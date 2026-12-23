// What the page of one integration may ask: its detail, the row that answers a code for this integration alone, one of its
// optional grants switched, the program it may no longer run allowed again, one group of a code it uses switched, and a restart of a built-in node. The record of what the person accepted is the shell's own, so
// a change here is the person's, made on a page main served; nothing the integration or a site says reaches it.
import { formatStandardCode, parseStandardCode } from '../../broker/policy/standard-code.js'
import { entryUses } from '../../integrations/dependency-graph.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import { budgetChangeOf } from '../standards/budget-rows.js'
import type { BudgetChange } from '../standards/budget-rows.js'
import { PROGRAM_GRANT_ID, allowProgramQuestion, allowedProgram } from './allow-program.js'
import { entryDetail } from './entry-detail.js'
import type { DetailFacts, EntryDetail, LevelFact } from './entry-detail.js'
import type { ChangeRefusal, IntegrationsService } from './integrations-service.js'
import { optionsOfUse } from './uses-facts.js'
import { groupRowsOf, withUseGroups } from './use-groups.js'

export type EntryReply =
  | { readonly ok: true }
  | { readonly ok: false, readonly reason: ChangeRefusal | 'invalid-request' | 'unavailable' | 'failed' | 'standard-off' }
  | { readonly ok: false, readonly reason: 'declined', readonly detail: string }

/** Asks the person `spec` on the tab the page is in. */
export type AskPerson = (spec: QuestionSpec) => Promise<QuestionResult>

export type DetailReply = EntryReply | { readonly ok: true, readonly entry: EntryDetail }

const OK: EntryReply = { ok: true }
const INVALID: EntryReply = { ok: false, reason: 'invalid-request' }
const refused = (reason: ChangeRefusal): EntryReply => ({ ok: false, reason })

/** The code a use is answered under: the module's, without a profile. */
function moduleOf (code: string): string | undefined {
  const parsed = parseStandardCode(code)
  if (parsed === null) return undefined
  return formatStandardCode({ name: parsed.name, major: parsed.major, minor: parsed.minor, ...(parsed.definer === undefined ? {} : { definer: parsed.definer }) })
}

export interface EntryCommands {
  entry: (id: string) => Promise<DetailReply>
  /** `chosen` is the id of the row to answer `code` for the integration `id` alone; null puts the browser's choice back. */
  override: (id: string, code: string, chosen: string | null) => EntryReply
  /** Switches an optional grant of the record. The one grant of the ledger it takes is the permission to run a program, which it only gives back, and only on the person's answer to a question. */
  setGrant: (id: string, grant: string, on: boolean, ask?: AskPerson) => EntryReply | Promise<EntryReply>
  /** Turns one group of a code the installed integration `id` uses on or off, in the record of what the person accepted and in what the broker holds, as one change; on is refused while the standard of the code is off. */
  setUseGroup: (id: string, code: string, group: string, on: boolean) => EntryReply
  /** Changes the daily budget of a metered group the installed integration `id` holds; `request` is checked here, and the integration is the page's, never named by the request. */
  setBudget: (id: string, request: { readonly code?: unknown, readonly group?: unknown, readonly dailyBudget?: unknown }) => EntryReply
  restart: (id: string) => EntryReply
  /** Deletes the data of a built-in that keeps data of its own; the reply comes once it is gone. */
  clearData: (id: string) => Promise<EntryReply>
}

export function entryCommands (service: IntegrationsService, facts: DetailFacts | undefined, log: (message: string) => void = console.warn): EntryCommands {
  /** The row of an installed integration and the record of what the person accepted for it. */
  const recordOf = (id: string): { row: IntegrationEntry, grant: IntegrationGrant } | undefined => {
    const row = service.entries().find((each) => each.id === id)
    const grant = row?.principal === undefined ? undefined : service.grants.get(row.principal)
    return row === undefined || grant === undefined ? undefined : { row, grant }
  }

  /** Refused because the record of what was accepted cannot be used: noted, so a report carries it. */
  const listUnreadable = (): EntryReply => {
    service.noteBlocked()
    return refused('list-unreadable')
  }

  const keep = (grant: IntegrationGrant): EntryReply => {
    try {
      service.grants.put(grant)
      return OK
    } catch (error) {
      log(`[integrations] a change to the record of ${grant.principal} was not kept: ${String(error)}`)
      return refused('not-saved')
    }
  }

  /** The record as it was, after a change to it could not be followed by the broker's. */
  const putBack = (grant: IntegrationGrant): void => {
    try {
      service.grants.put(grant)
    } catch (error) {
      log(`[integrations] the record of ${grant.principal} was not put back: ${String(error)}`)
    }
  }

  /** Gives back the permission to run the programs of `row`, once the person allowed what the question listed. An update that moved the declaration while the question was open gets nothing: it was not what was read. */
  const allowProgram = async (row: IntegrationEntry, ask: AskPerson | undefined): Promise<EntryReply> => {
    if (service.privateSession) return refused('private-session')
    const { principal } = row
    const question = allowProgramQuestion(row)
    if (principal === undefined || question === undefined || facts?.revocationOf?.(row) !== undefined) return INVALID
    if (ask === undefined || facts?.allowPrograms === undefined) return { ok: false, reason: 'unavailable' }
    if (facts.heldKind?.(principal, 'native.run') === true) return OK
    if (!allowedProgram(await ask(question))) return { ok: false, reason: 'declined', detail: `${row.name} still may not run its program: you did not allow it.` }
    const now = service.entries().find((each) => each.id === row.id)
    if (now === undefined || now.declarationHash !== row.declarationHash || facts.revocationOf?.(now) !== undefined) return refused('wrong-state')
    try {
      await facts.allowPrograms(principal, (row.declaration?.capabilities?.native?.programs ?? []).map((program) => program.name))
      return OK
    } catch (error) {
      log(`[integrations] ${principal} was not allowed to run its program: ${String(error)}`)
      return { ok: false, reason: 'failed' }
    }
  }

  return {
    async entry (id) {
      if (facts === undefined) return { ok: false, reason: 'unavailable' }
      const first = service.entries().find((row) => row.id === id)
      if (first === undefined) return refused('unknown-entry')
      const [connection, score] = await Promise.all([
        facts.connectionOf(first).catch((): 'not rated' => 'not rated'),
        first.origin === undefined || facts.scoreOf === undefined ? Promise.resolve(undefined) : facts.scoreOf(first.origin).catch((): LevelFact | undefined => undefined)
      ])
      const all = service.entries()
      const detail = entryDetail({ all, id, grant: first.principal === undefined ? undefined : service.grants.get(first.principal), facts, resolved: { connection, score } })
      return detail === undefined ? refused('unknown-entry') : { ok: true, entry: detail }
    },

    override (id, code, chosen) {
      if (service.grants.blocked) return listUnreadable()
      const held = recordOf(id)
      if (held === undefined) return refused('unknown-entry')
      if (!entryUses(held.row).some((use) => use.code === code)) return INVALID
      const all = service.entries()
      const options = optionsOfUse(all, id, code, held.grant, facts)
      if (chosen !== null && !options.some((option) => option.id === chosen)) return INVALID
      const module = moduleOf(code)
      const rest = Object.entries(held.grant.providerOverrides).filter(([each]) => each !== code && moduleOf(each) !== module)
      const providerOverrides = Object.fromEntries(chosen === null ? rest : [...rest, [code, chosen]])
      return keep({ ...held.grant, providerOverrides })
    },

    setGrant (id, grant, on, ask) {
      // The record of what was accepted is the file that cannot be used: a row with no record in memory is not an integration that is gone.
      if (service.grants.blocked) return listUnreadable()
      const held = recordOf(id)
      if (held === undefined) return refused('unknown-entry')
      if (grant === PROGRAM_GRANT_ID) return on ? allowProgram(held.row, ask) : INVALID
      const item = held.grant.grants.find((each) => each.id === grant)
      // A grant the person cannot do without is a label, not a switch.
      if (item === undefined || !item.optional) return INVALID
      if (item.on === on) return OK
      return keep({ ...held.grant, grants: held.grant.grants.map((each) => each === item ? { ...item, on } : each) })
    },

    setUseGroup (id, code, group, on) {
      // The record is the profile's and the broker is shared: a private window writes neither.
      if (service.privateSession) return refused('private-session')
      if (service.grants.blocked) return listUnreadable()
      const held = recordOf(id)
      if (held === undefined) return refused('unknown-entry')
      const settings = facts?.useGroups
      if (settings === undefined) return { ok: false, reason: 'unavailable' }
      const { declaration } = held.row
      if (declaration === undefined) return INVALID
      // Orivon turned it off for what it did: it gets nothing more. Taking a group away is always the person's.
      if (on && facts?.revocationOf?.(held.row) !== undefined) return INVALID
      const planned = settings.plan(declaration)
      const row = groupRowsOf(declaration, planned, held.grant.uses, held.row.builtIn, settings.view).get(code)?.find((each) => each.id === group)
      const use = planned.find((each) => each.code === code)
      // A group the integration cannot do without is a label; one the install would not offer now is not a switch to turn on.
      if (row === undefined || use === undefined || row.required || (on && !row.switchable)) return INVALID
      // A group the record already reads off is taken away in the broker all the same, since revoking is idempotent: the person can take back what the entry cannot show them.
      const unchanged = row.on === on
      if (unchanged && on) return OK
      // A grant given for a standard the person switched off would serve nothing: it is given once the standard is on. Taking one away is never refused.
      if (on && facts?.standardOff?.(code) === true) return { ok: false, reason: 'standard-off' }
      const groups = held.grant.uses.find((each) => each.code === code)?.groups ?? []
      const saved = unchanged ? OK : keep({ ...held.grant, uses: withUseGroups(held.grant.uses, use, on ? [...groups, group] : groups.filter((each) => each !== group)) })
      if (!saved.ok) return saved
      const change = { principal: held.grant.principal, origin: held.grant.origin, code, group, on, uses: planned }
      try {
        settings.apply(change)
        return OK
      } catch (error) {
        log(`[integrations] the group ${group} of ${code} was not turned ${on ? 'on' : 'off'} for ${held.grant.principal}: ${String(error)}`)
        // The record was not changed: what the broker holds is not put back by turning the group on.
        if (unchanged) return { ok: false, reason: 'failed' }
        putBack(held.grant)
        // A group that was turned on is taken away again. One that was turned off is not given back: the broker dropped it from its memory before its write failed, and the person asked for it to be off.
        if (on) {
          try {
            settings.apply({ ...change, on: false })
          } catch (again) {
            log(`[integrations] what the browser holds for ${held.grant.principal} was not put back: ${String(again)}`)
          }
        }
        return { ok: false, reason: 'failed' }
      }
    },

    setBudget (id, request) {
      const row = service.entries().find((each) => each.id === id)
      const change: BudgetChange | null = budgetChangeOf(request)
      if (row === undefined) return refused('unknown-entry')
      if (facts?.budgets === undefined) return { ok: false, reason: 'unavailable' }
      if (row.principal === undefined || change === null) return INVALID
      try {
        return facts.budgets.set(row.principal, change) ? OK : INVALID
      } catch (error) {
        log(`[integrations] the daily budget of ${row.principal} was not changed: ${String(error)}`)
        return { ok: false, reason: 'failed' }
      }
    },

    restart (id) {
      const restart = facts?.restarts.get(id)
      if (restart === undefined) return { ok: false, reason: 'unavailable' }
      // The node reports how it is doing as it starts, which the page reads from its health; the press does not wait for it.
      restart().catch((error: unknown) => { log(`[integrations] restarting ${id} failed: ${String(error)}`) })
      return OK
    },

    async clearData (id) {
      const clear = facts?.clears?.get(id)
      if (clear === undefined) return { ok: false, reason: 'unavailable' }
      try {
        await clear()
        return OK
      } catch (error) {
        log(`[integrations] deleting the data of ${id} failed: ${String(error)}`)
        return { ok: false, reason: 'failed' }
      }
    }
  }
}
