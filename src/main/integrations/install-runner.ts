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
import type { ConnectionRating } from '../standards/connection-levels.js'
import type { StandardModule } from '../../standards/module-format.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import type { DialogCaller } from '../consent/request-grant.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import type { LiveRegistry } from '../standards/live-registry.js'
import type { LibraryStore } from '../libraries/library-store.js'
import type { ConformanceDeps } from './conformance-at-install.js'
import { withSiteStandards } from './conformance-at-install.js'
import { buildInstallPlan } from './install-plan.js'
import type { InstallPlan, InstallPlanDeps, InstallPlanRequest, PlanItem } from './install-plan.js'
import { describeInstall, fits, readInstallAnswer } from './install-prompt.js'
import type { ItemAnswer, PromptAnswer, PromptItem } from './install-prompt.js'
import type { Refusal } from './install-refusals.js'
import type { FetchedBundle, IntegrationBundles, PinResult } from './integration-bundles.js'
import type { IntegrationsService } from './integrations-service.js'
import { withAskEachTime } from './link-scheme-rows.js'
import { checkComponent } from './component-checks.js'
import { checkLibrary, keepLibraries } from './library-items.js'
import { checkItem } from './item-checks.js'
import type { NodeHosting } from './node-hosting.js'
import { REACH_CLASS_BY_TYPE } from './reach-tables.js'
import type { ProviderCheckDeps } from './provider-checks.js'
import { alreadyAdded, bundleUnavailable, declaredDifferently, fileMissing, moduleInvalid, notSaved, otherBundle, tooLarge, tooMany } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'
import { offerRestart } from './restart-offer.js'
import type { RestartOffer } from './restart-offer.js'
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
  /** Offers the restart a new namespace needs. Absent in a build that cannot start again, which offers none. */
  readonly restartOffer?: RestartOffer
  /** Starts the host of a page node for its tests. Absent, a page node cannot be tested and is refused. */
  readonly nodes?: NodeHosting | undefined
  /** How well connected the content a node runs from is, by the hash it will be pinned under; absent, the question says "Not rated". Never asked for an integration that is not a node. */
  readonly connectionOf?: ((bundleHash: string) => Promise<ConnectionRating | 'not rated'>) | undefined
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
  | { readonly outcome: 'installed', readonly ids: readonly string[], readonly bundleHash: string | undefined, readonly restartFor?: readonly string[] }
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

/**
 * The pin a page node's tests need before the person is asked: its host serves the bundle from the integrations' store, so the
 * bundle is pinned first and taken back with the rest when nothing is added. A pin another record of the origin holds stays.
 */
interface EarlyPin {
  readonly ensure: () => Promise<PinResult>
  /** The hash pinned, once it is. */
  readonly hash: () => string | undefined
  /** Releases the origin's bundle, unless a record of the origin holds one. */
  readonly takeBack: () => Promise<void>
}

function pinEarly (deps: InstallRunDeps, plan: InstallPlan, bundle: FetchedBundle): EarlyPin {
  let pinning: Promise<PinResult> | undefined
  let hash: string | undefined
  let held = false
  return {
    ensure: async () => await (pinning ??= (async () => {
      held = deps.integrations.grants.list().some((grant) => grant.origin === plan.origin && grant.bundleHash !== undefined)
      const pinned = await deps.bundles.pin(bundle)
      if (pinned.ok) hash = pinned.bundleHash
      return pinned
    })()),
    hash: () => hash,
    takeBack: async () => { if (!held && hash !== undefined) await deps.bundles.release(plan.origin) }
  }
}

/**
 * What each item proves before the person is asked: its provider answers, its module is the declared file, its vectors pass. The
 * first refusal ends the run. The standards of the site come first, so a node of the site is tested against the code the site
 * defines in the same step, in the host and for the vectors alike.
 */
async function checkAll (deps: InstallRunDeps, plan: InstallPlan, items: readonly PlanItem[], bundle: FetchedBundle | undefined, pin: EarlyPin | undefined): Promise<Checked | { readonly refusal: RunRefusal }> {
  const { nodes } = deps
  let nodeView: StandardRegistryView = deps.standards.view
  const conformance: ConformanceDeps = {
    files: {
      origin: plan.origin,
      // Pinning for a node's tests moves the staged files into the store, so a later item reads its file from the pin.
      read: async (path, maxBytes) => {
        if (bundle === undefined) return undefined
        const staged = await deps.bundles.readFetched(bundle, path, maxBytes)
        if (staged !== undefined || pin?.hash() === undefined || !deps.bundles.hasFetched(bundle, path)) return staged
        const pinned = await deps.bundles.readFile(plan.origin, path)
        return pinned === undefined || pinned.byteLength > maxBytes ? undefined : pinned
      }
    },
    decoders: deps.decoders,
    registry: deps.standards.view,
    invokeFor: deps.invokeFor,
    startNode: nodes === undefined ? undefined : async (declaration) => {
      if (pin === undefined) return { ok: false, reason: 'the site\'s files were not downloaded' }
      const pinned = await pin.ensure()
      return pinned.ok ? await nodes.start({ origin: plan.origin, declaration, bundleHash: pinned.bundleHash, registry: nodeView }) : { ok: false, reason: pinned.reason }
    }
  }
  const modules = new Map<string, StandardModule>()
  const reports = new Map<string, ConformanceReport>()
  const standardsFirst = [...items.filter((item) => item.declaration.type === 'standard'), ...items.filter((item) => item.declaration.type !== 'standard')]
  for (const item of standardsFirst) {
    const refused = await checkComponent(item.declaration, conformance.files, REACH_CLASS_BY_TYPE[item.declaration.type] === 'egress') ?? await checkLibrary(item.declaration, conformance.files)
    if (refused !== undefined) return { refusal: refused }
    const checked = await checkItem(item.declaration, { provider: deps.provider, conformance: item.declaration.type === 'network-node' ? { ...conformance, registry: nodeView } : conformance })
    if (!checked.ok) return { refusal: checked.refusal }
    if (checked.module !== undefined) {
      modules.set(item.id, checked.module)
      nodeView = withSiteStandards(deps.standards.view, modules.values())
    }
    if (checked.conformance !== undefined) reports.set(item.id, checked.conformance)
  }
  return { modules, reports }
}

