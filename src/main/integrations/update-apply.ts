// Moves the installed integrations of one site to the version the person accepted: every one of them at once, on one bundle,
// because the site's integrations share it. The new files are fetched beside the pinned ones and checked first (an integration that
// runs as a page is tested over the new files pinned for the purpose, the hosts of the site stopped before); the hosts stop; only
// then is anything written, in the order that leaves the least to mend if a step fails: standards, the bundle, records, the
// registry's rows, and the code grants last. A step that fails puts the standards and the records back. The files it replaces stay
// on disk while the records name them, so a step that fails after the pin puts them back and the records still find what they name. Runs inside the install's turn, never asks.
import type { BrokerUseMethods, BudgetHolding } from '../../broker/use-contracts.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { GrantedUse, IntegrationGrant, IntegrationGrantItem } from '../../integrations/grant-record.js'
import type { Integration } from '../../contracts/index.js'
import { BROWSER_CALLS_GRANT_ID } from '../../standards/risk-table.js'
import { updateDeclaration } from '../../integrations/registry-edit.js'
import { ownRowsOf } from './listed-origins.js'
import type { ListedNames } from './listed-origins.js'
import type { RegistryEdit } from '../../integrations/registry-edit.js'
import { BROWSER_SCOPE, isPackagePage, isPageKey, keysOf, scopeOfKey, type IntegrationEntry } from '../../integrations/registry-model.js'
import type { ConformanceReport } from '../../standards/conformance.js'
import type { StandardModule } from '../../standards/module-format.js'
import type { LiveRegistry } from '../standards/live-registry.js'
import { answerOf, offered } from './code-grant-plan.js'
import type { PlannedGrant, Refusal } from './install-plan.js'
import type { ItemAnswer } from './install-prompt.js'
import type { FetchedBundle, IntegrationBundles } from './integration-bundles.js'
import type { IntegrationsService } from './integrations-service.js'
import { movesKeptBundle } from './kept-bundle.js'
import { reportLeftOff } from './left-off-uses.js'
import type { LeftOffUse } from './left-off-uses.js'
import type { HeldAddresses } from '../wallet/crypto-address-check.js'
import { checkAll } from './item-run-checks.js'
import type { CheckDeps, Checked } from './item-run-checks.js'
import { refusedCodesNow, refusedNow } from './rules-at-write.js'
import { heldSchemes, readSystemApps } from './scheme-holder.js'
import type { SystemApp } from './scheme-holder.js'
import { withAskEachTime } from './link-scheme-rows.js'
import { addressUnchecked, bundleUnavailable, fileMissing, filesChanged, inUpdate, keptOtherBundle, moduleInvalid } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'
import { createUpdatePin } from './update-pin.js'
import type { UpdatePin } from './update-pin.js'
import { GATEWAYS_GRANT_ID } from './gateway-words.js'
import { keptInRecord } from './planned-grants.js'
import { acceptedKinds, moveAtUpdate } from './principal-grants.js'
import type { PrincipalBroker } from './principal-grants.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { applyReconciled, leftOutWords, readHeldBudgets, reconcile, refusedLeftWords } from './update-put-back.js'
import type { Reconciled } from './update-put-back.js'
import { filesNeededBy } from './update-plan.js'
import type { UpdateItem, UpdatePlan } from './update-plan.js'

