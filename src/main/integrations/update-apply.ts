// Moves the installed integrations of one site to the version the person accepted: every one of them at once, on one bundle,
// because the site's integrations share it. The new files are fetched beside the pinned ones and checked first; the hosts stop;
// only then is anything written, in the order that leaves the least to mend if a step fails: standards, the bundle, code grants and
// records, and the registry's rows last. Runs inside the install's turn, never asks.
import type { BrokerUseMethods } from '../../broker/use-contracts.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { GrantedUse, IntegrationGrant, IntegrationGrantItem } from '../../integrations/grant-record.js'
import { updateDeclaration } from '../../integrations/registry-edit.js'
import type { RegistryEdit } from '../../integrations/registry-edit.js'
import { BROWSER_SCOPE, keysOf, scopeOfKey } from '../../integrations/registry-model.js'
import type { ConformanceReport } from '../../standards/conformance.js'
import type { LiveRegistry } from '../standards/live-registry.js'
import { answerOf, offered } from './code-grant-plan.js'
import { filesOf } from './install-plan.js'
import type { Refusal } from './install-plan.js'
import type { ItemAnswer } from './install-prompt.js'
import type { FetchedBundle, IntegrationBundles } from './integration-bundles.js'
import type { IntegrationsService } from './integrations-service.js'
import { checkAll } from './item-run-checks.js'
import type { CheckDeps, Checked } from './item-run-checks.js'
import { withAskEachTime } from './link-scheme-rows.js'
import { bundleUnavailable, fileMissing, moduleInvalid, nodeUpdateUnchecked } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'
import type { UpdateItem, UpdatePlan } from './update-plan.js'

