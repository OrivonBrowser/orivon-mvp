// What a start does about a rule this version holds that the version an integration was installed under did not. Each installed integration is held to the
// reach checks an install makes, over the declaration its row pins and the standards the browser holds now: a use a rule refuses is taken away (its groups are
// revoked in the broker and in the record of what was accepted), and the integration is turned off when it cannot do without the use. The row, its record and
// its data stay, so a version that allows the use again, or the person's own removal, decides what becomes of them. Run after the standards are put back and before
// any principal is registered. The broker keeps an integration's code grants in its own ledger, read from its own file the first time the principal is touched, and
// registering a principal restores only its capability kinds, so a grant revoked here stays gone for the run whether or not the record could be written.
// A declaration that provides a code the browser holds no definition of this run is judged by nothing here, is not registered and is not started: it cannot serve that code,
// no host of it starts and no call reaches it, and its grants, record and rows stay as they are until a start that holds the definition.
import type { DailyBudget } from '../../broker/grants/code-grant-storage.js'
import type { BrokerUseMethods } from '../../broker/use-contracts.js'
import type { Integration, StandardCode } from '../../contracts/index.js'
import type { Principal } from '../../broker/policy/principal.js'
import { providesOf } from '../../integrations/dependency-graph.js'
import type { GrantedUse, IntegrationGrant } from '../../integrations/grant-record.js'
import { turnOffWhere } from '../../integrations/revoked-rows.js'
import { failureDetail, noteProblem } from '../diagnostics/problem-hook.js'
import { codeHostsIn, hostLabel } from '../integration-host/host-label.js'
import { ruleOfThisVersion, typeWords } from './install-refusals.js'
import type { IntegrationsService } from './integrations-service.js'
import { hiddenIn } from './on-the-fly-sinks.js'
import { plannedUses } from './planned-uses.js'
import type { PlannedUse, StandardsRead } from './planned-uses.js'
import { takenNow } from './rules-at-write.js'
import { withUseGroups } from './use-groups.js'

/** What a start reads and may change. */
export interface RulesAtStart {
  readonly integrations: Pick<IntegrationsService, 'entries' | 'grants' | 'change' | 'privateSession'> & Partial<Pick<IntegrationsService, 'own'>>
  readonly standards: StandardsRead
  readonly use: Pick<BrokerUseMethods, 'revokePrincipal' | 'restorePrincipal' | 'grantedPrincipal'>
  /** Nothing starts the host of this principal, or the server of its tunnel, for the rest of the run: given for each principal left unregistered, with the words its row and its report say. */
  readonly refuseStarts: (principal: string, why: string) => void
  /**
   * Ends the host of this principal, which runs: given for a pass during the run, when a group of a use the rules took away was not saved as taken and the row could not be turned off,
   * and when judging it threw, so nothing keeps running on a grant that is in doubt; `refuseStarts` has held it first, so it does not start again. A start has no host to end.
   */
  readonly endHost?: (principal: string) => void
  /**
   * Given when a standard was installed or removed during the run: the principals the start left unstarted, which stay as they were until a start that holds the definition.
   * Every other installed integration is judged again, one that provides a code with no definition now as one that answers others, and none is newly refused a start for that.
   */
  readonly leftAlone?: ReadonlySet<string>
  /**
   * A pass that only takes from the broker's ledger the groups a rule refuses, and changes no record, row or hold and reports nothing: given when a standard was installed or removed,
   * so a call that comes before the pass that follows is not allowed a grant the rules refuse. A principal that provides a code with no definition is judged without that code, which nobody can call.
   */
  readonly ledgerOnly?: true
  /** What the ledger-only pass took, by principal, code and group, with the daily budget each row held: the pass that follows reports it, takes each group it refuses again, and puts back each group it no longer refuses, with that budget. */
  readonly atOnce?: Map<string, TakenAtOnce>
  readonly log?: (message: string) => void
}

/** A group the ledger-only pass took, whether the broker's save of it threw, and the daily budget the row held, which taking it took too. */
export interface TakenAtOnce {
  readonly principal: string
  readonly code: StandardCode
  readonly group: string
  readonly how: 'revoked' | 'unrevoked'
  readonly budget: TakenBudget
}

