// What an install does once the plan is read: it fetches the site's files when an integration needs them, checks that each
// integration does what it says, asks the person once, and only then writes. Whatever was written is taken back when a
// later step fails, so a refusal leaves the browser as it was. Installs run one at a time.
import type { BrokerUseMethods } from '../../broker/use-contracts.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import type { PublisherRead } from '../../integrations/publisher.js'
import { add } from '../../integrations/registry-edit.js'
import type { RegistryEdit } from '../../integrations/registry-edit.js'
import { BROWSER_SCOPE, scopeOfKey } from '../../integrations/registry-model.js'
import type { DialogCaller } from '../consent/request-grant.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import type { LiveRegistry } from '../standards/live-registry.js'
import type { ConformanceDeps } from './conformance-at-install.js'
import { answerOf, offered, titlesOf } from './code-grant-plan.js'
import { buildInstallPlan } from './install-plan.js'
import type { InstallPlan, InstallPlanDeps, InstallPlanRequest, PlanItem } from './install-plan.js'
import { describeInstall, fits, readInstallAnswer } from './install-prompt.js'
import type { ItemAnswer, PromptItem } from './install-prompt.js'
import type { Refusal } from './install-refusals.js'
import type { FetchedBundle, IntegrationBundles } from './integration-bundles.js'
import type { IntegrationsService } from './integrations-service.js'
import { withAskEachTime } from './link-scheme-rows.js'
import { checkAll } from './item-run-checks.js'
import type { Checked } from './item-run-checks.js'
import type { ProviderCheckDeps } from './provider-checks.js'
import type { PublisherReader } from './publisher-reader.js'
import { alreadyAdded, bundleUnavailable, declaredDifferently, fileMissing, moduleInvalid, notSaved, otherBundle, tooLarge, tooMany } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'
import { createTurns } from './turns.js'
import type { Turns } from './turns.js'

export interface InstallRunDeps extends InstallPlanDeps {
  readonly integrations: IntegrationsService
  readonly bundles: IntegrationBundles
  readonly registry: Pick<LiveRegistry, 'install' | 'uninstall'>
  readonly use: Pick<BrokerUseMethods, 'grantPrincipal' | 'forgetPrincipal' | 'forgetCodeEverywhere'>
  readonly provider: ProviderCheckDeps
  readonly decoders?: ConformanceDeps['decoders']
  readonly invokeFor?: ConformanceDeps['invokeFor']
  /** Asks in the calling tab's panel (`askCaller`). */
  readonly ask: (caller: DialogCaller | undefined, spec: QuestionSpec, signal?: AbortSignal) => Promise<QuestionResult>
  /** Reads who publishes the offering site, to record as the baseline every later check is compared with. Without it none is recorded. */
  readonly publisher?: PublisherReader
  /** Asks the update of the site's integrations that are installed already, when the files a new one needs are another version of the ones they run. */
  readonly updates?: { readonly beforeInstall: (hintedUrl: string, caller?: DialogCaller, signal?: AbortSignal) => Promise<'updated' | 'kept' | 'cancelled' | 'none'> }
}

export interface InstallRunRequest extends InstallPlanRequest {
  /** The tab the question is drawn in; absent, the tab in front. */
  readonly caller?: DialogCaller | undefined
  /** Withdraws the question and the download when the page that asked is gone. */
  readonly signal?: AbortSignal | undefined
}

export type InstallRunResult =
  /** Every integration asked about is added. `bundleHash` is set when the site's files were pinned for them. */
  | { readonly outcome: 'installed', readonly ids: readonly string[], readonly bundleHash: string | undefined }
  /** The person did not press 'Add to browser'. Nothing was written. */
  | { readonly outcome: 'cancelled' }
  /** Nothing was asked or written, for these reasons. */
  | { readonly outcome: 'refused', readonly refusals: readonly (Refusal | RunRefusal)[] }

export interface InstallRunner {
  install: (request: InstallRunRequest) => Promise<InstallRunResult>
}

const refused = (...refusals: readonly (Refusal | RunRefusal)[]): InstallRunResult => ({ outcome: 'refused', refusals })