export interface ApplyDeps extends CheckDeps {
  readonly integrations: IntegrationsService
  readonly bundles: IntegrationBundles
  readonly registry: Pick<LiveRegistry, 'install' | 'uninstall' | 'hold'>
  readonly use: Pick<BrokerUseMethods, 'grantPrincipal' | 'grantedPrincipal' | 'revokePrincipal' | 'restorePrincipal' | 'forgetPrincipal' | 'forgetCodeEverywhere' | 'budgets'>
  /** The grant ledger the capability kinds of an integration are held in, under its principal. */
  readonly broker: PrincipalBroker
  readonly now: () => number
  /** Stops the host of an integration and keeps what its session stored, or, `end`, clears the session as well. Both resolve once the process has left. */
  readonly hosts: { readonly sleep: (principal: Principal) => Promise<void>, readonly end: (principal: Principal) => Promise<void> }
  /** Starts again the hosts that run in the background. Never rejects. */
  readonly relaunch: () => Promise<void>
  /** The address each connected site has under the Crypto of a row that answers its coin now. An update of its files that would change one, or that cannot be compared, is refused before anything is written. */
  readonly addressesHeld?: ((row: IntegrationEntry) => Promise<HeldAddresses>) | undefined
  /** The program the system hands a scheme's links to; a protocol row an update adds for a scheme it names, or one the person has the browser ask about each time, starts idle, as an install's does. */
  readonly systemApp?: SystemApp
  /** What pairs a package name with the origin the build lists for it: a scheme the update adds to such a package joins after the browser's own claims and ahead of a person's (`ownRowsOf`). Absent, only a built-in row is the browser's own. */
  readonly packageNames?: ListedNames
}

/** The rules of the moment of the write refuse what the person answered: thrown inside the write so everything written is put back, and the update is refused in these words. */
class RefusedAtWrite extends Error {
  constructor (readonly refusal: Refusal) {
    super(refusal.words)
  }
}

export type ApplyResult =
  | { readonly ok: true, readonly bundleHash: string | undefined }
  | { readonly ok: false, readonly refusal: Refusal | RunRefusal }

const failed = (words: string): ApplyResult => ({ ok: false, refusal: { code: 'not-saved', words } })

function mergedGrants (held: readonly IntegrationGrantItem[], given: readonly IntegrationGrantItem[]): readonly IntegrationGrantItem[] {
  return [...held.filter((grant) => !given.some((answer) => answer.id === grant.id)), ...given]
}

function mergedUses (held: readonly GrantedUse[], given: readonly GrantedUse[]): readonly GrantedUse[] {
  const codes = new Set([...held, ...given].map((use) => use.code))
  return [...codes].map((code) => ({ code, groups: [...new Set([...(held.find((use) => use.code === code)?.groups ?? []), ...(given.find((use) => use.code === code)?.groups ?? [])])] }))
}

/** A `name-gateways` row stays only while the offered declaration still lists gateways: a row for hosts it no longer lists would be a grant the person cannot explain. */
export function withoutDroppedGateways (grants: readonly IntegrationGrantItem[], declaration: Integration): readonly IntegrationGrantItem[] {
  return declaration.type === 'name-resolution' && (declaration.gateways ?? []).length > 0 ? grants : grants.filter((grant) => grant.id !== GATEWAYS_GRANT_ID)
}

/** A `browser-calls` row stays only while the offered declaration still provides a code only the browser calls: a row for an answer the node no longer gives would be a grant the person cannot explain. */
export function withoutDroppedBrowserCalls (grants: readonly IntegrationGrantItem[], offered: readonly PlannedGrant[]): readonly IntegrationGrantItem[] {
  return offered.some((grant) => grant.id === BROWSER_CALLS_GRANT_ID) ? grants : grants.filter((grant) => grant.id !== BROWSER_CALLS_GRANT_ID)
}

/** The record of what the person accepted, after the update: what they said yes to now added to what they had, or, for another type, replacing it. */
function recordAfter (held: IntegrationGrant, item: UpdateItem, given: ItemAnswer | undefined, bundleHash: string | undefined, at: number, report: ConformanceReport | undefined, pins: Readonly<Record<string, string>> | undefined, version: string): IntegrationGrant {
  const withBundle = bundleHash === undefined ? held : { ...held, bundleHash }
  const next = item.next
  if (next === undefined) return withBundle
  const typeChanged = item.kind === 'type-changed'
  const { conformance: _kept, listPins: _pins, ...rest } = withBundle
  const base = typeChanged ? rest : withBundle
  return {
    ...base,
    type: next.declaration.type,
    scope: next.declaration.type === 'tunnel' ? scopeOfKey(next.entries[0]?.key ?? BROWSER_SCOPE) : BROWSER_SCOPE,
    declarationHash: next.declarationHash,
    version,
    // What the ledger holds for a kind, and the row that asks again for a declaration that holds keys, are not the record's.
    grants: typeChanged ? keptInRecord(given?.grants ?? []) : withoutDroppedGateways(withoutDroppedBrowserCalls(mergedGrants(held.grants, keptInRecord(given?.grants ?? [])), next.grants), next.declaration),
    // A use the new declaration leaves off or no longer lists is not held, whatever the record held of it before.
    uses: (typeChanged ? given?.uses ?? [] : mergedUses(held.uses, given?.uses ?? [])).filter((use) => !next.leftOff.some((left) => left.code === use.code) && (next.declaration.uses ?? []).some((listed) => listed.code === use.code)),
    providerOverrides: typeChanged ? {} : held.providerOverrides,
    ...(report === undefined ? {} : { conformance: { ...report, at } }),
    ...(pins === undefined ? {} : { listPins: pins })
  }
}