export interface ApplyDeps extends CheckDeps {
  readonly integrations: IntegrationsService
  readonly bundles: IntegrationBundles
  readonly registry: Pick<LiveRegistry, 'install' | 'uninstall'>
  readonly use: Pick<BrokerUseMethods, 'grantPrincipal' | 'forgetPrincipal' | 'forgetCodeEverywhere'>
  readonly now: () => number
  /** Stops the host of an integration and keeps what its session stored, or, `end`, clears the session as well. Both resolve once the process has left. */
  readonly hosts: { readonly sleep: (principal: Principal) => Promise<void>, readonly end: (principal: Principal) => Promise<void> }
  /** Starts again the hosts that run in the background. Never rejects. */
  readonly relaunch: () => Promise<void>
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

/** The record of what the person accepted, after the update: what they said yes to now added to what they had, or, for another type, replacing it. */
function recordAfter (held: IntegrationGrant, item: UpdateItem, given: ItemAnswer | undefined, bundleHash: string | undefined, at: number, report: ConformanceReport | undefined): IntegrationGrant {
  const withBundle = bundleHash === undefined ? held : { ...held, bundleHash }
  const next = item.next
  if (next === undefined) return withBundle
  const typeChanged = item.kind === 'type-changed'
  const { conformance: _kept, ...rest } = withBundle
  const base = typeChanged ? rest : withBundle
  return {
    ...base,
    type: next.declaration.type,
    scope: next.declaration.type === 'tunnel' ? scopeOfKey(next.entries[0]?.key ?? BROWSER_SCOPE) : BROWSER_SCOPE,
    declarationHash: next.declarationHash,
    grants: typeChanged ? given?.grants ?? [] : mergedGrants(held.grants, given?.grants ?? []),
    uses: typeChanged ? given?.uses ?? [] : mergedUses(held.uses, given?.uses ?? []),
    providerOverrides: typeChanged ? {} : held.providerOverrides,
    ...(report === undefined ? {} : { conformance: { ...report, at } })
  }
}

/** A standard the integration defined that the new declaration no longer defines under that code: gone, and no grant on it outlives it. */
function retireOldStandard (deps: ApplyDeps, origin: string, item: UpdateItem): void {
  const old = item.installed
  if (old.type !== 'standard' || item.next === undefined) return
  const next = item.next.declaration
  if (next.type === 'standard' && next.code === old.code) return
  deps.use.forgetCodeEverywhere(old.code)
  deps.registry.uninstall(old.code, { official: false, host: origin })
}

/**
 * Moves every installed integration of `update.origin` to the offered version. `answers` is what the person agreed to, by
 * integration. Nothing is written until the files are fetched, every integration is checked on them and every host has stopped.
 */
export async function applyUpdate (deps: ApplyDeps, update: UpdatePlan, answers: ReadonlyMap<string, ItemAnswer>, hintedUrl: string, signal?: AbortSignal): Promise<ApplyResult> {
  const { origin, offered: plan, items } = update
  const needed = [...new Set(items.flatMap((item) => item.next === undefined ? filesOf(item.installed) : item.next.files))]
  const fetched = needed.length === 0 ? undefined : await deps.bundles.stage(plan.read, hintedUrl, signal)
  if (fetched !== undefined && !fetched.ok) return { ok: false, refusal: bundleUnavailable(origin, fetched.reason) }
  const staged: FetchedBundle | undefined = fetched
  const progress = { pinned: false }
  try {
    const missing = staged === undefined ? undefined : needed.find((path) => !deps.bundles.hasFetched(staged, path))
    if (missing !== undefined) return { ok: false, refusal: fileMissing(origin, missing) }
    const moving = items.flatMap((item) => item.next === undefined ? [] : [item.next])
    // No host is started here: a page integration is tested over the pinned bundle, and the new files are pinned only after the checks.
    const checked = await checkAll({ ...deps, nodes: undefined }, plan, moving, staged)
    if ('refusal' in checked) return { ok: false, refusal: checked.refusal.code === 'node-unchecked' ? nodeUpdateUnchecked() : checked.refusal }
    if (signal?.aborted === true) return failed('The update was withdrawn, so nothing was updated.')
    for (const item of items) {
      try {
        await (item.kind === 'type-changed' ? deps.hosts.end(item.principal) : deps.hosts.sleep(item.principal))
      } catch (error) {
        console.warn(`[integrations] the host of ${item.principal} did not stop, so ${origin} is not updated: ${String(error)}`)
        return failed(`${item.next?.declaration.name ?? item.installed.name} is still running, so it was not updated.`)
      }
    }
    return await write(deps, update, answers, staged, checked, progress)
  } finally {
    if (staged !== undefined && !progress.pinned) await staged.discard()
  }
}

async function write (deps: ApplyDeps, update: UpdatePlan, answers: ReadonlyMap<string, ItemAnswer>, staged: FetchedBundle | undefined, checked: Checked, progress: { pinned: boolean }): Promise<ApplyResult> {
  const { origin, items } = update
  const installer = { official: false, host: origin }
  try {
    for (const item of items) {
      retireOldStandard(deps, origin, item)
      const module = checked.modules.get(item.id)
      if (module === undefined) continue
      const installed = deps.registry.install(module, installer, { replace: true })
      if (!installed.ok) return { ok: false, refusal: moduleInvalid(item.next?.files[0] ?? module.code, installed.errors[0] ?? 'it cannot be updated') }
      // A group whose meaning changed takes every grant on the code away: they were given for what it meant before.
      if (installed.redefined.length > 0) deps.use.forgetCodeEverywhere(module.code)
    }
    let bundleHash: string | undefined
    if (staged !== undefined) {
      const pinned = await deps.bundles.pin(staged)
      if (!pinned.ok) return { ok: false, refusal: bundleUnavailable(origin, pinned.reason) }
      progress.pinned = true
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
      after.push(recordAfter(held, item, answers.get(item.id), bundleHash, at, checked.reports.get(item.id)))
    }
    deps.integrations.grants.putAll(after)
    const granted: Principal[] = []
    for (const item of items) {
      const given = answers.get(item.id)
      if (!after.some((record) => record.principal === item.principal)) continue
      if (item.kind === 'type-changed') deps.use.forgetPrincipal(item.principal)
      if (given !== undefined && item.next !== undefined) {
        deps.use.grantPrincipal(item.principal, offered(item.uses, origin), answerOf(given), { askedAtInstall: true })
        granted.push(item.principal)
      }
    }
    const changed = deps.integrations.change((rows) => {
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
        edit = updateDeclaration(edit.entries, item.id, { origin, declaration, declarationHash, installedAt: at })
      }
      return edit
    })
    if (!changed.ok) {
      try {
        deps.integrations.grants.putAll(before)
      } catch (error) {
        console.warn(`[integrations] the records of ${origin} were not put back: ${String(error)}`)
      }
      for (const principal of granted) deps.use.forgetPrincipal(principal)
      return failed('Orivon could not save the change, so the integrations were not updated.')
    }
    deps.relaunch().catch((error: unknown) => { console.error('[integrations] starting the background hosts again failed:', error) })
    return { ok: true, bundleHash }
  } catch (error) {
    console.warn(`[integrations] an update of ${origin} stopped: ${String(error)}`)
    return failed('Orivon could not save the change, so the integrations were not updated.')
  }
}
