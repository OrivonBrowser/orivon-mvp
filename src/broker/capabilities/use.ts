// orivon.use's broker half: what to ask the person, what a granted code gives a page, and whether one call may
// go to a provider. It reads the standards registry and the code-grant ledger and consults no provider, so
// the answer to a page never depends on what happens to be installed beyond what the grant itself shows.

import { BUDGET_REASON, USE_LIMITS } from '../../contracts/index.js'
import { topLevel } from '../../standards/call-context.js'
import { streamingFunctions } from '../../standards/module-format.js'
import { fail } from '../errors.js'
import type { CodeGrantLedger } from '../grants/code-grant-ledger.js'
import { NO_DAILY_LIMIT, budgetOfGrant, defaultBudgetOf, isBudgetSetting, isChosenBudget, isDailyBudget, isThroughBudget, largerBudget, reachedBudget, unaskedShareOf } from '../grants/code-grant-storage.js'
import type { DailyBudget, ThroughBudget } from '../grants/code-grant-storage.js'
import { MeterLedger } from '../grants/meter-ledger.js'
import { originHash } from '../grants/origin-hash.js'
import { parseStandardCode } from '../policy/standard-code.js'
import { parsePrincipal } from '../policy/principal.js'
import type { Principal } from '../policy/principal.js'
import type { BrokerUseMethods, BudgetChangeCount, BudgetHolding, BudgetReading, BudgetThrough, BudgetTicket, CodeGrantAnswer, CodeGrantPlan, CodeHandleSpec, GrantContext, PlanCode, PlanGroup, SpentBudget, StandardRegistryView, StandardSwitch, UseAuthorization, UseBudgets } from '../use-contracts.js'

export interface UseCapabilityOptions {
  readonly ledger: CodeGrantLedger
  /** Absent, every code is unknown and every call is `unavailable`. */
  readonly standards: StandardRegistryView | undefined
  /** The person's switch on each standard. Absent, every standard is on. */
  readonly standardSwitch?: StandardSwitch | undefined
  readonly now: () => number
  /** The broker's origin normalisation: ../index.ts's own `canonical`. */
  readonly canonical: (origin: string) => string
  /** What each holder has used of a metered group today. Absent, a count kept in memory for this capability alone. */
  readonly meter?: MeterLedger
}

/** One uniform refusal: a denial that varied by reason would make the boundary a probe. */
const denied = (): Error => fail('denied', 'this code is not granted to this caller')

/** What a caller that holds a grant is told while the person has the standard of its code switched off: the grant waits, so the code is not available, which is not a denial. */
export const STANDARD_OFF_WORDS = 'this standard is turned off in Settings > Integrations > Standards'

/**
 * Groups of a code that only a site or an integration may hold, by the module's code. The browser's page reader names a caller in its question, keeps its
 * answers and its record under the site, and takes the route of the site; it knows no other kind of holder, so an extension's plan reads the code as unknown and
 * its answer grants nothing.
 */
const SITE_OR_INTEGRATION_GROUPS: Readonly<Record<string, readonly string[]>> = { WEB_FETCH_0_1: ['read'] }

/** A call the broker let through and has not released: its group, and what stops it when the group is taken away. */
interface OpenCall {
  readonly code: string
  readonly group: string
  readonly controller: AbortController
}

