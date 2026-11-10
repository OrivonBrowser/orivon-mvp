// orivon.use's broker half: what to ask the person, what a granted code gives a page, and whether one call may
// go to a provider. It reads the standards registry and the code-grant ledger and consults no provider, so
// the answer to a page never depends on what happens to be installed beyond what the grant itself shows.

import { BUDGET_REASON, USE_LIMITS } from '../../contracts/index.js'
import { topLevel } from '../../standards/call-context.js'
import { streamingFunctions } from '../../standards/module-format.js'
import { fail } from '../errors.js'
import type { CodeGrantLedger } from '../grants/code-grant-ledger.js'
import { DEFAULT_DAILY_BUDGET, isDailyBudget, rootShareOf } from '../grants/code-grant-storage.js'
import { MeterLedger } from '../grants/meter-ledger.js'
import { parseStandardCode } from '../policy/standard-code.js'
import { parsePrincipal } from '../policy/principal.js'
import type { Principal } from '../policy/principal.js'
import type { BrokerUseMethods, BudgetChangeCount, BudgetHolding, BudgetReading, BudgetTicket, CodeGrantAnswer, CodeGrantPlan, CodeHandleSpec, GrantContext, PlanCode, PlanGroup, StandardRegistryView, UseAuthorization, UseBudgets } from '../use-contracts.js'

export interface UseCapabilityOptions {
  readonly ledger: CodeGrantLedger
  /** Absent, every code is unknown and every call is `unavailable`. */
  readonly standards: StandardRegistryView | undefined
  readonly now: () => number
  /** The broker's origin normalisation: ../index.ts's own `canonical`. */
  readonly canonical: (origin: string) => string
  /** What each holder has used of a metered group today. Absent, a count kept in memory for this capability alone. */
  readonly meter?: MeterLedger
  /** Whether a site's origin is a registered Web3site rather than an ordinary website. Absent, none is: the groups only a Web3site may hold are then held back from every site. */
  readonly isWeb3site?: (origin: string) => boolean
}

/** One uniform refusal: a denial that varied by reason would make the boundary a probe. */
const denied = (): Error => fail('denied', 'this code is not granted to this caller')

/**
 * Groups of a code that only a Web3site or an integration may hold, by the module's code. The browser's page reader names a caller in its question, keeps its
 * answers and its record under the site, and takes the route of the site; it knows no other kind of holder, so an extension's plan reads the code as unknown and
 * its answer grants nothing. An ordinary website is a site to the broker too, and is held back until the person is asked whether websites may have the group.
 */
const WEB3SITE_OR_INTEGRATION_GROUPS: Readonly<Record<string, readonly string[]>> = { WEB_FETCH_0_1: ['read'] }

/** A call the broker let through and has not released: its group, and what stops it when the group is taken away. */
interface OpenCall {
  readonly code: string
  readonly group: string
  readonly controller: AbortController
}