/** Takes from the broker the groups `held` records of each use `leftOff` names (left off, or dropped): they go from it as they go from the record, and the answer given is only for the uses that stay. */
function revokeLeftOff (use: Pick<BrokerUseMethods, 'revokePrincipal'>, principal: Principal, held: IntegrationGrant | undefined, leftOff: readonly Pick<LeftOffUse, 'code'>[]): void {
  for (const left of leftOff) for (const group of held?.uses.find((each) => each.code === left.code)?.groups ?? []) use.revokePrincipal(principal, left.code, group)
}

/** The uses the record holds that the offered declaration no longer lists: they go with the version that dropped them. */
function droppedUses (held: IntegrationGrant | undefined, item: UpdateItem): readonly GrantedUse[] {
  const next = item.next?.declaration
  return next === undefined ? [] : (held?.uses ?? []).filter((use) => !(next.uses ?? []).some((listed) => listed.code === use.code))
}

/** The code of a standard the integration defined that the new declaration no longer defines under that code, or undefined. */
function retiredCode (item: UpdateItem): string | undefined {
  const old = item.installed
  if (old.type !== 'standard' || item.next === undefined) return undefined
  const next = item.next.declaration
  return next.type === 'standard' && next.code === old.code ? undefined : old.code
}

interface HostStopper {
  /** The words of what did not stop, or undefined once every host has. Every host sleeps, its session kept. */
  readonly stop: () => Promise<string | undefined>
  /** Stops each host again, ending the ones of another type so that their session is cleared, once every check has passed. */
  readonly stopForGood: () => Promise<string | undefined>
  /** The words of the host that did not stop, if one did not. */
  readonly failure: () => string | undefined
  /** Whether a host was asked to stop, so that the ones that run in the background are started again when the update does not go on. */
  readonly touched: () => boolean
}

/** Stops the host of each integration being moved, once each. Before the checks they only sleep; a host of an integration of another type ends, and its session is cleared, only once the update is going on. */
function hostStopper (deps: ApplyDeps, origin: string, items: readonly UpdateItem[]): HostStopper {
  const stopped = new Set<string>()
  let touched = false
  let failure: string | undefined
  const stopEach = async (end: boolean): Promise<string | undefined> => {
    for (const item of items) {
      const done = end && item.kind === 'type-changed' ? `end:${item.id}` : item.id
      if (stopped.has(done)) continue
      touched = true
      try {
        await (end && item.kind === 'type-changed' ? deps.hosts.end(item.principal) : deps.hosts.sleep(item.principal))
        stopped.add(done)
      } catch (error) {
        console.warn(`[integrations] the host of ${item.principal} did not stop, so ${origin} is not updated: ${String(error)}`)
        failure = `${item.next?.declaration.name ?? item.installed.name} is still running, so it was not updated.`
        return failure
      }
    }
    return undefined
  }
  return {
    stop: async () => await stopEach(false),
    stopForGood: async () => await stopEach(true),
    failure: () => failure,
    touched: () => touched
  }
}