/** The items still to add, or why the request cannot go on: an item added already is left out when it is the same, and refuses when the site declares it differently now. */
function newItems (deps: InstallRunDeps, plan: InstallPlan): { readonly items: readonly PlanItem[], readonly refusals: readonly RunRefusal[] } {
  const items: PlanItem[] = []
  const refusals: RunRefusal[] = []
  const same: string[] = []
  for (const item of plan.items) {
    const held = deps.integrations.entries().find((entry) => entry.id === item.id)
    if (held === undefined) items.push(item)
    else if (held.declarationHash === item.declarationHash) same.push(item.declaration.name)
    else refusals.push(declaredDifferently(item.declaration.name, plan.origin))
  }
  if (items.length === 0 && refusals.length === 0) refusals.push(alreadyAdded(same.join(', ')))
  return { items, refusals }
}

type Fetched = { readonly bundle: FetchedBundle | undefined } | { readonly refusal: RunRefusal }

/** The site's files, when an item needs them: fetched and verified against the root the plan read, into staging. */
async function fetchFiles (deps: InstallRunDeps, plan: InstallPlan, items: readonly PlanItem[], request: InstallRunRequest): Promise<Fetched> {
  if (!items.some((item) => item.files.length > 0)) return { bundle: undefined }
  const result = await deps.bundles.stage(plan.read, request.hintedUrl, request.signal)
  if (!result.ok) return { refusal: bundleUnavailable(plan.origin, result.reason) }
  const missing = items.flatMap((item) => item.files).find((path) => !deps.bundles.hasFetched(result, path))
  const running = deps.integrations.grants.list().some((grant) => grant.origin === plan.origin && grant.bundleHash !== undefined && grant.bundleHash !== result.tree.root)
  const refusal = missing !== undefined ? fileMissing(plan.origin, missing) : running ? otherBundle(plan.origin) : undefined
  if (refusal === undefined) return { bundle: result }
  await result.discard()
  return { refusal }
}

interface Writing {
  readonly plan: InstallPlan
  readonly items: readonly PlanItem[]
  readonly answers: ReadonlyMap<string, ItemAnswer>
  readonly bundle: FetchedBundle | undefined
  readonly checked: Checked
  /** Who publishes the site now, when it was read. */
  readonly publisher: PublisherRead | undefined
}

/** Writes in the order that leaves the least to take back: files, standards, code grants, records, and the rows last. `undo` holds what to take back, newest first. */
async function write (deps: InstallRunDeps, work: Writing, undo: (() => void | Promise<void>)[]): Promise<InstallRunResult> {
  const { plan, items, answers, bundle, checked, publisher } = work
  let bundleHash: string | undefined
  if (bundle !== undefined) {
    const had = await deps.bundles.pinnedHash(plan.origin) !== undefined
    const pinned = await deps.bundles.pin(bundle)
    if (!pinned.ok) {
      await bundle.discard()
      return refused(bundleUnavailable(plan.origin, pinned.reason))
    }
    bundleHash = pinned.bundleHash
    if (!had) undo.push(async () => { await deps.bundles.release(plan.origin) })
  }
  const installer = { official: false, host: plan.origin }
  for (const item of items) {
    const module = checked.modules.get(item.id)
    if (module === undefined) continue
    const held = deps.standards.view.lookup(module.code) !== null
    const installed = deps.registry.install(module, installer)
    if (!installed.ok) return refused(moduleInvalid(item.files[0] ?? module.code, installed.errors[0] ?? 'it cannot be added'))
    if (!held) undo.push(() => { deps.registry.uninstall(module.code, installer) })
  }
  const at = deps.now()
  for (const item of items) {
    const given = answers.get(item.id)
    if (given === undefined || item.principal === null) return refused(notSaved())
    const principal = item.principal
    deps.use.grantPrincipal(principal, offered(item.uses, plan.origin), answerOf(given), { askedAtInstall: true })
    undo.push(() => { deps.use.forgetPrincipal(principal) })
    const report = checked.reports.get(item.id)
    const record: IntegrationGrant = {
      principal,
      origin: plan.origin,
      declarationId: item.declaration.id,
      type: item.declaration.type,
      scope: item.declaration.type === 'tunnel' ? scopeOfKey(item.entries[0]?.key ?? BROWSER_SCOPE) : BROWSER_SCOPE,
      grants: given.grants,
      uses: given.uses,
      providerOverrides: {},
      declarationHash: item.declarationHash,
      ...(bundleHash === undefined ? {} : { bundleHash }),
      ...(report === undefined ? {} : { conformance: { ...report, at } }),
      // A read that was not proven records nothing and stops the integration until the person accepts who publishes it.
      ...(publisher?.ok === true ? { publisher: publisher.publisher } : {}),
      ...(publisher?.ok === false ? { stopped: { reason: 'not-recorded' as const, at } } : {}),
      grantedAt: at
    }
    deps.integrations.grants.put(record)
    undo.push(() => { deps.integrations.grants.delete(principal) })
  }
  const result = deps.integrations.change((rows) => {
    let edit: RegistryEdit = { ok: true, entries: rows }
    for (const input of items.flatMap((item) => item.entries)) {
      if (!edit.ok) break
      if (!input.builtIn && input.declaration.type === 'link-scheme') {
        edit = withAskEachTime(edit.entries, input.key)
        if (!edit.ok) break
      }
      edit = add(edit.entries, input)
    }
    return edit
  })
  if (!result.ok) return refused(result.reason === 'duplicate' ? alreadyAdded(items.map((item) => item.declaration.name).join(', ')) : notSaved())
  return { outcome: 'installed', ids: items.map((item) => item.id), bundleHash }
}