interface Writing {
  readonly plan: InstallPlan
  readonly items: readonly PlanItem[]
  readonly answers: ReadonlyMap<string, ItemAnswer>
  readonly bundle: FetchedBundle | undefined
  /** The pin made for a page node's tests, if one was; the bundle is not pinned again. */
  readonly pin: EarlyPin | undefined
  readonly checked: Checked
}

/** Writes in the order that leaves the least to take back: files, standards, code grants, records, and the rows last. `undo` holds what to take back, newest first. */
async function write (deps: InstallRunDeps, work: Writing, undo: (() => void | Promise<void>)[]): Promise<InstallRunResult> {
  const { plan, items, answers, bundle, pin, checked } = work
  let bundleHash: string | undefined = pin?.hash()
  // A library is kept by its hash among the shared copies, so the site's bundle is pinned only for what else runs from it.
  if (bundleHash !== undefined && pin !== undefined) {
    undo.push(async () => { await pin.takeBack() })
  } else if (bundle !== undefined && items.some((item) => item.declaration.type !== 'library')) {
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

/** What the Web3 Score providers say of the content a node runs from, which they file under the hash it is pinned by. A provider that cannot be asked leaves it unrated. */
async function connectionOf (deps: InstallRunDeps, bundleHash: string): Promise<ConnectionRating | 'not rated'> {
  try {
    return await deps.connectionOf?.(bundleHash) ?? 'not rated'
  } catch {
    return 'not rated'
  }
}

/** What one turn of an install produced; `items` is what was written, so the restart question can be asked once the turn is released. */
interface Done {
  readonly result: InstallRunResult
  readonly items: readonly PlanItem[]
}

async function installOnce (deps: InstallRunDeps, request: InstallRunRequest): Promise<Done> {
  const done = (result: InstallRunResult, items: readonly PlanItem[] = []): Done => ({ result, items })
  const planned = await buildInstallPlan(deps, request)
  if (!planned.ok) return done(refused(planned.refusal))
  const { plan } = planned
  const blocked = plan.items.flatMap((item) => item.refusals)
  if (blocked.length > 0) return done(refused(...blocked))
  const fresh = newItems(deps, plan)
  if (fresh.refusals.length > 0) return done(refused(...fresh.refusals))
  const { items } = fresh
  const fetched = await fetchFiles(deps, plan, items, request)
  if ('refusal' in fetched) return done(refused(fetched.refusal))
  const { bundle } = fetched
  const pin = bundle === undefined ? undefined : pinEarly(deps, plan, bundle)
  let handedOver = false
  try {
    const checked = await checkAll(deps, plan, items, bundle, pin)
    if ('refusal' in checked) return done(refused(checked.refusal))
    const connection = bundle !== undefined && items.some((item) => item.declaration.type === 'network-node') ? await connectionOf(deps, bundle.tree.root) : 'not rated'
    const shown: PromptItem[] = items.filter((item) => !item.asksNothing).map((item) => ({
      id: item.id,
      name: item.declaration.name,
      type: item.declaration.type,
      grants: item.grants,
      uses: item.uses,
      titles: titlesOf(deps, item),
      conformance: checked.reports.get(item.id),
      ...(item.declaration.type === 'network-node' ? { connection } : {})
    }))
    if (!fits(shown)) {
      const alone = shown.find((item) => !fits([item]))
      return done(refused(alone === undefined ? tooMany(shown.map((item) => item.name)) : tooLarge(alone.name)))
    }
    // What asks nothing is added with the rest, or alone with no question at all.
    const answer: PromptAnswer = shown.length === 0 ? { accepted: true, items: [] } : await askAbout(deps, request, plan, shown)
    if (!answer.accepted || request.signal?.aborted === true) return done({ outcome: 'cancelled' })
    const undo: (() => void | Promise<void>)[] = []
    handedOver = items.some((item) => item.declaration.type !== 'library')
    try {
      const result = await write(deps, { plan, items, answers: new Map(answer.items.map((given) => [given.id, given])), bundle, pin, checked }, undo)
      if (result.outcome !== 'installed') await takeBack(undo)
      return done(result, items)
    } catch (error) {
      console.warn(`[integrations] an install was taken back: ${String(error)}`)
      await takeBack(undo)
      return done(refused(notSaved()))
    }
  } finally {
    if (bundle !== undefined && !handedOver) {
      await pin?.takeBack()
      await bundle.discard()
    }
  }
}

/** The result of an install that wrote, with the namespaces that open after a restart when the person was told. Asked after the write: what the answer is never undoes it. */
async function withRestartOffer (deps: InstallRunDeps, request: InstallRunRequest, items: readonly PlanItem[], result: Extract<InstallRunResult, { outcome: 'installed' }>): Promise<InstallRunResult> {
  if (deps.restartOffer === undefined) return result
  const restartFor = await offerRestart(deps.restartOffer, deps.ask, items, request.caller, request.signal)
  return restartFor.length === 0 ? result : { ...result, restartFor }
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
  return {
    install: async (request) => {
      const finished = await turns(async () => await installOnce(deps, request))
      return finished.result.outcome === 'installed' ? await withRestartOffer(deps, request, finished.items, finished.result) : finished.result
    }
  }
}
