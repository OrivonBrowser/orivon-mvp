// Moves the installed integrations of one site to the version the person accepted: every one of them at once, on one bundle,
// because the site's integrations share it. The new files are fetched beside the pinned ones and checked first (an integration that
// runs as a page is tested over the new files pinned for the purpose, the hosts of the site stopped before); the hosts stop; only
// then is anything written, in the order that leaves the least to mend if a step fails: standards, the bundle, records, the
// registry's rows, and the code grants last. A step that fails puts the standards and the records back. The files it replaces stay
// on disk while the records name them, so a step that fails after the pin puts them back and the records still find what they name. Runs inside the install's turn, never asks.
import type { BrokerUseMethods } from '../../broker/use-contracts.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { GrantedUse, IntegrationGrant, IntegrationGrantItem } from '../../integrations/grant-record.js'
import type { Integration } from '../../contracts/index.js'
import { BROWSER_CALLS_GRANT_ID } from '../../standards/risk-table.js'
import { updateDeclaration } from '../../integrations/registry-edit.js'
import type { RegistryEdit } from '../../integrations/registry-edit.js'
import { BROWSER_SCOPE, keysOf, scopeOfKey } from '../../integrations/registry-model.js'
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
import { checkAll } from './item-run-checks.js'
import type { CheckDeps, Checked } from './item-run-checks.js'
import { plannedUses } from './planned-uses.js'
import { heldSchemes, readSystemApps } from './scheme-holder.js'
import type { SystemApp } from './scheme-holder.js'
import { withAskEachTime } from './link-scheme-rows.js'
import { bundleUnavailable, fileMissing, filesChanged, inUpdate, keptOtherBundle, moduleInvalid } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'
import { createUpdatePin } from './update-pin.js'
import type { UpdatePin } from './update-pin.js'
import { GATEWAYS_GRANT_ID } from './gateway-words.js'
import { keptInRecord } from './planned-grants.js'
import { acceptedKinds, moveAtUpdate } from './principal-grants.js'
import type { PrincipalBroker } from './principal-grants.js'
import { filesNeededBy } from './update-plan.js'
import type { UpdateItem, UpdatePlan } from './update-plan.js'

export interface ApplyDeps extends CheckDeps {
  readonly integrations: IntegrationsService
  readonly bundles: IntegrationBundles
  readonly registry: Pick<LiveRegistry, 'install' | 'uninstall'>
  readonly use: Pick<BrokerUseMethods, 'grantPrincipal' | 'grantedPrincipal' | 'revokePrincipal' | 'forgetPrincipal' | 'forgetCodeEverywhere'>
  /** The grant ledger the capability kinds of an integration are held in, under its principal. */
  readonly broker: PrincipalBroker
  readonly now: () => number
  /** Stops the host of an integration and keeps what its session stored, or, `end`, clears the session as well. Both resolve once the process has left. */
  readonly hosts: { readonly sleep: (principal: Principal) => Promise<void>, readonly end: (principal: Principal) => Promise<void> }
  /** Starts again the hosts that run in the background. Never rejects. */
  readonly relaunch: () => Promise<void>
  /** The program the system hands a scheme's links to; a protocol row an update adds for a scheme it names, or one the person has the browser ask about each time, starts idle, as an install's does. */
  readonly systemApp?: SystemApp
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
    // A use the new declaration leaves off is not held, whatever the record held of it before: the report and the question say it is off.
    uses: (typeChanged ? given?.uses ?? [] : mergedUses(held.uses, given?.uses ?? [])).filter((use) => !next.leftOff.some((left) => left.code === use.code)),
    providerOverrides: typeChanged ? {} : held.providerOverrides,
    ...(report === undefined ? {} : { conformance: { ...report, at } }),
    ...(pins === undefined ? {} : { listPins: pins })
  }
}

