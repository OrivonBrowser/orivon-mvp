// Moves the installed integrations of one site to the version the person accepted: every one of them at once, on one bundle,
// because the site's integrations share it. The new files are fetched beside the pinned ones and checked first (an integration that
// runs as a page is tested over the new files pinned for the purpose, the hosts of the site stopped before); the hosts stop; only
// then is anything written, in the order that leaves the least to mend if a step fails: standards, the bundle, code grants and
// records, and the registry's rows last. The files it replaces stay on disk while the records name them, so a step that fails after
// the pin puts them back and the records still find what they name. Runs inside the install's turn, never asks.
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
import { bundleUnavailable, fileMissing, inUpdate, moduleInvalid } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'
import { createUpdatePin } from './update-pin.js'
import type { UpdatePin } from './update-pin.js'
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

interface HostStopper {
  /** The words of what did not stop, or undefined once every host has. */
  readonly stop: () => Promise<string | undefined>
  /** The words of the host that did not stop, if one did not. */
  readonly failure: () => string | undefined
  /** Whether a host was asked to stop, so that the ones that run in the background are started again when the update does not go on. */
  readonly touched: () => boolean
}

/** Stops the host of each integration being moved, once each: a host of an integration of another type ends and its session is cleared. */
function hostStopper (deps: ApplyDeps, origin: string, items: readonly UpdateItem[]): HostStopper {
  const stopped = new Set<string>()
  let touched = false
  let failure: string | undefined
  return {
    stop: async () => {
      for (const item of items) {
        if (stopped.has(item.id)) continue
        touched = true
        try {
          await (item.kind === 'type-changed' ? deps.hosts.end(item.principal) : deps.hosts.sleep(item.principal))
          stopped.add(item.id)
        } catch (error) {
          console.warn(`[integrations] the host of ${item.principal} did not stop, so ${origin} is not updated: ${String(error)}`)
          failure = `${item.next?.declaration.name ?? item.installed.name} is still running, so it was not updated.`
          return failure
        }
      }
      return undefined
    },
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
  const needed = [...new Set(items.flatMap((item) => item.next === undefined ? filesOf(item.installed) : item.next.files))]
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
      if (hosts.touched()) await deps.relaunch()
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
  const moving = items.flatMap((item) => item.next === undefined ? [] : [item.next])
  const checked = await checkAll(deps, plan, moving, staged, pin)
  // A host that would not stop is what kept a page integration from being tested, whatever the refusal says.
  const running = hosts.failure()
  if ('refusal' in checked) return running === undefined ? { ok: false, refusal: inUpdate(checked.refusal) } : failed(running)
  if (signal?.aborted === true) return failed('The update was withdrawn, so nothing was updated.')
  const stillRunning = await hosts.stop()
  if (stillRunning !== undefined) return failed(stillRunning)
  return await write(deps, update, answers, pin, checked)
}

async function write (deps: ApplyDeps, update: UpdatePlan, answers: ReadonlyMap<string, ItemAnswer>, pin: UpdatePin | undefined, checked: Checked): Promise<ApplyResult> {
  const { origin, items } = update
  const installer = { official: false, host: origin }
  // What the records and the code grants were before they switched, once they have.
  let switched: { readonly before: readonly IntegrationGrant[], readonly granted: Principal[] } | undefined
  const switchBack = (): void => {
    if (switched === undefined) return
    try {
      deps.integrations.grants.putAll(switched.before)
    } catch (error) {
      console.warn(`[integrations] the records of ${origin} were not put back: ${String(error)}`)
    }
    for (const principal of switched.granted) deps.use.forgetPrincipal(principal)
  }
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
      after.push(recordAfter(held, item, answers.get(item.id), bundleHash, at, checked.reports.get(item.id)))
    }
    deps.integrations.grants.putAll(after)
    const granted: Principal[] = []
    switched = { before, granted }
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
      switchBack()
      return failed('Orivon could not save the change, so the integrations were not updated.')
    }
    // No record names the files that were replaced now.
    await deps.bundles.prune(origin).catch((error: unknown) => { console.warn(`[integrations] the earlier files of ${origin} were not cleared: ${String(error)}`) })
    deps.relaunch().catch((error: unknown) => { console.error('[integrations] starting the background hosts again failed:', error) })
    return { ok: true, bundleHash }
  } catch (error) {
    console.warn(`[integrations] an update of ${origin} stopped: ${String(error)}`)
    switchBack()
    return failed('Orivon could not save the change, so the integrations were not updated.')
  }
}