/** The addresses the connected sites have under each Crypto of `items` that answers its coin, asked of the copy in place while it still runs; the refusal when one cannot be compared now. */
async function addressesBefore (deps: ApplyDeps, items: readonly UpdateItem[]): Promise<{ readonly held: NonNullable<CheckDeps['heldAddresses']> } | { readonly refusal: RunRefusal }> {
  const held = new Map<string, (code: string) => HeldAddresses['addresses']>()
  if (deps.addressesHeld === undefined) return { held }
  for (const { next, principal } of items) {
    if (next?.declaration.type !== 'crypto') continue
    const byCode = new Map<string, HeldAddresses['addresses']>()
    for (const row of deps.integrations.entries()) {
      if (row.principal !== principal || row.type !== 'crypto' || row.state !== 'on') continue
      const { addresses, unchecked } = await deps.addressesHeld(row)
      if (unchecked?.[0] !== undefined) return { refusal: addressUnchecked(next.declaration.name, unchecked[0]) }
      byCode.set(row.key, addresses)
    }
    held.set(next.id, (code) => byCode.get(code) ?? [])
  }
  return { held }
}

/**
 * Moves every installed integration of `update.origin` to the offered version. `answers` is what the person agreed to, by
 * integration. Nothing is written until the files are fetched, every integration is checked on them and every host has stopped; an
 * update that does not complete leaves the files pinned as they were and starts the hosts again.
 */
export async function applyUpdate (deps: ApplyDeps, update: UpdatePlan, answers: ReadonlyMap<string, ItemAnswer>, hintedUrl: string, signal?: AbortSignal): Promise<ApplyResult> {
  const { origin, offered: plan, items } = update
  const needed = filesNeededBy(items)
  const fetched = needed.length === 0 ? undefined : await deps.bundles.stage(plan.read, hintedUrl, signal)
  if (fetched !== undefined && !fetched.ok) return { ok: false, refusal: bundleUnavailable(origin, fetched.reason) }
  const staged: FetchedBundle | undefined = fetched
  const hosts = hostStopper(deps, origin, items)
  const pin = staged === undefined ? undefined : createUpdatePin(deps.bundles, origin, staged, hosts.stop)
  let completed = false
  try {
    const result = await attempt(deps, update, answers, { staged, needed, hosts, pin, signal })
    completed = result.ok
    return result
  } finally {
    if (!completed) {
      await pin?.rollback()
      if (hosts.touched()) await deps.relaunch().catch((error: unknown) => { console.error('[integrations] starting the background hosts again failed:', error) })
    }
    if (staged !== undefined && pin?.pinned() !== true) await staged.discard()
  }
}

interface Attempt {
  readonly staged: FetchedBundle | undefined
  /** The files of the site the moving integrations run from. */
  readonly needed: readonly string[]
  readonly hosts: HostStopper
  readonly pin: UpdatePin | undefined
  readonly signal: AbortSignal | undefined
}

async function attempt (deps: ApplyDeps, update: UpdatePlan, answers: ReadonlyMap<string, ItemAnswer>, { staged, needed, hosts, pin, signal }: Attempt): Promise<ApplyResult> {
  const { origin, offered: plan, items } = update
  const missing = staged === undefined ? undefined : needed.find((path) => !deps.bundles.hasFetched(staged, path))
  if (missing !== undefined) return { ok: false, refusal: fileMissing(origin, missing) }
  // The files read for the question about the code that holds keys are the ones pinned: a name or a folder that moved since offers other code than the person was asked about.
  if (staged !== undefined && update.files !== undefined && staged.tree.root !== update.files.root) return { ok: false, refusal: filesChanged(origin) }
  // A record this build cannot read that runs from the files now pinned would find other files under it after the update.
  const moved = staged === undefined ? undefined : await movesKeptBundle(deps, origin, staged.tree.root)
  if (moved !== undefined) return { ok: false, refusal: keptOtherBundle(origin, moved) }
  const moving = items.flatMap((item) => item.next === undefined ? [] : [item.next])
  // Before the hosts stop: the copy in place is the one that says what the addresses are.
  const before = await addressesBefore(deps, items)
  if ('refusal' in before) return { ok: false, refusal: inUpdate(before.refusal) }
  const checked = await checkAll({ ...deps, heldAddresses: before.held }, plan, moving, staged, pin)
  // A host that would not stop is what kept a page integration from being tested, whatever the refusal says.
  const running = hosts.failure()
  if ('refusal' in checked) return running === undefined ? { ok: false, refusal: inUpdate(checked.refusal) } : failed(running)
  if (signal?.aborted === true) return failed('The update was withdrawn, so nothing was updated.')
  const stillRunning = await hosts.stop() ?? await hosts.stopForGood()
  if (stillRunning !== undefined) return failed(stillRunning)
  return await write(deps, update, answers, pin, checked)
}

