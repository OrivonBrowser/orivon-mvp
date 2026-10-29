// What an install does once the plan is read: it fetches the site's files when an integration needs them, checks that each
// integration does what it says, asks the person once, and only then writes. Whatever was written is taken back when a
// later step fails, so a refusal leaves the browser as it was. Installs run one at a time.
import type { CodeGrantAnswer, CodeGrantPlan, PlanCode } from '../../broker/use-contracts.js'
import type { BrokerUseMethods } from '../../broker/use-contracts.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import { add } from '../../integrations/registry-edit.js'
import type { RegistryEdit } from '../../integrations/registry-edit.js'
import { BROWSER_SCOPE, scopeOfKey } from '../../integrations/registry-model.js'
import type { ConformanceReport } from '../../standards/conformance.js'
import type { StandardModule } from '../../standards/module-format.js'
import type { DialogCaller } from '../consent/request-grant.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import type { LiveRegistry } from '../standards/live-registry.js'
import type { LibraryStore } from '../libraries/library-store.js'
import type { ConformanceDeps } from './conformance-at-install.js'
import { buildInstallPlan } from './install-plan.js'
import type { InstallPlan, InstallPlanDeps, InstallPlanRequest, PlanItem } from './install-plan.js'
import { describeInstall, fits, readInstallAnswer } from './install-prompt.js'
import type { ItemAnswer, PromptAnswer, PromptItem } from './install-prompt.js'
import type { Refusal } from './install-refusals.js'
import type { FetchedBundle, IntegrationBundles } from './integration-bundles.js'
import type { IntegrationsService } from './integrations-service.js'
import { withAskEachTime } from './link-scheme-rows.js'
import { checkComponent } from './component-checks.js'
import { checkLibrary, keepLibraries } from './library-items.js'
import { checkItem } from './item-checks.js'
import { REACH_CLASS_BY_TYPE } from './reach-tables.js'
import type { ProviderCheckDeps } from './provider-checks.js'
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
  /** Where a library's module is kept for the next site that carries it. Absent in a run with no store. */
  readonly libraries?: Pick<LibraryStore, 'keep'>
  readonly invokeFor?: ConformanceDeps['invokeFor']
  /** Asks in the calling tab's panel (`askCaller`). */
  readonly ask: (caller: DialogCaller | undefined, spec: QuestionSpec, signal?: AbortSignal) => Promise<QuestionResult>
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

const titlesOf = (deps: InstallRunDeps, item: PlanItem): Readonly<Record<string, string>> =>
  Object.fromEntries(item.uses.flatMap((use) => {
    const title = deps.standards.view.describe(use.code)?.title
    return title === undefined ? [] : [[use.code, title]]
  }))

/** What the code-grant ledger is told was offered: the groups of each code the browser describes. */
function offered (item: PlanItem, origin: string): CodeGrantPlan {
  const codes = item.uses.filter((use) => use.defined).map((use): PlanCode => ({
    code: use.code,
    known: true,
    declined: false,
    groups: use.groups.map((group) => ({ id: group.id, words: group.words, risk: group.risk, section: group.section, alreadyGranted: false }))
  }))
  return { origin, codes, unasked: codes.length > 0 }
}

const answerOf = (given: ItemAnswer): CodeGrantAnswer => ({ decision: 'remembered', groups: given.uses.map((use) => ({ code: use.code, groups: use.groups })) })