export function createUseCapability ({ ledger, standards, now, canonical: canonicalOrigin, meter = new MeterLedger({ now }), isWeb3site = () => false }: UseCapabilityOptions): BrokerUseMethods {
  /** A site's canonical origin, or an extension's principal as it is: main builds one only from a running extension's own page, for `use.*` and for nothing else. */
  const canonical = (origin: string): string => parsePrincipal(origin)?.kind === 'extension' ? origin : canonicalOrigin(origin)
  /** Who holds a grant, given by an origin (a site) or by a principal (an integration or an extension). */
  const holderOf = (holder: string): Principal => parsePrincipal(holder)?.kind === 'integration' ? holder : canonical(holder)
  /** The budgets the person set this run, by kind of holder. */
  const changed = { site: 0, integration: 0, extension: 0 }
  const countChange = (principal: Principal): void => {
    const kind = parsePrincipal(principal)?.kind
    if (kind === 'site' || kind === 'integration' || kind === 'extension') changed[kind] += 1
  }
  const inFlight = new Map<string, number>()
  const open = new Map<Principal, Set<OpenCall>>()

  // Every way a grant ends (a revoke, the end of the visit, forgetting the site) goes through the ledger, so a call whose group is gone is withdrawn here.
  ledger.onChange((principal) => {
    for (const held of open.get(principal) ?? []) {
      if (!ledger.has(principal, held.code, held.group)) held.controller.abort()
    }
  })

  /** Whether `principal` may hold the groups only a Web3site or an integration holds. Dropping the registration clause offers them to every site. */
  const mayHoldWeb3siteGroups = (principal: Principal): boolean => {
    const kind = parsePrincipal(principal)?.kind
    return kind === 'integration' || (kind === 'site' && isWeb3site(principal))
  }

  /** The groups of `code` `principal` may use: not browser-only, not held back from an ordinary website or an extension, and (when the page narrowed) among `wanted`. */
  function pageGroups (principal: Principal, code: string, wanted?: readonly string[]): readonly string[] {
    if (standards === undefined || parseStandardCode(code) === null) return []
    const moduleCode = standards.lookup(code)?.code
    const heldBack = moduleCode !== undefined && Object.hasOwn(WEB3SITE_OR_INTEGRATION_GROUPS, moduleCode) && !mayHoldWeb3siteGroups(principal) ? WEB3SITE_OR_INTEGRATION_GROUPS[moduleCode] ?? [] : []
    return standards.groupsFor(code).filter((group) => !standards.isBrowserOnly(code, group) && !heldBack.includes(group) && (wanted === undefined || wanted.includes(group)))
  }

  /** After a Not now the whole visit is declined, so every row not granted in full is, known or unknown alike: the plan says nothing about what this browser supports. */
  function planCode (principal: Principal, code: string, wanted: readonly string[] | undefined, visitDeclined: boolean): PlanCode {
    const declined = ledger.isDeclined(principal, code)
    const ids = standards === undefined ? [] : pageGroups(principal, code, wanted)
    const view = ids.length === 0 ? null : standards?.describe(code)
    if (view === null || view === undefined) return { code, known: false, groups: [], declined: declined || visitDeclined }
    const groups = ids.flatMap((id): PlanGroup[] => {
      const group = view.groups.find((candidate) => candidate.id === id)
      if (group === undefined) return []
      return [{ id, words: group.words, risk: group.risk, section: group.section, alreadyGranted: ledger.has(principal, code, id), ...(ledger.isGroupDeclined(principal, code, id) ? { declined: true } : {}) }]
    })
    const grantedInFull = groups.length > 0 && groups.every((group) => group.alreadyGranted)
    return { code, known: groups.length > 0, groups, declined: declined || (visitDeclined && !grantedInFull) }
  }

  /**
   * The daily budget of each metered group among `groups`: the one the person set, else the one the holder already has, else the default.
   * Every holder gets one, a site's integration as the site itself, since a budget that only sites carry would be reached through the
   * integration the site brings.
   */
  function budgetsFor (principal: Principal, code: string, groups: readonly string[], set: Readonly<Record<string, number>> | undefined): Record<string, number> {
    const budgets: Record<string, number> = {}
    for (const group of groups) {
      if (standards?.meterOf(code, group) == null) continue
      const given = set !== undefined && Object.hasOwn(set, group) ? set[group] : undefined
      if (isDailyBudget(given)) budgets[group] = given
      else if (ledger.get(principal, code, group)?.dailyBudget === undefined) budgets[group] = DEFAULT_DAILY_BUDGET
    }
    return budgets
  }

  /** Records `answer` for `principal`, the groups of `plan` that are still groups a page may use. Not now ends all asking for the visit. */
  function record (principal: Principal, plan: CodeGrantPlan, answer: CodeGrantAnswer, context: GrantContext): void {
    if (answer.decision === 'not-now') {
      for (const { code } of plan.codes) ledger.declineFor(principal, code)
      ledger.declineVisit(principal)
      return
    }
    for (const { code, groups: left, budgets: set } of answer.groups) {
      const offered = plan.codes.find((row) => row.code === code)
      if (offered === undefined) continue
      const allowed = pageGroups(principal, code).filter((group) => left.includes(group) && offered.groups.some((candidate) => candidate.id === group))
      if (allowed.length === 0) continue
      // A budget the person set away from the default is a change they made; the default is the browser's choice and counts for nothing.
      for (const group of allowed) if (set !== undefined && Object.hasOwn(set, group) && isDailyBudget(set[group]) && set[group] !== DEFAULT_DAILY_BUDGET) countChange(principal)
      ledger.grant(principal, code, allowed, {
        duration: answer.decision === 'remembered' ? 'remembered' : 'this-time',
        ...(context.askedAtInstall === undefined ? {} : { askedAtInstall: context.askedAtInstall }),
        ...(context.givenUnder === undefined ? {} : { givenUnder: context.givenUnder }),
        budgets: budgetsFor(principal, code, allowed, set)
      })
    }
    // An unknown or browser-only code is stored as nothing, so it is declined instead: an Allow on it is asked once per visit, not once per request.
    for (const row of plan.codes) if (!row.known) ledger.declineFor(principal, row.code)
    // A group the person was offered and switched off is an answer too: asking again at once would make the switch a delay.
    if (context.declineLeftOff !== true) return
    for (const row of plan.codes) {
      if (!row.known || row.declined) continue
      for (const group of row.groups) if (!ledger.has(principal, row.code, group.id)) ledger.declineGroup(principal, row.code, group.id)
    }
  }

  /** The doors below are main's alone, and open only for an integration's principal, which `canonical` would refuse. */
  function integrationOnly (principal: Principal): Principal {
    if (parsePrincipal(principal)?.kind !== 'integration') throw fail('internal', 'this door takes the principal of an integration')
    return principal
  }

  /** `forgetPrincipal`'s door: the principal of an integration or of an extension, the two that hold grants a site does not. */
  function integrationOrExtension (principal: Principal): Principal {
    const kind = parsePrincipal(principal)?.kind
    if (kind !== 'integration' && kind !== 'extension') throw fail('internal', 'this door takes the principal of an integration or an extension')
    return principal
  }

  /** The code of the module that defines `code`, which is what a count is kept under: every way of asking for the module shares one count. */
  const moduleOf = (code: string): string | undefined => standards?.lookup(code)?.code

  const budgets: UseBudgets = {
    open (caller, code, group, root): BudgetTicket {
      const kind = parsePrincipal(caller)?.kind
      if (kind !== 'site' && kind !== 'integration' && kind !== 'extension') throw fail('internal', 'only the holder of a grant has a budget')
      const row = ledger.get(caller, code, group)
      const counted = moduleOf(code)
      if (row === undefined || counted === undefined) throw denied()
      const budget = row.dailyBudget ?? DEFAULT_DAILY_BUDGET
      // A call that serves another origin's chain is held to that origin's share as well, or one site could spend the day every other site and the person share.
      const served = root === caller ? undefined : root
      if (meter.used(caller, counted, group) >= budget || (served !== undefined && meter.usedForRoot(caller, counted, group, served) >= rootShareOf(budget))) {
        meter.refuse(caller, counted, group)
        throw fail('limit', 'the daily budget for this is spent', undefined, BUDGET_REASON)
      }
      let told = false
      return {
        count (amount) {
          if (told) return
          told = true
          meter.add(caller, counted, group, amount, served)
        }
      }
    },
    readings () {
      return meter.today().flatMap((reading): BudgetReading[] => {
        const kind = parsePrincipal(reading.principal)?.kind
        if (kind !== 'site' && kind !== 'integration' && kind !== 'extension') return []
        const held = ledger.granted(reading.principal).filter((row) => row.group === reading.group && moduleOf(row.code) === reading.code)
        const budget = held.length === 0 ? null : Math.max(...held.map((row) => row.dailyBudget ?? DEFAULT_DAILY_BUDGET))
        return [{ kind, code: reading.code, group: reading.group, used: reading.used, budget, refused: reading.refused }]
      })
    },
    holdings (holder) {
      const principal = holderOf(holder)
      const held = new Map<string, BudgetHolding>()
      for (const row of ledger.granted(principal)) {
        const unit = standards?.meterOf(row.code, row.group)?.unit
        const counted = moduleOf(row.code)
        if (unit === undefined || counted === undefined) continue
        const key = `${counted}\n${row.group}`
        const budget = Math.max(row.dailyBudget ?? DEFAULT_DAILY_BUDGET, held.get(key)?.budget ?? 0)
        held.set(key, { code: counted, group: row.group, unit, budget, used: meter.used(principal, counted, row.group), refused: meter.refused(principal, counted, row.group) })
      }
      return [...held.values()].sort((a, b) => a.code < b.code ? -1 : a.code > b.code ? 1 : a.group < b.group ? -1 : a.group > b.group ? 1 : 0)
    },
    change (holder, code, group, dailyBudget) {
      if (!isDailyBudget(dailyBudget)) throw fail('invalid', 'not a daily budget')
      const principal = holderOf(holder)
      const counted = moduleOf(code)
      if (counted === undefined || counted !== code) return false
      let changedAny = false
      for (const row of ledger.granted(principal)) {
        if (row.group === group && moduleOf(row.code) === counted && ledger.setDailyBudget(principal, row.code, group, dailyBudget)) changedAny = true
      }
      if (changedAny) countChange(principal)
      return changedAny
    },
    changes (): readonly BudgetChangeCount[] {
      return (['site', 'integration', 'extension'] as const).map((kind) => ({ kind, changes: changed[kind] }))
    }
  }

  const methods: BrokerUseMethods = {
    plan (origin, codes, groups) {
      const principal = canonical(origin)
      const visitDeclined = ledger.isVisitDeclined(principal)
      const rows = [...new Set(codes)].map((code) => planCode(principal, code, groups, visitDeclined))
      const unasked = rows.some((row) => !row.declined && (!row.known || row.groups.some((group) => !group.alreadyGranted && group.declined !== true)))
      return { origin: principal, codes: rows, unasked } satisfies CodeGrantPlan
    },

    grant: (origin, plan, answer, context = {}) => { record(canonical(origin), plan, answer, context) },

    grantPrincipal: (principal, plan, answer, context = {}) => { record(integrationOnly(principal), plan, answer, context) },

    forgetPrincipal: (principal) => { ledger.forgetPrincipal(integrationOrExtension(principal)) },

    endIntegrationVisit: (principal) => { ledger.dropPrincipal(integrationOnly(principal)) },

    forgetCodeEverywhere: (code) => { ledger.forgetCode(code) },

    holders: (code) => ledger.holders(code),

    setDailyBudget (holder, code, group, dailyBudget) {
      return ledger.setDailyBudget(holderOf(holder), code, group, dailyBudget)
    },

    budgets,
    integrationPrincipals: () => ledger.integrationPrincipals(),

    revoke (origin, code, group) {
      const principal = canonical(origin)
      return group === undefined ? ledger.revokeCode(principal, code) > 0 : ledger.revoke(principal, code, group)
    },

    confirmGivenUnder: (origin, code, group, under) => ledger.setGivenUnder(canonical(origin), code, group, under),

    granted: (origin) => ledger.granted(canonical(origin)),

    hasGrantsSync: (origin) => ledger.holdsAny(canonical(origin)),

    declineFor: (origin, code) => { ledger.declineFor(canonical(origin), code) },

    handleFor: (origin, code, options) => handleOf(canonical(origin), code, options),

    handleForPrincipal: (principal, code, options) => handleOf(integrationOnly(principal), code, options),

    authorize: (origin, code, fn, args) => authorizeAs(canonical(origin), code, fn, args, undefined),

    authorizePrincipal: (principal, code, fn, args, chainRoot) => authorizeAs(integrationOnly(principal), code, fn, args, chainRoot),

    checkResult: (code, fn, value) => standards?.checkResult(code, fn, value).ok === true
  }

  function handleOf (principal: Principal, code: string, { provided, groups }: { readonly provided: boolean, readonly groups?: readonly string[] }): CodeHandleSpec | null {
    if (!provided || standards === undefined) return null
    const granted = pageGroups(principal, code, groups).filter((group) => ledger.has(principal, code, group))
    if (granted.length === 0) return null
    const functions = standards.functionsFor(code, granted)
    if (functions.length === 0) return null
    const module = standards.lookup(code)
    const streams = module === null ? [] : streamingFunctions(module, granted).filter((name) => functions.includes(name))
    return streams.length === 0 ? { code, functions } : { code, functions, streams }
  }

  function authorizeAs (principal: Principal, code: string, fn: string, args: readonly unknown[], chainRoot: string | undefined): UseAuthorization {
    if (standards === undefined) throw fail('unavailable', 'this browser holds no standards')
    const spec = standards.lookup(code)?.functions
    const group = spec !== undefined && Object.hasOwn(spec, fn) ? spec[fn]?.group : undefined
    if (group === undefined || !pageGroups(principal, code).includes(group) || !standards.functionsFor(code, [group]).includes(fn) || !ledger.has(principal, code, group)) throw denied()
    const shape = standards.checkCall(code, fn, args)
    if (!shape.ok) throw fail('invalid', `${fn}: ${shape.reason}`)
    const key = chainRoot === undefined ? `${principal}\n${code}` : `${principal}\n${chainRoot}\n${code}`
    const openCalls = inFlight.get(key) ?? 0
    if (openCalls >= USE_LIMITS.inFlightPerCode) throw fail('limit', 'too many calls in flight on this code')
    inFlight.set(key, openCalls + 1)
    const held: OpenCall = { code, group, controller: new AbortController() }
    const calls = open.get(principal) ?? new Set<OpenCall>()
    calls.add(held)
    open.set(principal, calls)
    let released = false
    const authorization: UseAuthorization = {
      caller: principal,
      code,
      fn,
      deadlineAt: topLevel(principal, now(), spec?.[fn]?.deadlineMs ?? USE_LIMITS.maxCallMs).deadlineAt,
      stillGranted: () => ledger.has(principal, code, group),
      signal: held.controller.signal,
      release () {
        if (released) return
        released = true
        calls.delete(held)
        if (calls.size === 0 && open.get(principal) === calls) open.delete(principal)
        const left = (inFlight.get(key) ?? 1) - 1
        if (left <= 0) inFlight.delete(key)
        else inFlight.set(key, left)
      }
    }
    return authorization
  }
  return methods
}