/** The module the registry held under each code the update replaces or retires, so that a step that fails puts them back. */
function heldStandards (deps: ApplyDeps, codes: readonly string[]): ReadonlyMap<string, StandardModule | null> {
  return new Map(codes.map((code) => [code, deps.standards.view.lookup(code)]))
}

/** What a failed update must put back: the records as they were, each item whose principal's code grants it changed, and what it needs to put the ledger back as it stood. */
interface Touched {
  /** Set once the write of the new records is made: a write that threw changed nothing, so there is nothing to put back, and nothing to stop if the put-back cannot be written either. */
  before: readonly IntegrationGrant[] | undefined
  readonly written: UpdateItem[]
  /** The daily limits the ledger held, read before anything was changed (a standard put in its place changes what is metered): a put-back gives each metered group the figure its row held. */
  limits: ReadonlyMap<Principal, readonly BudgetHolding[] | undefined>
  /** Why the registry could not keep the rows as they were, when it could not. */
  rowsStayed: string | undefined
}

/** What the ledger and the record of one item's principal come to when `listed` is what the record lists: judged as the install of the declaration being put back would be now. Undefined when the ledger cannot be read. */
function planBack (deps: ApplyDeps, item: UpdateItem, listed: readonly GrantedUse[], limits: readonly BudgetHolding[] | undefined): Reconciled | undefined {
  try {
    return reconcile(listed, deps.use.grantedPrincipal(item.principal), limits, deps.standards, refusedCodesNow(item.installed, deps.standards))
  } catch (error) {
    console.warn(`[integrations] the code grants of ${item.principal} could not be read, so what an undone update changed in them is not judged: ${String(error)}`)
    return undefined
  }
}

/**
 * Puts each principal in `written` back to exactly the uses its stored record lists, after the records were put back or could not be, and never forgets the principal: a row the ledger still holds is not touched, so the daily budget the person set and the figures
 * it carries stay. A group the record does not list is taken away, as the off switch does; a group it lists that the ledger lacks is given again with the figure its row held (`limits`, read before the update), except a metered one whose figure is not known: it
 * stays off and the log names it, since a group given back with none would read as no limit. A use the rules refuse now is neither held nor listed. Answers the groups it could not give back.
 */
function putCodeGrantsBack (deps: ApplyDeps, written: readonly UpdateItem[], limits: ReadonlyMap<Principal, readonly BudgetHolding[] | undefined>, said: Set<string>): { readonly left: readonly string[] } {
  const left: string[] = []
  for (const item of written) {
    const { principal } = item
    const plan = planBack(deps, item, deps.integrations.grants.get(principal)?.uses ?? [], limits.get(principal))
    if (plan === undefined) continue
    left.push(...plan.left)
    saysStaysOff(principal, plan.left, said)
    applyReconciled(deps.use, principal, plan)
  }
  return { left }
}

/** Says to the log, once for each group, that a metered group a record lists stays off for `principal`: the figure its row held is not known, and a group given back with none would be unlimited. */
function saysStaysOff (principal: Principal, groups: readonly string[], said: Set<string>): void {
  for (const group of groups) {
    if (said.has(`${principal} ${group}`)) continue
    said.add(`${principal} ${group}`)
    console.warn(`[integrations] the group ${group} stays off for ${principal}: its record lists it, but the daily limit its row held could not be read, and a group given back with none would be unlimited`)
  }
}