/**
 * What the pass at once read of a row's daily budget before it took the row: `chosen` is the figure the person set, a number or no limit, and absent where the row held none, which
 * reads as the default of an integration, no limit. An integration's row never holds its default, so every figure it holds is the person's. A row that could not be read has no
 * budget that can be put back, and is not given back.
 */
export type TakenBudget = { readonly known: true, readonly chosen: DailyBudget | undefined } | { readonly known: false }

/** One use a rule of this version refused to an installed integration, and what was done about it. */
export interface RuleRefusal {
  readonly principal: string
  readonly code: StandardCode
  /** The reason, in the words `revocationOf` gives a row Orivon turned off. */
  readonly words: string
  /** The groups the record of what was accepted listed for the code. */
  readonly held: readonly string[]
  /** The groups taken away from the broker's ledger. */
  readonly revoked: readonly string[]
  /** The groups whose revoke threw: the ledger deletes a row in memory before its save fails, so each is taken for this run but not saved, and the next start takes it again. The rows are off whether or not the integration could do without the use. */
  readonly unrevoked: readonly string[]
  /** The integration cannot do without a use, or a group of one was not taken away, and its rows are off: the change was made. */
  readonly turnedOff: boolean
  /** Why its rows could not be turned off, when it had to be and the change was refused. */
  readonly turnOffFailed?: string
}

// The words of a hold are the row's health, which a dashboard's site reads through the integration list: none names a window's mode, so a private window's hold has the words of any other
// (`NOT_TAKEN`). A hold taken during the run is on a host that ran, and one taken at a start on a host that never began: `Stopped for this run` is true of both.
const NOT_DEFINED = 'Not started in this run: a code it provides has no definition here.'
const NOT_TAKEN = 'Stopped for this run: a rule of this version refused a use it held, and the browser took that use away for this run but could not save that, so the next start takes it away again.'
const NOT_JUDGED = 'Stopped for this run: a rule of this version could not be checked against what it holds.'

/** The groups of `use` that `declaration` may have been given: those the browser lists now and any the record kept. */
const groupsOf = (use: PlannedUse, kept: readonly string[]): readonly string[] => [...new Set([...use.groups.map((group) => group.id), ...kept])]

/** What a start did: the uses it took away, and the principals it leaves unregistered and unstarted for the run. */
export interface RuleRecheck {
  readonly refusals: readonly RuleRefusal[]
  readonly notRegistered: ReadonlySet<string>
}

/** `write` as a start says its lines: in a private session each is cut the way the sites' own integrations' lines are (principals labelled, standard hosts masked, addresses cut), whoever built its words. */
const linesOf = (write: (message: string) => void, privateSession: boolean): ((message: string) => void) => privateSession ? (message) => { write(hiddenIn(message)) } : write

const keyOf = (principal: string, code: string, group: string): string => `${principal} ${code} ${group}`

/** Takes from the ledger the groups of the refused uses and nothing else, and puts what it took, with the budget each row held, in `atOnce` for the pass that judges the record, the rows and the holds. */
function takeAtOnce (principal: string, refused: ReadonlyMap<StandardCode, PlannedUse>, held: readonly GrantedUse[], use: RulesAtStart['use'], atOnce: RulesAtStart['atOnce'], log: (message: string) => void): void {
  // The rows are read before any is taken, because a row that is gone cannot say what budget it held, and the give-back needs it to put the row back as it was.
  let rows: ReturnType<RulesAtStart['use']['grantedPrincipal']> | undefined
  try {
    rows = use.grantedPrincipal(principal)
  } catch (error) {
    log(`[integrations] the budgets of the groups of ${principal} could not be read, so a group taken from it at once is not given back: ${String(error)}`)
  }
  for (const [code, planOf] of refused) {
    for (const group of groupsOf(planOf, held.find((each) => each.code === code)?.groups ?? [])) {
      const row = rows?.find((each) => each.code === code && each.group === group)
      const budget: TakenBudget = row === undefined ? { known: false } : { known: true, chosen: row.dailyBudget }
      try {
        if (use.revokePrincipal(principal, code, group)) {
          atOnce?.set(keyOf(principal, code, group), { principal, code, group, how: 'revoked', budget })
          log(`[integrations] the group ${group} of ${code} was taken from ${principal} at once: a rule of this version refuses it now that a standard changed`)
        }
      } catch (error) {
        atOnce?.set(keyOf(principal, code, group), { principal, code, group, how: 'unrevoked', budget })
        log(`[integrations] the group ${group} of ${code} was taken from ${principal} for this run but not saved: ${String(error)}`)
      }
    }
  }
}