interface Checked {
  readonly modules: ReadonlyMap<string, StandardModule>
  readonly reports: ReadonlyMap<string, ConformanceReport>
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

/** What each item proves before the person is asked: its provider answers, its module is the declared file, its vectors pass. The first refusal ends the run. */
async function checkAll (deps: InstallRunDeps, plan: InstallPlan, items: readonly PlanItem[], bundle: FetchedBundle | undefined): Promise<Checked | { readonly refusal: RunRefusal }> {
  const conformance: ConformanceDeps = {
    files: { origin: plan.origin, read: async (path, maxBytes) => bundle === undefined ? undefined : await deps.bundles.readFetched(bundle, path, maxBytes) },
    decoders: deps.decoders,
    registry: deps.standards.view,
    invokeFor: deps.invokeFor
  }
  const modules = new Map<string, StandardModule>()
  const reports = new Map<string, ConformanceReport>()
  for (const item of items) {
    const refused = await checkComponent(item.declaration, conformance.files, REACH_CLASS_BY_TYPE[item.declaration.type] === 'egress') ?? await checkLibrary(item.declaration, conformance.files)
    if (refused !== undefined) return { refusal: refused }
    const checked = await checkItem(item.declaration, { provider: deps.provider, conformance })
    if (!checked.ok) return { refusal: checked.refusal }
    if (checked.module !== undefined) modules.set(item.id, checked.module)
    if (checked.conformance !== undefined) reports.set(item.id, checked.conformance)
  }
  return { modules, reports }
}

interface Writing {
  readonly plan: InstallPlan
  readonly items: readonly PlanItem[]
  readonly answers: ReadonlyMap<string, ItemAnswer>
  readonly bundle: FetchedBundle | undefined
  readonly checked: Checked
}

/** Writes in the order that leaves the least to take back: files, standards, code grants, records, and the rows last. `undo` holds what to take back, newest first. */
async function write (deps: InstallRunDeps, work: Writing, undo: (() => void | Promise<void>)[]): Promise<InstallRunResult> {
  const { plan, items, answers, bundle, checked } = work
  let bundleHash: string | undefined
  // A library is kept by its hash among the shared copies, so the site's bundle is pinned only for what else runs from it.
  if (bundle !== undefined && items.some((item) => item.declaration.type !== 'library')) {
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
    const given = item.asksNothing ? { id: item.id, grants: [], uses: [] } satisfies ItemAnswer : answers.get(item.id)
    if (given === undefined || item.principal === null) return refused(notSaved())
    const principal = item.principal
    deps.use.grantPrincipal(principal, offered(item, plan.origin), answerOf(given), { askedAtInstall: true })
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
  if (deps.libraries !== undefined && bundle !== undefined) {
    // Once the bundle is pinned its staging is gone, so the module is read from the pin; a bundle that was not pinned is still staged.
    const read = async (path: string, maxBytes: number): Promise<Uint8Array | undefined> => bundleHash === undefined ? await deps.bundles.readFetched(bundle, path, maxBytes) : await deps.bundles.readFile(plan.origin, path)
    await keepLibraries(deps.libraries, plan.origin, items.map((item) => item.declaration), { origin: plan.origin, read })
  }
  return { outcome: 'installed', ids: items.map((item) => item.id), bundleHash }
}

async function askAbout (deps: InstallRunDeps, request: InstallRunRequest, plan: InstallPlan, shown: readonly PromptItem[]): Promise<PromptAnswer> {
  const content = describeInstall({ origin: plan.origin, score: plan.score, items: shown })
  return readInstallAnswer(content, await deps.ask(request.caller, content.question, request.signal))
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
  const fetched = await fetchFiles(deps, plan, items, request)
  if ('refusal' in fetched) return refused(fetched.refusal)
  const { bundle } = fetched
  let handedOver = false
  try {
    const checked = await checkAll(deps, plan, items, bundle)
    if ('refusal' in checked) return refused(checked.refusal)
    const shown: PromptItem[] = items.filter((item) => !item.asksNothing).map((item) => ({
      id: item.id,
      name: item.declaration.name,
      type: item.declaration.type,
      grants: item.grants,
      uses: item.uses,
      titles: titlesOf(deps, item),
      conformance: checked.reports.get(item.id)
    }))
    if (!fits(shown)) {
      const alone = shown.find((item) => !fits([item]))
      return refused(alone === undefined ? tooMany(shown.map((item) => item.name)) : tooLarge(alone.name))
    }
    // What asks nothing is added with the rest, or alone with no question at all.
    const answer: PromptAnswer = shown.length === 0 ? { accepted: true, items: [] } : await askAbout(deps, request, plan, shown)
    if (!answer.accepted || request.signal?.aborted === true) return { outcome: 'cancelled' }
    const undo: (() => void | Promise<void>)[] = []
    handedOver = items.some((item) => item.declaration.type !== 'library')
    try {
      const result = await write(deps, { plan, items, answers: new Map(answer.items.map((given) => [given.id, given])), bundle, checked }, undo)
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