async function write (deps: ApplyDeps, update: UpdatePlan, answers: ReadonlyMap<string, ItemAnswer>, pin: UpdatePin | undefined, checked: Checked): Promise<ApplyResult> {
  const { origin, items } = update
  const installer = { official: false, host: origin }
  const retired = items.flatMap((item) => retiredCode(item) ?? [])
  const held = heldStandards(deps, [...retired, ...[...checked.modules.values()].map((module) => module.code)])
  const touched: Touched = { before: undefined, written: [], limits: new Map(), rowsStayed: undefined }
  // Once: the put-back of the code grants needs the standards as they were, and a second call must not install them again.
  let standardsBack = false
  const putStandardsBack = (): void => {
    if (standardsBack) return
    standardsBack = true
    for (const [code, module] of held) {
      try {
        if (module === null) deps.registry.uninstall(code, installer)
        else deps.registry.install(module, installer, { replace: true })
      } catch (error) {
        console.warn(`[integrations] the standard ${code} was not put back: ${String(error)}`)
      }
    }
  }
  /** Puts the standards, the records and the code grants back, and answers what a refusal adds for the groups it could not give back and the rows it could not restore. */
  const undo = (): string => {
    putStandardsBack()
    const earlier = touched.before
    if (earlier === undefined) return ''
    // The standards went back first: what a put-back meters, and what it is judged against, is what the grants were given under, never what the update installed. The record each integration
    // is put back to leaves out the groups the ledger is not given back (a use the rules refuse now, a metered group whose daily limit is unknown), so that the entry never shows on a group the ledger lacks.
    const plans = new Map(touched.written.map((item) => [item.principal, planBack(deps, item, earlier.find((record) => record.principal === item.principal)?.uses ?? [], touched.limits.get(item.principal))] as const))
    const said = new Set<string>()
    for (const [principal, plan] of plans) saysStaysOff(principal, plan?.left ?? [], said)
    // Rows that kept the update's declaration over records that went back would start a host from the new declaration over the old files: the records of the integrations the rows moved wait for the person instead, and no host starts.
    const moved = new Set(update.items.flatMap((item) => item.next === undefined || item.kind === 'same' ? [] : [item.principal]))
    const stoppedAt = deps.now()
    const records = earlier.map((record) => {
      const plan = plans.get(record.principal)
      const back = plan === undefined ? record : { ...record, uses: plan.uses }
      return touched.rowsStayed === undefined || !moved.has(record.principal) ? back : { ...back, stopped: { reason: 'update-undone' as const, at: stoppedAt } }
    })
    try {
      deps.integrations.grants.putAll(records)
    } catch (error) {
      // The records still hold what the update wrote while the ledger, the standards and the files went back (and the rows too, unless they were put back): nothing may run from that, so each stops in memory, and no write of its record ends that stop; removing the integration does.
      console.warn(`[integrations] the records of ${origin} were not put back, so their integrations are stopped (${String(earlier.length)} of them): ${String(error)}`)
      for (const record of earlier) deps.integrations.grants.forceStopped(record.principal, 'update-undone')
      noteProblem({ area: 'integration', summary: 'An update that failed could not put the earlier records of an integration back, so the integration is stopped until it is removed and added again.', code: 'update-records-not-put-back', detail: `${String(earlier.length)} record(s)` })
    }
    // Whichever records the store holds now, the broker holds what they list and no more: the record, the entry and the broker agree.
    const told = putCodeGrantsBack(deps, touched.written, touched.limits, said)
    const notPutBack = [...new Set([...told.left, ...[...plans.values()].flatMap((plan) => plan?.left ?? [])])]
    const refusedLeft = new Map<string, number>()
    for (const plan of plans.values()) for (const [code, count] of plan?.refusedLeft ?? []) refusedLeft.set(code, (refusedLeft.get(code) ?? 0) + count)
    if (refusedLeft.size > 0) console.warn(refusedLeftWords(refusedLeft))
    return `${leftOutWords(notPutBack)}${touched.rowsStayed === undefined ? '' : ' The earlier rows could not be put back, so the list may show the version that was not installed, and these integrations stay off. Remove them and add them again.'}`
  }
  const unsaved = (): ApplyResult => failed('Orivon could not save the change, so the integrations were not updated.')
  let result: ApplyResult
  // Held until the update is final, taken back included: the rules are held to again for good only then, so what a change that is taken back made the pass at once take from another integration is given back.
  const release = deps.registry.hold()
  try {
    result = await commit(deps, update, answers, pin, checked, retired, touched)
  } catch (error) {
    console.warn(`[integrations] an update of ${origin} stopped: ${String(error)}`)
    result = unsaved()
  }
  try {
    if (!result.ok) {
      const left = undo()
      if (left !== '') result = { ok: false, refusal: { ...result.refusal, words: `${result.refusal.words}${left}` } }
    }
  } finally {
    release()
  }
  return result
}