export function createUseCapability ({ ledger, standards, standardSwitch, now, canonical: canonicalOrigin, meter = new MeterLedger({ now }) }: UseCapabilityOptions): BrokerUseMethods {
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

  /**
   * Whether the person has switched off the standard that defines `code`. Every way a caller reaches a code (the question, the handle, a call, an integration's own call)
   * reads the groups it may use through `pageGroups` or its refusal in `authorizeAs`, so this is the one place the switch is read. A code no module defines is not
   * turned off, it is unknown. Never kept: the person's next switch counts at once, and the grants held for the standard are left as they are.
   */
  function turnedOff (code: string): boolean {
    const moduleCode = standards?.lookup(code)?.code
    return moduleCode !== undefined && standardSwitch !== undefined && !standardSwitch.isOn(moduleCode)
  }

  /** Tells the report that an ask was refused for the switch, by the code of the standard that defines `code`. */
  const noteRefused = (code: string): void => {
    const moduleCode = standards?.lookup(code)?.code
    if (moduleCode !== undefined) standardSwitch?.refused?.(moduleCode)
  }

  /** The groups of `code` `principal` may hold: not browser-only for it, not held back from an extension, and (when the page narrowed) among `wanted`. A grant is recorded against these, whether or not the person's switch has the standard on, so one given while it is off waits for it. */
  function groupsOf (principal: Principal, code: string, wanted?: readonly string[]): readonly string[] {
    if (standards === undefined || parseStandardCode(code) === null) return []
    const moduleCode = standards.lookup(code)?.code
    const kind = parsePrincipal(principal)?.kind
    const heldBack = moduleCode !== undefined && Object.hasOwn(SITE_OR_INTEGRATION_GROUPS, moduleCode) && kind !== 'site' && kind !== 'integration' ? SITE_OR_INTEGRATION_GROUPS[moduleCode] ?? [] : []
    return standards.groupsFor(code).filter((group) => !standards.isBrowserOnly(code, group, kind === 'integration') && !heldBack.includes(group) && (wanted === undefined || wanted.includes(group)))
  }

  /** The groups of `code` `principal` may use now: `groupsOf`, and none while the person has the standard switched off. */
  function pageGroups (principal: Principal, code: string, wanted?: readonly string[]): readonly string[] {
    return turnedOff(code) ? [] : groupsOf(principal, code, wanted)
  }

  /** Whether no module defines `code` now: only an Allow answered while that was so is read as a decline of it (`record`), and a definition that arrives ends it. */
  const isUndefined = (code: string): boolean => standards?.lookup(code) == null

  /** After a Not now the whole visit is declined, so every row not granted in full is, known or unknown alike: the plan says nothing about what this browser supports. */
  function planCode (principal: Principal, code: string, wanted: readonly string[] | undefined, visitDeclined: boolean): PlanCode {
    // A standard the person switched off is not asked about: the switch is the answer, so the code reads as declined and no question is put for it. A code no module defines is asked
    // about, so a page can tell the two apart by whether its answer comes at once; accepted, because what the person has switched off is theirs to decide and not to hide.
    const declined = ledger.isDeclined(principal, code) || turnedOff(code)
    const ids = standards === undefined ? [] : pageGroups(principal, code, wanted)
    const view = ids.length === 0 ? null : standards?.describe(code)
    if (view === null || view === undefined) return { code, known: false, groups: [], declined: declined || visitDeclined || (isUndefined(code) && ledger.isDeclinedWhileUndefined(principal, code)) }
    const groups = ids.flatMap((id): PlanGroup[] => {
      const group = view.groups.find((candidate) => candidate.id === id)
      if (group === undefined) return []
      return [{ id, words: group.words, risk: group.risk, section: group.section, alreadyGranted: ledger.has(principal, code, id), ...(ledger.isGroupDeclined(principal, code, id) ? { declined: true } : {}) }]
    })
    const grantedInFull = groups.length > 0 && groups.every((group) => group.alreadyGranted)
    return { code, known: groups.length > 0, groups, declined: declined || (visitDeclined && !grantedInFull) }
  }

  /**
   * The daily budget of each metered group among `groups` that the grant records: the one the person set (a number, or no limit), else the one the
   * holder already has, else for a site and an extension the default. An integration's default is no limit, which is read and never written, so
   * its row holds a figure only when the person set one. A site that reaches an integration is held to a figure of its own (`siteCapOf`). A
   * setting that is neither a number nor no limit is the same as none given.
   */
  function budgetsFor (principal: Principal, code: string, groups: readonly string[], set: Readonly<Record<string, DailyBudget>> | undefined): Record<string, DailyBudget> {
    const budgets: Record<string, DailyBudget> = {}
    const base = defaultBudgetOf(principal)
    for (const group of groups) {
      if (standards?.meterOf(code, group) == null) continue
      const given = set !== undefined && Object.hasOwn(set, group) ? set[group] : undefined
      if (isBudgetSetting(given)) budgets[group] = given
      else if (base !== NO_DAILY_LIMIT && ledger.get(principal, code, group)?.dailyBudget === undefined) budgets[group] = base
    }
    return budgets
  }

  /** The code of the module that defines `code`, which is what a count is kept under: every way of asking for the module shares one count. */
  const moduleOf = (code: string): string | undefined => standards?.lookup(code)?.code

  /**
   * The figure of each group among `groups` that the person settled for what a site may use of a metered group through the integrations answering
   * it. Only a site keeps one, only for a group that is not itself metered, and only for a metered group of a code that parses and a module defines:
   * anything else is no figure, so a malformed answer cannot make a row that reads as one the person limited.
   */
  function throughFor (principal: Principal, code: string, groups: readonly string[], given: Readonly<Record<string, ThroughBudget>> | undefined): Record<string, ThroughBudget> {
    const figures: Record<string, ThroughBudget> = {}
    if (given === undefined || parsePrincipal(principal)?.kind !== 'site') return figures
    for (const group of groups) {
      const figure = Object.hasOwn(given, group) ? given[group] : undefined
      if (!isThroughBudget(figure) || standards?.meterOf(code, group) != null || standards?.meterOf(figure.code, figure.group) == null) continue
      const counted = moduleOf(figure.code)
      if (counted !== undefined) figures[group] = { code: counted, group: figure.group, dailyBudget: figure.dailyBudget }
    }
    return figures
  }

  /** Records `answer` for `principal`, the groups of `plan` that are still groups a page may use. Not now ends all asking for the visit. */
  function record (principal: Principal, plan: CodeGrantPlan, answer: CodeGrantAnswer, context: GrantContext): void {
    if (answer.decision === 'not-now') {
      for (const { code } of plan.codes) ledger.declineFor(principal, code)
      ledger.declineVisit(principal)
      return
    }
    for (const { code, groups: left, budgets: set, through } of answer.groups) {
      const offered = plan.codes.find((row) => row.code === code)
      if (offered === undefined) continue
      const allowed = groupsOf(principal, code).filter((group) => left.includes(group) && offered.groups.some((candidate) => candidate.id === group))
      if (allowed.length === 0) continue
      // A number the person set away from the default of the holder's kind is a change they made; the default is the browser's choice and counts
      // for nothing, and so does no limit in an answer, which is only what a question starts from for a holder that has none by default.
      for (const group of allowed) if (set !== undefined && Object.hasOwn(set, group) && isDailyBudget(set[group]) && set[group] !== defaultBudgetOf(principal)) countChange(principal)
      ledger.grant(principal, code, allowed, {
        duration: answer.decision === 'remembered' ? 'remembered' : 'this-time',
        ...(context.askedAtInstall === undefined ? {} : { askedAtInstall: context.askedAtInstall }),
        ...(context.givenUnder === undefined ? {} : { givenUnder: context.givenUnder }),
        budgets: budgetsFor(principal, code, allowed, set),
        through: throughFor(principal, code, allowed, through)
      })
    }
    // An unknown or browser-only code is stored as nothing, so it is declined instead: an Allow on it is asked once per visit, not once per request.
    // A code nothing defines is declined only while that is so: an install that defines it makes the next ask a question, which the person has not answered.
    for (const row of plan.codes) {
      if (row.known) continue
      if (isUndefined(row.code)) ledger.declineWhileUndefined(principal, row.code)
      else ledger.declineFor(principal, row.code)
    }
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

  /** The doors for a site's figure are main's alone and take a site's origin: the figure is kept on the site's own rows, and no other holder has one. */
  function siteOnly (holder: string): Principal {
    const principal = holderOf(holder)
    if (parsePrincipal(principal)?.kind !== 'site') throw fail('internal', 'this door takes the origin of a site')
    return principal
  }

  /** The metered groups `principal` has been granted, one for each module code and group, with the largest budget its grants of the group give, ordered by code and group. */
  function meteredGroups (principal: Principal): ReadonlyArray<Pick<BudgetHolding, 'code' | 'group' | 'unit' | 'budget'>> {
    const held = new Map<string, Pick<BudgetHolding, 'code' | 'group' | 'unit' | 'budget'>>()
    for (const row of ledger.granted(principal)) {
      const unit = standards?.meterOf(row.code, row.group)?.unit
      const counted = moduleOf(row.code)
      if (unit === undefined || counted === undefined) continue
      const key = `${counted}\n${row.group}`
      const own = budgetOfGrant(row)
      const before = held.get(key)?.budget
      held.set(key, { code: counted, group: row.group, unit, budget: before === undefined ? own : largerBudget(own, before) })
    }
    return [...held.values()].sort((a, b) => a.code < b.code ? -1 : a.code > b.code ? 1 : a.group < b.group ? -1 : a.group > b.group ? 1 : 0)
  }

  /** What a site may spend of a holder's metered group: the largest figure its grants give for it, else what a site not asked gets of the holder's budget. A root that is not a site has no grants to give one. */
  function siteCapOf (root: string, counted: string, group: string, budget: DailyBudget): number {
    const figure = parsePrincipal(root)?.kind === 'site' ? ledger.throughBudgetOf(root, counted, group) : undefined
    return figure ?? unaskedShareOf(budget)
  }

  /** The largest budget the grants of `principal` give the metered group `group` of the module `code` and whether the person chose it, or null when it holds none now. */
  function holdingOf (principal: Principal, code: string, group: string): { readonly budget: DailyBudget, readonly chosen: boolean } | null {
    const held = ledger.granted(principal).filter((row) => row.group === group && moduleOf(row.code) === code)
    if (held.length === 0) return null
    const budget = held.map(budgetOfGrant).reduce(largerBudget)
    return { budget, chosen: held.some((row) => budgetOfGrant(row) === budget && isChosenBudget(row)) }
  }

  /** The largest budget the grants of `principal` give the metered group `group` of the module `code`, or null when it holds none now. */
  const budgetOfHolder = (principal: Principal, code: string, group: string): DailyBudget | null => holdingOf(principal, code, group)?.budget ?? null

  /**
   * What each site has used today through an integration against the figure it is held to, from the counts of roots. A root is known by its hash, so
   * it is matched to the sites that hold a grant; one that matches none (a site that was forgotten, a root that is not a site) is held to the share, as
   * `siteCapOf` holds it.
   */
  function throughReadings (): BudgetReading[] {
    const roots = meter.rootsToday().filter(({ principal }) => parsePrincipal(principal)?.kind === 'integration')
    if (roots.length === 0) return []
    const sites = new Map(ledger.sitePrincipals().map((site) => [originHash(site), site]))
    return roots.map((reading): BudgetReading => {
      const holder = budgetOfHolder(reading.principal, reading.code, reading.group)
      const base = { kind: 'site-through-integration' as const, code: reading.code, group: reading.group, used: reading.used, refused: 0 }
      if (holder === null) return { ...base, budget: null }
      const site = sites.get(reading.root)
      const figure = site === undefined ? undefined : ledger.throughBudgetOf(site, reading.code, reading.group)
      return { ...base, budget: figure ?? unaskedShareOf(holder), figure: figure === undefined ? 'unasked' : 'set' }
    })
  }

  /**
   * The figure of a site that `caller`'s refused call reached: its own budget when it is the site, its figure through `served` when it is an integration
   * answering for a site and its own total still has room. An integration's or an extension's own total is theirs, and `undefined` here.
   */
  function spentSite (caller: Principal, counted: string, group: string, served: string | undefined, budget: DailyBudget): SpentBudget | undefined {
    const kind = parsePrincipal(caller)?.kind
    const used = meter.used(caller, counted, group)
    if (served === undefined) {
      return kind === 'site' && typeof budget === 'number' && reachedBudget(used, budget) ? { kind: 'own', site: caller, code: counted, group, budget, used } : undefined
    }
    if (kind !== 'integration' || parsePrincipal(served)?.kind !== 'site' || reachedBudget(used, budget)) return undefined
    const figure = siteCapOf(served, counted, group, budget)
    const usedThrough = meter.usedForRoot(caller, counted, group, served)
    return usedThrough >= figure ? { kind: 'through', site: served, code: counted, group, budget: figure, used: usedThrough } : undefined
  }

  /** What the calls under way may still use, by holder and group and, for a site's call through an integration, by the site: in memory, since a call that ends with the browser is not counted either. */
  const held = new Map<string, number>()
  const heldFor = (key: string): number => held.get(key) ?? 0
  const hold = (key: string, amount: number): void => {
    const left = heldFor(key) + amount
    if (left > 0) held.set(key, left)
    else held.delete(key)
  }

  const budgets: UseBudgets = {
    open (caller, code, group, root): BudgetTicket {
      const kind = parsePrincipal(caller)?.kind
      if (kind !== 'site' && kind !== 'integration' && kind !== 'extension') throw fail('internal', 'only the holder of a grant has a budget')
      const row = ledger.get(caller, code, group)
      const counted = moduleOf(code)
      if (row === undefined || counted === undefined) throw denied()
      const budget = budgetOfGrant(row)
      // A call that serves another origin's chain is held to that origin's figure as well, or one site could spend the day every other site and the person share.
      const served = root === caller ? undefined : root
      // A holder with no limit is never refused for its total, and its calls are counted all the same; a site that reaches it is still held to its figure.
      const total = JSON.stringify([caller, counted, group])
      const rooted = served === undefined ? undefined : JSON.stringify([caller, counted, group, served])
      if (reachedBudget(meter.used(caller, counted, group) + heldFor(total), budget) || (served !== undefined && meter.usedForRoot(caller, counted, group, served) + heldFor(rooted as string) >= siteCapOf(served, counted, group, budget))) {
        meter.refuse(caller, counted, group)
        throw fail('limit', 'the daily budget for this is spent', undefined, BUDGET_REASON)
      }
      let told = false
      let holding = 0
      const holdIt = (amount: number): void => {
        hold(total, amount - holding)
        if (rooted !== undefined) hold(rooted, amount - holding)
        holding = amount
      }
      return {
        hold (amount) { if (!told) holdIt(amount) },
        release () { holdIt(0) },
        count (amount) {
          if (told) return
          holdIt(0)
          told = true
          meter.add(caller, counted, group, amount, served)
        }
      }
    },
    spent (caller, code, group, root) {
      const row = ledger.get(caller, code, group)
      const counted = moduleOf(code)
      if (row === undefined || counted === undefined) return undefined
      return spentSite(caller, counted, group, root === caller ? undefined : root, budgetOfGrant(row))
    },
    unrefuse (caller, code, group) {
      const counted = moduleOf(code)
      if (counted !== undefined) meter.unrefuse(caller, counted, group)
    },
    readings () {
      const own = meter.today().flatMap((reading): BudgetReading[] => {
        const kind = parsePrincipal(reading.principal)?.kind
        if (kind !== 'site' && kind !== 'integration' && kind !== 'extension') return []
        const holding = holdingOf(reading.principal, reading.code, reading.group)
        return [{ kind, code: reading.code, group: reading.group, used: reading.used, budget: holding?.budget ?? null, refused: reading.refused, ...(holding === null ? {} : { figure: holding.chosen ? 'set' as const : 'unasked' as const }) }]
      })
      return [...own, ...throughReadings()]
    },
    holdings (holder) {
      const principal = holderOf(holder)
      return meteredGroups(principal).map((held): BudgetHolding => ({ ...held, used: meter.used(principal, held.code, held.group), refused: meter.refused(principal, held.code, held.group) }))
    },
    through (site, integration) {
      const root = siteOnly(site)
      const caller = integrationOnly(integration)
      return meteredGroups(caller).map(({ code, group, unit, budget }): BudgetThrough => ({
        code,
        group,
        unit,
        used: meter.usedForRoot(caller, code, group, root),
        budget: siteCapOf(root, code, group, budget),
        set: ledger.throughBudgetOf(root, code, group) !== undefined,
        holderBudget: budget
      }))
    },
    changeThrough (site, code, group, dailyBudget) {
      if (!isDailyBudget(dailyBudget)) throw fail('invalid', 'not a daily budget')
      const principal = siteOnly(site)
      const counted = moduleOf(code)
      if (counted === undefined || counted !== code || standards?.meterOf(code, group) == null) return false
      let changedAny = false
      for (const row of ledger.granted(principal)) {
        // A metered group has a budget of its own and keeps no figure for another, and a row no module defines answers nothing.
        if (moduleOf(row.code) === undefined || standards?.meterOf(row.code, row.group) != null) continue
        if (ledger.setThroughBudget(principal, row.code, row.group, { code: counted, group, dailyBudget })) changedAny = true
      }
      if (changedAny) countChange(principal)
      return changedAny
    },
    change (holder, code, group, dailyBudget) {
      if (!isBudgetSetting(dailyBudget)) throw fail('invalid', 'not a daily budget')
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
    revokePrincipal: (principal, code, group) => ledger.revoke(integrationOnly(principal), code, group),
    grantedPrincipal: (principal) => ledger.grantedKnown(integrationOnly(principal)),
    // A group the ledger holds again is left as it is, its duration and its figure: it was given since the take, and putting back would promote a grant given this time and loosen a tighter figure.
    restorePrincipal: (principal, code, groups, budgets) => { const own = integrationOnly(principal); const absent = groups.filter((group) => !ledger.has(own, code, group)); if (absent.length > 0) ledger.grant(own, code, absent, { duration: 'remembered', askedAtInstall: true, budgets: Object.fromEntries(Object.entries(budgets).filter(([group]) => absent.includes(group))) }) },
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

    checkResult: (code, fn, value) => standards?.checkResult(code, fn, value).ok === true,

    standardOff: (code) => turnedOff(code),

    requireStandardOn (code) {
      if (!turnedOff(code)) return
      noteRefused(code)
      throw fail('unavailable', STANDARD_OFF_WORDS)
    }
  }

  function handleOf (principal: Principal, code: string, { provided, groups }: { readonly provided: boolean, readonly groups?: readonly string[] }): CodeHandleSpec | null {
    if (standards === undefined) return null
    if (turnedOff(code)) {
      noteRefused(code)
      return null
    }
    if (!provided) return null
    const granted = pageGroups(principal, code, groups).filter((group) => ledger.has(principal, code, group))
    if (granted.length === 0) return null
    const functions = standards.functionsFor(code, granted)
    if (functions.length === 0) return null
    const module = standards.lookup(code)
    const streams = module === null ? [] : streamingFunctions(module, granted).filter((name) => functions.includes(name))
    const unbounded = module === null ? [] : functions.filter((name) => !streams.includes(name) && module.functions[name]?.deadlineMs === undefined)
    return {
      code,
      functions,
      ...(streams.length === 0 ? {} : { streams }),
      ...(unbounded.length === 0 ? {} : { noDeadline: unbounded })
    }
  }

  function authorizeAs (principal: Principal, code: string, fn: string, args: readonly unknown[], chainRoot: string | undefined): UseAuthorization {
    if (standards === undefined) throw fail('unavailable', 'this browser holds no standards')
    const spec = standards.lookup(code)?.functions
    const group = spec !== undefined && Object.hasOwn(spec, fn) ? spec[fn]?.group : undefined
    // A caller that holds the grant is told why it waits; any other is denied as it always was. The switch is the person's choice and not a secret: a site can still tell an installed
    // standard that is off from a code no module defines, because `planCode` reads the first as declined at once and asks about the second.
    if (group !== undefined && ledger.has(principal, code, group)) methods.requireStandardOn(code)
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
    return {
      caller: principal,
      code,
      fn,
      deadlineAt: topLevel(principal, now(), spec?.[fn]?.deadlineMs).deadlineAt,
      stillGranted: () => ledger.has(principal, code, group) && !turnedOff(code),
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
  }
  return methods
}