/** `declaration` without the codes it provides that `gone` names, where it lists the codes it provides; a type whose provided code is fixed is left whole, and judged as one that answers others. */
function withoutCodes (declaration: Integration, gone: readonly StandardCode[]): Integration {
  if (gone.length === 0) return declaration
  if (declaration.type === 'network-node' || declaration.type === 'crypto') return { ...declaration, codes: declaration.codes.filter((code) => !gone.includes(code)) }
  if (declaration.type === 'name-resolution' && declaration.codes !== undefined) return { ...declaration, codes: declaration.codes.filter((code) => !gone.includes(code)) }
  return declaration
}

/**
 * Puts back each group the pass at once took that the judgment of the settled change no longer refuses and the record still lists: the change passed through a state that refused it, and
 * taking it for good would leave the record listing what the ledger lacks, for every start after this one. A code the browser holds no definition of is not judged, so its groups come back too.
 * A group the person's record does not list was not the integration's to keep. Each comes back with the daily budget its row held, so a limit the person set does not read as none; a group whose budget
 * could not be read stays taken, and the log and the report say so, because a limit looser than the person's is worse than a permission that has to be given again. It is returned, by code, for the caller
 * to take out of the record too: the entry reads the record, so a group the ledger lacks that the record lists would show on, and a host that needs it would run without it.
 */
function giveBack (principal: string, label: string, type: Integration['type'], record: IntegrationGrant, refused: ReadonlyMap<StandardCode, PlannedUse>, use: RulesAtStart['use'], atOnce: RulesAtStart['atOnce'], privateSession: boolean, log: (message: string) => void): ReadonlyMap<StandardCode, readonly string[]> {
  const notGivenBack = new Map<StandardCode, string[]>()
  if (atOnce === undefined) return notGivenBack
  const back = new Map<StandardCode, { readonly groups: string[], readonly budgets: Record<string, DailyBudget> }>()
  const kept: string[] = []
  for (const taken of atOnce.values()) {
    if (taken.principal !== principal || refused.has(taken.code) || record.uses.find((each) => each.code === taken.code)?.groups.includes(taken.group) !== true) continue
    if (!taken.budget.known) {
      kept.push(`${codeHostsIn(taken.code, privateSession)} ${taken.group}`)
      notGivenBack.set(taken.code, [...notGivenBack.get(taken.code) ?? [], taken.group])
      log(`[integrations] the group ${taken.group} of ${taken.code} was not given back to ${principal}, whose record still lists it: the daily limit its row held could not be read, and it would come back with none; the record stops listing it`)
      continue
    }
    const entry = back.get(taken.code) ?? { groups: [], budgets: {} }
    entry.groups.push(taken.group)
    if (taken.budget.chosen !== undefined) entry.budgets[taken.group] = taken.budget.chosen
    back.set(taken.code, entry)
  }
  if (kept.length > 0) noteProblem({ area: 'integration', summary: `A permission an integration you installed (${typeWords(type)}) held was not given back after a standard changed: its daily limit could not be read, so it is switched off and has to be given again.`, code: 'give-back-budget-unknown', detail: [`principal ${label}`, ...kept].join('\n') })
  for (const [code, { groups, budgets }] of back) {
    try {
      use.restorePrincipal(principal, code, groups, budgets)
      for (const group of groups) log(`[integrations] the group ${group} of ${code} was given back to ${principal}: no rule of this version refuses it once the standards settled`)
    } catch (error) {
      log(`[integrations] the groups ${groups.join(', ')} of ${code} could not be given back to ${principal}, whose record still lists them: ${String(error)}`)
    }
  }
  return notGivenBack
}