async function commit (deps: ApplyDeps, update: UpdatePlan, answers: ReadonlyMap<string, ItemAnswer>, pin: UpdatePin | undefined, checked: Checked, retired: readonly string[], touched: Touched): Promise<ApplyResult> {
  const { origin, items } = update
  const installer = { official: false, host: origin }
  // The daily limits the ledger holds, read before anything is changed (a standard put in its place changes what is metered): a put-back gives each metered group the figure its row held.
  touched.limits = new Map(items.map((item) => [item.principal, readHeldBudgets(deps.use, item.principal)] as const))
  // Read before anything is changed: the system may take a moment to say, and the registry's change must not wait for it.
  const apps = await readSystemApps(deps.systemApp, items.flatMap((item) => {
    const declaration = item.next?.declaration
    return declaration?.type === 'protocol' ? declaration.schemes : []
  }))
  // The codes whose grants go once the update is saved: a standard that is gone, and one whose groups changed meaning.
  const forgotten = new Set(retired)
  for (const code of retired) deps.registry.uninstall(code, installer)
  for (const item of items) {
    const module = checked.modules.get(item.id)
    if (module === undefined) continue
    const installed = deps.registry.install(module, installer, { replace: true })
    if (!installed.ok) return { ok: false, refusal: moduleInvalid(item.next?.files[0] ?? module.code, installed.errors[0] ?? 'it cannot be updated') }
    // A group whose meaning changed takes every grant on the code away: they were given for what it meant before.
    if (installed.redefined.length > 0) forgotten.add(module.code)
  }
  let bundleHash: string | undefined
  if (pin !== undefined) {
    const pinned = await pin.ensure()
    if (!pinned.ok) return { ok: false, refusal: bundleUnavailable(origin, pinned.reason) }
    bundleHash = pinned.bundleHash
  }
  const at = deps.now()
  // Every record is built first and kept in one write, so the origin's records switch together or not at all.
  const before: IntegrationGrant[] = []
  const after: IntegrationGrant[] = []
  for (const item of items) {
    const held = deps.integrations.grants.get(item.principal)
    if (held === undefined) continue
    before.push(held)
    after.push(recordAfter(held, item, answers.get(item.id), bundleHash, at, checked.reports.get(item.id), checked.lists.get(item.id), update.offered.read.manifest.version))
  }
  // Kept only once the write is made: a write that threw changed nothing, so there is nothing to put back, and nothing to stop if the put-back cannot be written either.
  deps.integrations.grants.putAll(after)
  touched.before = before
  let rowsBefore: Parameters<Parameters<IntegrationsService['change']>[0]>[0] | undefined
  const changed = deps.integrations.change((rows) => {
    rowsBefore ??= rows
    let edit: RegistryEdit = { ok: true, entries: rows }
    for (const item of items) {
      if (!edit.ok) break
      if (item.next === undefined) continue
      const { declaration, declarationHash } = item.next
      // Whether a dashboard is its package's page is decided by the manifest the update moves to, as an install decides it: adding `package.gui` marks it, dropping it unmarks it.
      const page = isPackagePage(declaration, update.offered.read.manifest.package?.gui)
      // A declaration as accepted moves nothing, except a dashboard whose page mark the manifest changes.
      if (item.kind === 'same' && !(declaration.type === 'dashboard' && edit.entries.some((entry) => entry.id === item.id && isPageKey(entry.key) !== page))) continue
      if (item.kind === 'type-changed' && declaration.type === 'link-scheme') {
        for (const key of keysOf(declaration)) {
          if (edit.ok) edit = withAskEachTime(edit.entries, key)
        }
        if (!edit.ok) break
      }
      const idleKeys = declaration.type === 'protocol' ? heldSchemes(edit.entries, declaration.schemes, apps) : []
      edit = updateDeclaration(edit.entries, item.id, { origin, declaration, declarationHash, installedAt: at, idleKeys, page }, ownRowsOf(deps.packageNames))
    }
    return edit
  })
  if (!changed.ok) return failed('Orivon could not save the change, so the integrations were not updated.')
  // The change is saved: what the person accepted is written to the ledger now, so a change that failed had nothing to undo there.
  const written = touched.written
  const putBack: Array<() => Promise<void>> = []
  try {
    for (const item of items) {
      const given = answers.get(item.id)
      const record = after.find((candidate) => candidate.principal === item.principal)
      if (record === undefined) continue
      // The rules as they stand now, not as the plan read them: a standard that arrived between the plan and the write may refuse a use the plan allowed, and nothing judges what is written after it.
      // Every item that moves is judged, one nobody was asked about as well: its declaration is written to the record and the rows, and its groups stay live, whatever the person said.
      const refusal = item.next !== undefined ? refusedNow(item.next.declaration, deps.standards, item.next.leftOff)[0] : undefined
      if (refusal !== undefined) throw new RefusedAtWrite(refusal)
      written.push(item)
      if (item.kind === 'type-changed') deps.use.forgetPrincipal(item.principal)
      const earlierRecord = before.find((candidate) => candidate.principal === item.principal)
      revokeLeftOff(deps.use, item.principal, earlierRecord, [...(item.next?.leftOff ?? []), ...droppedUses(earlierRecord, item)])
      if (given !== undefined && item.next !== undefined) deps.use.grantPrincipal(item.principal, offered(item.uses, origin), answerOf(given), { askedAtInstall: true })
      // The capability kinds: the new declaration is registered only now, after the answer, and a kind asked about again is granted as it was accepted.
      if (item.next !== undefined) {
        putBack.push(await moveAtUpdate(deps.broker, {
          principal: item.principal,
          installed: item.installed,
          installedVersion: before.find((candidate) => candidate.principal === item.principal)?.version ?? '0.0.0',
          next: item.next.declaration,
          version: record.version ?? '0.0.0',
          typeChanged: item.kind === 'type-changed',
          asked: item.widening?.capabilities ?? [],
          accepted: acceptedKinds(item.next.declaration, given?.grants ?? [])
        }))
      }
    }
    for (const code of forgotten) deps.use.forgetCodeEverywhere(code)
  } catch (error) {
    const refused = error instanceof RefusedAtWrite ? error : undefined
    console.warn(`[integrations] the grants of ${origin} were not written, so the update is undone: ${String(error)}`)
    for (const restore of putBack.reverse()) await restore().catch((restoring: unknown) => { console.warn(`[integrations] the capability grants of ${origin} were not put back: ${String(restoring)}`) })
    // The rows go back to what they were. The code grants of each principal the ledger was changed for are put back by the undo, from the record as the store holds it by then.
    // A change the registry could not keep leaves the rows as the update wrote them: the person is told, and the report says it, so what the list shows is never taken for the version that stayed.
    if (rowsBefore !== undefined) {
      const earlier = rowsBefore
      const back = deps.integrations.change(() => ({ ok: true, entries: earlier }))
      if (!back.ok) {
        touched.rowsStayed = back.reason
        console.warn(`[integrations] the rows of ${origin} were not put back, so they still show the update that was undone: ${back.reason}`)
        noteProblem({ area: 'integration', summary: 'An update that failed could not put the earlier rows of an integration back, so the list may show the version that was not installed, and the integration is stopped.', code: 'update-rows-not-put-back', detail: `reason ${back.reason}` })
      }
    }
    return refused === undefined ? failed('Orivon could not save the change, so the integrations were not updated.') : { ok: false, refusal: refused.refusal }
  }
  for (const item of written) if (item.next !== undefined) reportLeftOff(item.principal, item.next.declaration.type, item.next.leftOff)
  // No record names the files that were replaced now.
  await deps.bundles.prune(origin).catch((error: unknown) => { console.warn(`[integrations] the earlier files of ${origin} were not cleared: ${String(error)}`) })
  deps.relaunch().catch((error: unknown) => { console.error('[integrations] starting the background hosts again failed:', error) })
  return { ok: true, bundleHash }
}