/** Takes from the broker the groups `held` records of each use `leftOff` names: they go from it as they go from the record, and the answer given is only for the uses that stay. */
function revokeLeftOff (use: Pick<BrokerUseMethods, 'revokePrincipal'>, principal: Principal, held: IntegrationGrant | undefined, leftOff: readonly LeftOffUse[]): void {
  for (const left of leftOff) for (const group of held?.uses.find((each) => each.code === left.code)?.groups ?? []) use.revokePrincipal(principal, left.code, group)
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
  const checked = await checkAll(deps, plan, moving, staged, pin, true)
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

/** What a failed update must put back: the records as they were, and each item whose principal's code grants it changed. */
interface Touched {
  before: readonly IntegrationGrant[] | undefined
  readonly written: UpdateItem[]
}

/**
 * Puts each principal in `written` back to exactly the uses its stored record lists, after the records were put back or could not be, and never forgets the principal: a row the ledger still holds is not touched, so the daily budget the person set and the figures
 * it carries stay. A group the record does not list is taken away, as the off switch does; a group it lists that the ledger lacks is given again, except a metered one: the figure the person set for it went with its row, and a group given back with none would
 * read as no limit, so it stays off and the log names it. The plan holds the codes of both declarations, since the record lists those of the one it was last written for.
 */
function putCodeGrantsBack (deps: ApplyDeps, origin: string, written: readonly UpdateItem[]): void {
  for (const item of written) {
    const { principal } = item
    try {
      const record = deps.integrations.grants.get(principal)
      const listed = record?.uses ?? []
      const held = deps.use.grantedPrincipal(principal)
      for (const row of held) {
        if (listed.some((use) => use.code === row.code && use.groups.includes(row.group))) continue
        try {
          deps.use.revokePrincipal(principal, row.code, row.group)
        } catch (revoking) {
          console.warn(`[integrations] the group ${row.group} of ${row.code} was not taken from ${principal}, which its record does not list: ${String(revoking)}`)
        }
      }
      const planned = [...plannedUses(item.installed, deps.standards), ...(item.next?.uses ?? [])]
      const lacking = listed.map((use) => ({ code: use.code, groups: use.groups.filter((group) => !held.some((row) => row.code === use.code && row.group === group)) })).filter((use) => use.groups.length > 0)
      const metered = (code: string, group: string): boolean => planned.some((use) => use.code === code && use.groups.some((each) => each.id === group && each.meterUnit !== undefined))
      const given = lacking.map((use) => ({ code: use.code, groups: use.groups.filter((group) => !metered(use.code, group)) })).filter((use) => use.groups.length > 0)
      for (const use of lacking) {
        for (const group of use.groups.filter((each) => metered(use.code, each))) console.warn(`[integrations] the group ${group} of ${use.code} stays off for ${principal}: its record lists it, but the daily budget the person set for it was lost with its row, and a group given back with none would be unlimited`)
      }
      if (given.length > 0) deps.use.grantPrincipal(principal, offered(planned, origin), { decision: 'remembered', groups: given }, { askedAtInstall: true })
    } catch (restoring) {
      console.warn(`[integrations] the code grants of ${principal} were not put back: ${String(restoring)}`)
    }
  }
}

async function write (deps: ApplyDeps, update: UpdatePlan, answers: ReadonlyMap<string, ItemAnswer>, pin: UpdatePin | undefined, checked: Checked): Promise<ApplyResult> {
  const { origin, items } = update
  const installer = { official: false, host: origin }
  const retired = items.flatMap((item) => retiredCode(item) ?? [])
  const held = heldStandards(deps, [...retired, ...[...checked.modules.values()].map((module) => module.code)])
  const touched: Touched = { before: undefined, written: [] }
  const undo = (): void => {
    for (const [code, module] of held) {
      try {
        if (module === null) deps.registry.uninstall(code, installer)
        else deps.registry.install(module, installer, { replace: true })
      } catch (error) {
        console.warn(`[integrations] the standard ${code} was not put back: ${String(error)}`)
      }
    }
    if (touched.before === undefined) return
    try {
      deps.integrations.grants.putAll(touched.before)
    } catch (error) {
      console.warn(`[integrations] the records of ${origin} were not put back (${String(touched.before.length)} of them): ${String(error)}; the code grants follow the records as they stand`)
    }
    // Whichever records the store holds now, the broker holds what they list and no more: the record, the entry and the broker agree.
    putCodeGrantsBack(deps, origin, touched.written)
  }
  const unsaved = (): ApplyResult => failed('Orivon could not save the change, so the integrations were not updated.')
  let result: ApplyResult
  try {
    result = await commit(deps, update, answers, pin, checked, retired, touched)
  } catch (error) {
    console.warn(`[integrations] an update of ${origin} stopped: ${String(error)}`)
    result = unsaved()
  }
  if (!result.ok) undo()
  return result
}

async function commit (deps: ApplyDeps, update: UpdatePlan, answers: ReadonlyMap<string, ItemAnswer>, pin: UpdatePin | undefined, checked: Checked, retired: readonly string[], touched: Touched): Promise<ApplyResult> {
  const { origin, items } = update
  const installer = { official: false, host: origin }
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
  touched.before = before
  deps.integrations.grants.putAll(after)
  let rowsBefore: Parameters<Parameters<IntegrationsService['change']>[0]>[0] | undefined
  const changed = deps.integrations.change((rows) => {
    rowsBefore ??= rows
    let edit: RegistryEdit = { ok: true, entries: rows }
    for (const item of items) {
      if (!edit.ok) break
      if (item.next === undefined || item.kind === 'same') continue
      const { declaration, declarationHash } = item.next
      if (item.kind === 'type-changed' && declaration.type === 'link-scheme') {
        for (const key of keysOf(declaration)) {
          if (edit.ok) edit = withAskEachTime(edit.entries, key)
        }
        if (!edit.ok) break
      }
      const idleKeys = declaration.type === 'protocol' ? heldSchemes(edit.entries, declaration.schemes, apps) : []
      edit = updateDeclaration(edit.entries, item.id, { origin, declaration, declarationHash, installedAt: at, idleKeys })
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
      written.push(item)
      if (item.kind === 'type-changed') deps.use.forgetPrincipal(item.principal)
      revokeLeftOff(deps.use, item.principal, before.find((candidate) => candidate.principal === item.principal), item.next?.leftOff ?? [])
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
    console.warn(`[integrations] the grants of ${origin} were not written, so the update is undone: ${String(error)}`)
    for (const restore of putBack.reverse()) await restore().catch((restoring: unknown) => { console.warn(`[integrations] the capability grants of ${origin} were not put back: ${String(restoring)}`) })
    // The rows go back to what they were. The code grants of each principal the ledger was changed for are put back by the undo, from the record as the store holds it by then.
    if (rowsBefore !== undefined) {
      const earlier = rowsBefore
      deps.integrations.change(() => ({ ok: true, entries: earlier }))
    }
    return failed('Orivon could not save the change, so the integrations were not updated.')
  }
  for (const item of written) if (item.next !== undefined) reportLeftOff(item.principal, item.next.declaration.type, item.next.leftOff)
  // No record names the files that were replaced now.
  await deps.bundles.prune(origin).catch((error: unknown) => { console.warn(`[integrations] the earlier files of ${origin} were not cleared: ${String(error)}`) })
  deps.relaunch().catch((error: unknown) => { console.error('[integrations] starting the background hosts again failed:', error) })
  return { ok: true, bundleHash }
}