/**
 * The groups of `uses` the ledger lacks, by code. The rules have taken what they refuse out of `uses` by now, so a group still listed that the ledger lacks is one a run lost (a quit
 * inside the hold on the registry, which keeps the pass that gives back what a taken-back change took from running): a call of it is refused as not granted while the entry shows it on. The ledger
 * lost the daily limit the person set with it, and a group that comes back with none is worse than one that has to be given again, so the caller takes each out of the record, which the entry reads.
 */
function notInLedger (principal: string, uses: readonly GrantedUse[], refused: ReadonlyMap<StandardCode, PlannedUse>, use: RulesAtStart['use'], privateSession: boolean, log: (message: string) => void): ReadonlyMap<string, readonly string[]> {
  const lacking = new Map<string, readonly string[]>()
  try {
    const rows = use.grantedPrincipal(principal)
    for (const each of uses) {
      // A refused code is the one the rules take: a group of it whose revoke threw has no row in memory and a record that lists it so the next start takes it away again, and is not one to give again.
      if (refused.has(each.code)) continue
      const missing = each.groups.filter((group) => !rows.some((row) => row.code === each.code && row.group === group))
      if (missing.length > 0) lacking.set(each.code, missing)
    }
  } catch (error) {
    log(`[integrations] the permissions of ${hostLabel(principal as Principal, privateSession)} could not be read, so what its record lists that the browser lacks is not known: ${String(error)}`)
  }
  return lacking
}

function note (label: string, type: Integration['type'], refusal: RuleRefusal, privateSession: boolean): void {
  const result = refusal.turnedOff ? 'turned off' : refusal.turnOffFailed === undefined ? 'kept on' : `could not be turned off: ${refusal.turnOffFailed}`
  const lines = [`principal ${label}`, codeHostsIn(refusal.words, privateSession), `record held ${refusal.held.join(', ') || 'none'}`, `taken from the broker ${refusal.revoked.join(', ') || 'none'}`, ...(refusal.unrevoked.length === 0 ? [] : [`taken for this run but not saved: ${refusal.unrevoked.join(', ')}`]), result]
  noteProblem({ area: 'integration', summary: `A rule of this version took a permission from an integration you installed (${typeWords(type)}).`, code: 'rule-recheck', detail: lines.join('\n') })
}

/**
 * Holds every installed integration to the reach checks again and acts on what a rule refuses now. A use of a code the browser holds no definition of is skipped
 * for the run and never revoked. A declaration that provides such a code is not judged, is left unregistered and its starts are refused (`refuseStarts`) for the run: it
 * cannot serve the code and what it reaches is not known, so no host of it runs to answer a site with what it holds; its grants, record and rows stay as they are for a
 * start that holds the definition.
 * A private session is judged the same way and writes nothing: its stores keep a change in memory over the copy of the profile it was given, so the grants a rule refuses are not live in
 * the window, and no start is allowed of an integration that cannot do without a refused use there whatever its row says; one whose refused use is optional starts without the use, as in a normal window.
 * A throw while one integration is judged holds that integration for the run and the rest are judged, at a start and during the run; a throw in `entries()` ends the pass.
 */