async function installOnce (deps: InstallRunDeps, request: InstallRunRequest): Promise<InstallRunResult> {
  const planned = await buildInstallPlan(deps, request)
  if (!planned.ok) return refused(planned.refusal)
  const { plan } = planned
  const blocked = plan.items.flatMap((item) => item.refusals)
  if (blocked.length > 0) return refused(...blocked)
  const fresh = newItems(deps, plan)
  if (fresh.refusals.length > 0) return refused(...fresh.refusals)
  const { items } = fresh
  let fetched = await fetchFiles(deps, plan, items, request)
  if ('refusal' in fetched && fetched.refusal.code === 'other-bundle' && deps.updates !== undefined) {
    const first = await deps.updates.beforeInstall(request.hintedUrl, request.caller, request.signal)
    if (first === 'cancelled') return { outcome: 'cancelled' }
    if (first === 'updated') fetched = await fetchFiles(deps, plan, items, request)
  }
  if ('refusal' in fetched) return refused(fetched.refusal)
  const { bundle } = fetched
  let handedOver = false
  try {
    const checked = await checkAll(deps, plan, items, bundle)
    if ('refusal' in checked) return refused(checked.refusal)
    const shown: PromptItem[] = items.map((item) => ({
      id: item.id,
      name: item.declaration.name,
      type: item.declaration.type,
      grants: item.grants,
      uses: item.uses,
      titles: titlesOf(deps.standards, item.uses),
      conformance: checked.reports.get(item.id)
    }))
    if (!fits(shown)) {
      const alone = shown.find((item) => !fits([item]))
      return refused(alone === undefined ? tooMany(shown.map((item) => item.name)) : tooLarge(alone.name))
    }
    const content = describeInstall({ origin: plan.origin, score: plan.score, items: shown })
    const answer = readInstallAnswer(content, await deps.ask(request.caller, content.question, request.signal))
    if (!answer.accepted || request.signal?.aborted === true) return { outcome: 'cancelled' }
    const undo: (() => void | Promise<void>)[] = []
    handedOver = true
    try {
      const publisher = deps.publisher === undefined ? undefined : await deps.publisher(plan.origin, request.signal)
      const result = await write(deps, { plan, items, answers: new Map(answer.items.map((given) => [given.id, given])), bundle, checked, publisher }, undo)
      if (result.outcome !== 'installed') await takeBack(undo)
      return result
    } catch (error) {
      console.warn(`[integrations] an install was taken back: ${String(error)}`)
      await takeBack(undo)
      return refused(notSaved())
    }
  } finally {
    if (bundle !== undefined && !handedOver) await bundle.discard()
  }
}

async function takeBack (undo: readonly (() => void | Promise<void>)[]): Promise<void> {
  for (const step of [...undo].reverse()) {
    try {
      await step()
    } catch (error) {
      console.warn(`[integrations] a step of an install could not be taken back: ${String(error)}`)
    }
  }
}

/** `turns` is shared with the removals of the same profile, so an install and a removal never overlap. */
export function createInstallRunner (deps: InstallRunDeps, turns: Turns = createTurns()): InstallRunner {
  return { install: async (request) => await turns(async () => await installOnce(deps, request)) }
}