export function recheckInstalledRules ({ integrations, standards, use, refuseStarts, endHost, leftAlone, ledgerOnly, atOnce, log: write = (message) => { console.warn(message) } }: RulesAtStart): RuleRecheck {
  const log = linesOf(write, integrations.privateSession)
  const found: RuleRefusal[] = []
  const notRegistered = new Set<string>()
  const seen = new Set<string>()
  // What a start finds the record lists and the ledger lacks, by principal and code, and whether the record was changed to say so: said once the pass has judged every integration.
  const lacking = new Map<string, Lacking>()
  for (const row of integrations.entries()) {
    const { principal, declaration } = row
    if (row.builtIn || principal === undefined || declaration === undefined || seen.has(principal) || leftAlone?.has(principal) === true) continue
    seen.add(principal)
    const label = hostLabel(principal as Principal, integrations.privateSession)
    try {
      const record = integrations.grants.get(principal)
      if (record === undefined) continue
      const undefinedCodes = providesOf(declaration).filter((code) => standards.view.lookup(code) === null)
      // At a start such a declaration is left unregistered and unstarted. During the run it is one that was started and is judged as one that answers others, which a provided code with no definition counts as.
      if (undefinedCodes.length > 0 && leftAlone === undefined) {
        notRegistered.add(principal)
        refuseStarts(principal, NOT_DEFINED)
        log(`[integrations] ${principal} is not registered and its host is not started in this run: a code it provides is not defined (${undefinedCodes.join(', ')})`)
        noteProblem({ area: 'integration', summary: `An integration you installed (${typeWords(declaration.type)}) is not started in this run: a code it provides is not defined.`, code: 'provided-code-undefined', detail: `principal ${label}\n${undefinedCodes.map((code) => codeHostsIn(code, integrations.privateSession)).join(', ')}` })
        continue
      }
      // The pass at once judges a provider of a code with no definition without that code: nobody can call it, but any other code the declaration provides may answer others, and the settled pass judges it whole.
      const judged = ledgerOnly === true ? withoutCodes(declaration, undefinedCodes) : declaration
      const planned = plannedUses(judged, standards)
      // The uses an install judging this declaration now would leave off, or the ones it would refuse the integration for: a use an install accepted is not taken because a rule beside it refuses another.
      const refused = new Map<StandardCode, PlannedUse>(takenNow(judged, planned, standards.view).map((each) => [each.code, each]))
      if (ledgerOnly === true) {
        takeAtOnce(principal, refused, record.uses, use, atOnce, log)
        continue
      }
      // A group the give-back cannot restore as it was is taken out of the record, so the entry never shows it on.
      let uses = record.uses
      for (const [code, groups] of giveBack(principal, label, declaration.type, record, refused, use, atOnce, integrations.privateSession, log)) {
        uses = uses.map((each) => each.code === code ? { ...each, groups: each.groups.filter((group) => !groups.includes(group)) } : each)
      }
      let needed = false
      let unremoved = false
      const taken: Array<Omit<RuleRefusal, 'turnedOff' | 'turnOffFailed'>> = []
      for (const [code, planOf] of refused) {
        const kept = record.uses.find((each) => each.code === code)?.groups ?? []
        const revoked: string[] = []
        const unrevoked: string[] = []
        for (const group of groupsOf(planOf, kept)) {
          // The pass at once may have taken it when the standard changed, and a grant of the same group may have come since: it is taken again here, and what the first pass did only decides the words.
          const before = atOnce?.get(keyOf(principal, code, group))?.how
          try {
            const taken = use.revokePrincipal(principal, code, group)
            if (taken || before === 'revoked') revoked.push(group)
            else if (before === 'unrevoked') unrevoked.push(group)
          } catch (error) {
            unrevoked.push(group)
            log(`[integrations] the group ${group} of ${code} was taken from ${principal} for this run but not saved, so its rows are turned off and the next start takes it again: ${String(error)}`)
          }
        }
        // A group whose revoke threw is taken for this run (the ledger deletes it in memory before its save fails) but not saved: the record keeps listing it, so the next start takes it away again, and the integration is off for the run.
        if (kept.length > 0 && unrevoked.length === 0) uses = withUseGroups(uses, planOf, [])
        needed = needed || !planOf.optional || unrevoked.length > 0
        unremoved = unremoved || unrevoked.length > 0
        taken.push({ principal, code, words: ruleOfThisVersion(declaration.type, code), held: kept, revoked, unrevoked })
      }
      // At a start a group the record lists and the ledger lacks is taken out of the record too, so that the entry shows it off and never on with the limit the person set gone.
      const lost = leftAlone === undefined ? notInLedger(principal, uses, refused, use, integrations.privateSession, log) : new Map<string, readonly string[]>()
      if (lost.size > 0) uses = uses.map((each) => lost.has(each.code) ? { ...each, groups: each.groups.filter((group) => lost.get(each.code)?.includes(group) !== true) } : each)
      let saved = true
      if (uses !== record.uses) {
        try {
          integrations.grants.put({ ...record, uses })
        } catch (error) {
          saved = false
          log(`[integrations] the record of ${principal} was not changed, so the next start takes the groups away again: ${String(error)}`)
        }
      }
      if (lost.size > 0) lacking.set(principal, { codes: new Map([...lost].map(([code, groups]) => [code, groups.length])), saved })
      // A private window runs what a normal window runs: an integration whose refused use is optional starts without it, and one that cannot do without it is not started.
      if (integrations.privateSession && needed) {
        refuseStarts(principal, NOT_TAKEN)
        log(`[integrations] ${principal} is not started in this private window: a rule of this version refused a use it cannot do without`)
      }
      // A group whose revoke threw is taken for this run but not saved, so the next start takes it again; a throw does not say the ledger took it, so the hold stays, and no host starts whether or not the row could be turned off.
      if (unremoved) {
        notRegistered.add(principal)
        refuseStarts(principal, NOT_TAKEN)
      }
      const wasOn = needed && integrations.entries().some((entry) => entry.principal === principal && entry.state !== 'off')
      let result: Pick<RuleRefusal, 'turnedOff' | 'turnOffFailed'> = { turnedOff: false }
      if (needed) {
        const off = integrations.change((entries) => ({ ok: true, entries: turnOffWhere(entries, (entry) => entry.principal === principal, integrations.own) }))
        result = off.ok ? { turnedOff: true } : { turnedOff: false, turnOffFailed: off.reason }
        // Only where `NOT_TAKEN` holds: a group that was not saved as taken, so the hold keeps the host from starting again. When every group was taken, a start allows the integration to run without the use.
        if (leftAlone !== undefined && unremoved && !off.ok) endHost?.(principal)
      }
      // The log and the report come after the change and say what came of it. A refusal a pass took before, which has nothing left to take and no row to turn off, is found again and is not told again.
      for (const each of taken) {
        const refusal: RuleRefusal = { ...each, ...result }
        found.push(refusal)
        if (each.revoked.length === 0 && each.unrevoked.length === 0 && !wasOn) continue
        log(`[integrations] ${principal}: ${refusal.words}${refusal.turnedOff ? ' It is turned off, with its data kept.' : refusal.turnOffFailed === undefined ? '' : ` It could not be turned off: ${refusal.turnOffFailed}.`}`)
        note(label, declaration.type, refusal, integrations.privateSession)
      }
    } catch (error) {
      // The principal that threw is held and the rest are judged: at a start it is neither registered nor started, and a ledger-only pass during the run leaves it to the pass that follows, which fails closed.
      if (leftAlone === undefined) {
        notRegistered.add(principal)
        refuseStarts(principal, NOT_JUDGED)
        log(`[integrations] ${principal} is not registered and its host is not started in this run, because it could not be held to the rules of this version: ${failureDetail(error) ?? 'unknown failure'}`)
        noteProblem({ area: 'integration', summary: `An integration you installed (${typeWords(declaration.type)}) is not started in this run: it could not be checked against the rules of this version.`, code: 'rule-check-at-start-failed', detail: `principal ${label}\n${failureDetail(error) ?? 'unknown failure'}` })
      } else if (ledgerOnly === true) log(`[integrations] the groups ${principal} lost were not taken at once after a standard changed: ${failureDetail(error) ?? 'unknown failure'}`)
      else {
        refuseStarts(principal, NOT_JUDGED)
        endHost?.(principal)
        log(`[integrations] ${principal} is held back for the run, because it was not held to the rules again after a standard changed: ${failureDetail(error) ?? 'unknown failure'}`)
        noteProblem({ area: 'integration', summary: `An integration you installed (${typeWords(declaration.type)}) is stopped for this run: it was not checked again after a standard changed.`, code: 'rule-recheck-failed', detail: `principal ${label}\n${failureDetail(error) ?? 'unknown failure'}` })
      }
    }
  }
  if (lacking.size > 0) tellLacking(lacking, integrations.privateSession, log)
  return { refusals: found, notRegistered }
}

/** What a start found the record lists and the ledger lacks, for one integration: the groups lost for each code, and whether the record was changed to drop them. */
interface Lacking {
  readonly codes: ReadonlyMap<string, number>
  readonly saved: boolean
}

/**
 * The log and the report hear, by integration, of each code whose groups its record listed and the ledger lacked, with how many: nothing of the site, whose address a principal holds.
 * A group the record could be changed for is now switched off in its entry, which gives it no limit until the person sets one; one it could not be changed for is still listed, and refused as not granted.
 */
function tellLacking (lacking: ReadonlyMap<string, Lacking>, privateSession: boolean, log: (message: string) => void): void {
  const lines = { off: [] as string[], listed: [] as string[] }
  for (const [principal, { codes, saved }] of lacking) {
    const said = [...codes].map(([code, count]) => `${codeHostsIn(code, privateSession)} (${String(count)})`).join(', ')
    const label = hostLabel(principal as Principal, privateSession)
    if (saved) log(`[integrations] ${label}: its record listed groups the browser does not hold, and the daily limit set for each is gone, so each is now switched off and has to be switched on again: ${said}`)
    else log(`[integrations] ${label}: its record lists groups the browser does not hold and could not be changed, so a call needing one is refused as not granted until it is given again: ${said}`)
    lines[saved ? 'off' : 'listed'].push(`principal ${label}`, said)
  }
  if (lines.off.length > 0) noteProblem({ area: 'integration', summary: 'An integration you installed held permissions that the browser no longer holds, with the daily limit you set for each. They are switched off: switch one on again in the integration\'s page, and set its daily limit; one it cannot do without has no switch, so remove the integration and add it again.', code: 'listed-groups-not-held', detail: lines.off.join('\n') })
  if (lines.listed.length > 0) noteProblem({ area: 'integration', summary: 'An integration you installed lists permissions that the browser no longer holds, and its record could not be changed, so a call that needs one is refused as not granted until you give it again.', code: 'listed-groups-not-held', detail: lines.listed.join('\n') })
}

/**
 * Holds installed integrations to the rules again after every installation or removal of a standard during the run: a code a use names that became defined
 * has its old grant judged, and a provided code that is now callable by others is judged as one that answers them. `notRegistered` is what the start left unstarted.
 * The groups the rules refuse leave the ledger at once, so no call that comes first is allowed one; the record, the rows, the holds and the report are judged once the change has settled.
 * Returns the removal.
 */
export function recheckWhenStandardsChange (deps: Omit<RulesAtStart, 'leftAlone' | 'ledgerOnly' | 'atOnce'> & { readonly notRegistered: ReadonlySet<string>, readonly onChange: (listener: () => void) => () => void, readonly later?: (run: () => void) => void, readonly whenFree?: (run: () => void) => void }): () => void {
  const { notRegistered, onChange, later = (run) => { setImmediate(run) }, whenFree = (run) => { run() }, ...rules } = deps
  const log = linesOf(rules.log ?? ((message: string) => { console.warn(message) }), rules.integrations.privateSession)
  let waiting = false
  const atOnce = new Map<string, TakenAtOnce>()
  return onChange(() => {
    // A call that comes before the pass below must not be allowed a grant the rules refuse of a code that just got its definition: the groups go from the ledger now, and the record, the rows and the report wait for the pass.
    try {
      recheckInstalledRules({ ...rules, leftAlone: notRegistered, ledgerOnly: true, atOnce })
    } catch (error) {
      log(`[integrations] the groups the rules refuse were not taken at once after a standard changed: ${failureDetail(error) ?? 'unknown failure'}`)
    }
    if (waiting) return
    waiting = true
    // An installer that may still take its change back holds the registry, and the pass waits for it: the groups taken at once are then given back by this pass when the change was taken back, which they cannot be once it has run and cleared them.
    later(() => {
      whenFree(() => {
        waiting = false
        // Run from a timer: a throw here would end the browser, and the integrations after the one that threw would go unjudged until the next change.
        try {
          recheckInstalledRules({ ...rules, leftAlone: notRegistered, atOnce })
        } catch (error) {
          log(`[integrations] the installed integrations were not held to the rules again after a standard changed: ${failureDetail(error) ?? 'unknown failure'}`)
          noteProblem({ area: 'integration', summary: 'The integrations you installed were not checked again after a standard changed.', code: 'rule-recheck-failed', detail: failureDetail(error) ?? 'unknown failure' })
        } finally {
          atOnce.clear()
        }
      })
    })
  })
}
