// What an install does once the plan is read: it fetches the site's files when an integration needs them, checks that each
// integration does what it says, asks the person once, and only then writes. Whatever was written is taken back when a
// later step fails, so a refusal leaves the browser as it was. Installs run one at a time.
import { asGiven, type AnswerJudge } from './build-answer.js'
import type { BrokerUseMethods } from '../../broker/use-contracts.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import type { PublisherRead } from '../../integrations/publisher.js'
import { add } from '../../integrations/registry-edit.js'
import type { RegistryEdit } from '../../integrations/registry-edit.js'
import { BROWSER_SCOPE, scopeOfKey } from '../../integrations/registry-model.js'
import type { EntryRef } from '../../integrations/registry-model.js'
import type { IntegrationIdentity } from '../../trust/integration-subject.js'
import type { ConnectionRating } from '../standards/connection-levels.js'
import type { DialogCaller } from '../consent/request-grant.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import type { LiveRegistry } from '../standards/live-registry.js'
import type { LibraryStore } from '../libraries/library-store.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import type { CarriedByBuild } from './carried-checks.js'
import type { ConformanceDeps } from './conformance-at-install.js'
import { answerOf, offered, titlesOf } from './code-grant-plan.js'
import { installCarried, isCarried } from './carried-extensions.js'
import type { SiteExtensions } from './carried-extensions.js'
import { buildInstallPlan } from './install-plan.js'
import type { InstallPlan, InstallPlanDeps, InstallPlanRequest, PlanItem } from './install-plan.js'
import { describeInstall, fits, readInstallAnswer, readsStartOnOf, walletAndWebOf } from './install-prompt.js'
import type { ItemAnswer, PromptAnswer, PromptItem, PromptSource } from './install-prompt.js'
import type { Refusal } from './install-refusals.js'
import { reportLeftOff } from './left-off-uses.js'
import type { InstalledIcons } from './installed-icons.js'
import type { FetchedBundle, IntegrationBundles } from './integration-bundles.js'
import type { IntegrationsService } from './integrations-service.js'
import { withAskEachTime } from './link-scheme-rows.js'
import { connectionsOf } from './install-connections.js'
import type { ApplyDeps } from './update-apply.js'
import { takePlaces } from '../../integrations/registry-replace.js'
import { checksBeside, heldVersion, keepPackage, newToThePerson } from './replaced-version.js'
import type { HeldVersion } from './replaced-version.js'
import { askPage, pagePackageRefusal, replaceHeld, saysWhatIsHeld } from './page-install.js'
import type { PageInstall, PageWait } from './page-install.js'
import { fetchFiles } from './fetch-files.js'
import { stageForPage } from './page-stage.js'
import type { StagedPage } from './page-stage.js'
import { pinEarly } from './early-pin.js'
import type { EarlyPin } from './early-pin.js'
import { checkAll } from './item-run-checks.js'
import type { CheckDeps, Checked } from './item-run-checks.js'
import { keepLibraries } from './library-items.js'
import { ownRowsOf } from './listed-origins.js'
import { liveOriginsOf } from './package-names.js'
import { oweBeforePin } from './remove-integration.js'
import { offerReplace } from './replace-offer.js'
import type { ReplaceOffer } from './replace-offer.js'
import { readSystemApps, startedBy } from './scheme-holder.js'
import type { AddedByBuild, SystemApp } from './scheme-holder.js'
import type { NodeHosting } from './node-hosting.js'
import type { ProviderCheckDeps } from './provider-checks.js'
import { publisherNotice } from './publisher-notice.js'
import type { PublisherReader } from './publisher-reader.js'
import { alreadyAdded, bundleUnavailable, declaredDifferently, duplicateRefusal, moduleInvalid, notSaved, tooLarge, tooMany, tooManyRows } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'
import { noteRefusedAdds } from './unread-problems.js'
import type { ReleasesOwed } from './releases-owed.js'
import { keptInRecord } from './planned-grants.js'
import { declaresCapabilities } from './principal-manifest.js'
import { acceptedKinds, clearHeldKinds, grantAtInstall } from './principal-grants.js'
import type { PrincipalBroker } from './principal-grants.js'
import { refusedNow } from './rules-at-write.js'
import { createTurns } from './turns.js'
import { takeBack } from './take-back.js'
import { usesBesideStandards } from './uses-beside.js'
import type { Turn, Turns } from './turns.js'

export interface InstallRunDeps extends InstallPlanDeps {
  readonly integrations: IntegrationsService
  readonly bundles: IntegrationBundles
  /** Vets the icon a declaration names, for the question that offers it. Absent, the question shows none. */
  readonly icons?: Pick<InstalledIcons, 'fromFetched'> & Partial<Pick<InstalledIcons, 'pictureFromFetched'>>
  readonly registry: Pick<LiveRegistry, 'install' | 'uninstall' | 'hold'>
  readonly use: Pick<BrokerUseMethods, 'grantPrincipal' | 'grantedPrincipal' | 'revokePrincipal' | 'restorePrincipal' | 'forgetPrincipal' | 'forgetCodeEverywhere' | 'budgets'>
  /** The grant ledger the capability kinds a declaration lists are written to, under the integration's principal. */
  readonly broker: PrincipalBroker
  readonly provider: ProviderCheckDeps
  readonly decoders?: ConformanceDeps['decoders']
  /** Where a library's module is kept for the next site that carries it. Absent in a run with no store. */
  readonly libraries?: Pick<LibraryStore, 'keep'>
  readonly invokeFor?: ConformanceDeps['invokeFor']
  /** The tests of one declaration beyond its code's own: those of the schemes a protocol serves that Orivon defines. Absent, a code is held to its module's vectors alone. */
  readonly extraConformance?: ConformanceDeps['extraConformance']
  /** Asks, once an installed Crypto or AI agent is added beside the one in use, whether it should take its place. Absent in a build that has none to ask for, which asks nothing. */
  readonly replaceOffer?: ReplaceOffer
  /** The program the system hands a scheme's links to. A protocol row for a scheme it names, or one the person has the browser ask about each time, is added idle, and only the person's answer to the replace offer makes it take those links. Absent, only an app the person chose or the browser asking holds a scheme. */
  readonly systemApp?: SystemApp
  /** Whether the build's own pre-install adds a protocol row for a scheme of a declaration: that row starts in use whatever program the system hands the scheme's links to. Given only to the pre-install's runner; absent, no row is the build's. */
  readonly addedByBuild?: AddedByBuild
  /** Which declarations the build carries and what it declares in place of what their test hosts would answer (`carried-checks.ts`): none of them starts a test host, and an Address list is pinned under the description the build gives. Given only to the pre-install's runner; absent, every check a person's install makes runs. */
  readonly carriedByBuild?: CarriedByBuild
  /** Judges the question's answer before it is acted on; given only to the pre-install's runner, for a packet that is not the build's wallet. */ readonly judge?: AnswerJudge
  /** The person's switch for AI agents. Adding an AI agent turns it on, and the question says so while it is off. Absent, an agent is added with the switch as it is. */
  readonly agentSwitch?: { readonly isOn: () => boolean, readonly turnOn: () => void }
  /** Starts the host of a page node for its tests. Absent, a page node cannot be tested and is refused. */
  readonly nodes?: NodeHosting | undefined
  /** The integration level of a node, by the identity the Web3 Score providers will file its row under once it is added; absent, the question says "Not rated". Never asked for an integration that is not a node. `origin` is the site that offers it. */
  readonly connectionOf?: ((identity: IntegrationIdentity, origin: string) => Promise<ConnectionRating | 'not rated'>) | undefined
  /** Removes what `origin` holds, for an install that takes the place of that version of its package (`PlanPackage.replaces`); true when it is all gone. Absent, such an install is refused. */
  readonly replace?: (origin: string) => Promise<boolean>
  /** The addresses the connected sites of a Crypto have now (`ApplyDeps.addressesHeld`): a version that takes its place from another origin may not move one. */
  readonly addressesHeld?: ApplyDeps['addressesHeld']
  /** Where the files are from when no site offers them: the question names it in place of the site. Absent for an install from a site. */
  readonly source?: PromptSource
  /** Asks in the calling tab's panel (`askCaller`). */
  readonly ask: (caller: DialogCaller | undefined, spec: QuestionSpec, signal?: AbortSignal) => Promise<QuestionResult>
  /** Reads who publishes the offering site, to record as the baseline every later check is compared with. Without it none is recorded. */
  readonly publisher?: PublisherReader
  /** Adds and updates the extensions a site carries, which the extension subsystem installs. Absent, a site's extension is refused as one this build cannot run. */
  readonly siteExtensions?: SiteExtensions | undefined
  /** Where a site that holds no row, the rows read whole, is written down before its files are pinned, so an install cut short after the pin leaves a release owed, found at the next start; the entry comes off the list before the rows are added. */
  readonly owed?: ReleasesOwed
  /** Asks the update of the site's integrations that are installed already, when the files a new one needs are another version of the ones they run. */
  readonly updates?: { readonly beforeInstall: (hintedUrl: string, caller?: DialogCaller, signal?: AbortSignal, added?: PlanItem[]) => Promise<'updated' | 'kept' | 'cancelled' | 'none' | { readonly refused: Refusal | RunRefusal }> }
}

export interface InstallRunRequest extends InstallPlanRequest {
  /** The tab the question is drawn in; absent, the tab in front. */
  readonly caller?: DialogCaller | undefined
  /** Withdraws the question and the download when the page that asked is gone. */
  readonly signal?: AbortSignal | undefined
  /** A page asked for this install: the files are held to the hash it named and the page's own sheet asks. */
  readonly page?: PageInstall | undefined
}

export type InstallRunResult =
  /** Every integration asked about is added, except an extension that was refused (the person is told so). `bundleHash` is set when the site's files were pinned for them. */
  | { readonly outcome: 'installed', readonly ids: readonly string[], readonly bundleHash: string | undefined }
  /** The person did not press 'Add to browser'. Nothing was written. */
  /** `declined`: the browser put a question or a notice to the person, and it was closed with nothing added. `refusals`: what the notice said. */
  | { readonly outcome: 'cancelled', readonly declined?: true, readonly refusals?: readonly (Refusal | RunRefusal)[] }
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

interface Writing {
  readonly plan: InstallPlan
  readonly items: readonly PlanItem[]
  readonly answers: ReadonlyMap<string, ItemAnswer>
  readonly bundle: FetchedBundle | undefined
  /** The pin made for a page node's tests, if one was; the bundle is not pinned again. */
  readonly pin: EarlyPin | undefined
  readonly checked: Checked
  /** Who publishes the site now, when it was read. */
  readonly publisher: PublisherRead | undefined
  /** What the person made of the version this one takes the place of, read before it went. */
  readonly held: HeldVersion | undefined
}

/** Writes in the order that leaves the least to take back: files, standards, code grants, records, and the rows last. `undo` holds what to take back, newest first. */
async function write (deps: InstallRunDeps, work: Writing, undo: (() => void | Promise<void>)[]): Promise<InstallRunResult> {
  const { plan, items, answers, bundle, pin, checked, publisher, held } = work
  // Read before anything is written: the system may take a moment to say, and the registry's change must not wait for it.
  // The system is not asked about a row the build adds: no program of the system holds its schemes (`heldSchemesOfRow`).
  const apps = await readSystemApps(deps.systemApp, items.flatMap((item) => item.entries).flatMap((input) => 'declaration' in input && input.declaration.type === 'protocol' && input.row === undefined && deps.addedByBuild?.(input.origin, input.declaration.id, input.key) !== true ? [input.key] : []))
  let bundleHash: string | undefined = pin?.hash()
  // A library is kept by its hash among the shared copies, so the site's bundle is pinned only for what else runs from it.
  if (bundleHash !== undefined && pin !== undefined) {
    undo.push(async () => { await pin.takeBack() })
  } else if (bundle !== undefined && items.some((item) => item.declaration.type !== 'library')) {
    const had = await deps.bundles.pinnedHash(plan.origin) !== undefined
    const owes = oweBeforePin(deps, plan.origin)
    const pinned = await deps.bundles.pin(bundle)
    if (!pinned.ok) {
      await bundle.discard()
      if (owes) deps.owed?.drop(plan.origin)
      return refused(bundleUnavailable(plan.origin, pinned.reason))
    }
    bundleHash = pinned.bundleHash
    if (!had) undo.push(async () => { await deps.bundles.release(plan.origin); if (owes) deps.owed?.drop(plan.origin) })
  }
  const installer = { official: false, host: plan.origin }
  for (const item of items) {
    const module = checked.modules.get(item.id)
    if (module === undefined) continue
    const known = deps.standards.view.lookup(module.code) !== null
    const installed = deps.registry.install(module, installer)
    if (!installed.ok) return refused(moduleInvalid(item.files[0] ?? module.code, installed.errors[0] ?? 'it cannot be added'))
    if (!known) undo.push(() => { deps.registry.uninstall(module.code, installer) })
  }
  const at = deps.now()
  for (const item of items) {
    const given = item.asksNothing ? { id: item.id, grants: [], uses: [] } satisfies ItemAnswer : answers.get(item.id)
    if (given === undefined || item.principal === null) return refused(notSaved())
    // The rules as they stand now, not as the plan read them: a standard that arrived while the person was asked may refuse a use the plan allowed, and nothing judges what is written after it.
    const refusals = refusedNow(item.declaration, deps.standards, item.leftOff)
    if (refusals.length > 0) return refused(...refusals)
    const principal = item.principal
    // The code grants and capability kinds a take-back that failed left for this principal, whatever its declaration lists, are not this install's: it starts from none, and one that cannot clear them is not saved.
    try { deps.use.forgetPrincipal(principal); await clearHeldKinds(deps.broker, principal) } catch (error) {
      console.warn(`[integrations] the permissions held for an integration could not be cleared before it was added: ${String(error)}`)
      noteProblem({ area: 'integration', summary: 'An integration was not added because permissions held for it from before could not be cleared.', code: 'install-grants-not-cleared' })
      return refused(notSaved())
    }
    deps.use.grantPrincipal(principal, offered(item.uses, plan.origin), answerOf(given), { askedAtInstall: true })
    undo.push(() => { deps.use.forgetPrincipal(principal) })
    // The kinds the declaration lists are granted as the person accepted them, over exactly the patterns it names; the record holds none of them.
    if (declaresCapabilities(item.declaration)) {
      undo.push(async () => { await deps.broker.forgetOrigin(principal) })
      await grantAtInstall(deps.broker, principal, item.declaration, plan.read.manifest.version, acceptedKinds(item.declaration, given.grants))
    }
    const report = checked.reports.get(item.id)
    const pins = checked.lists.get(item.id)
    const record: IntegrationGrant = {
      principal,
      origin: plan.origin,
      declarationId: item.declaration.id,
      type: item.declaration.type,
      scope: item.declaration.type === 'tunnel' ? scopeOfKey(item.entries[0]?.key ?? BROWSER_SCOPE) : BROWSER_SCOPE,
      grants: keptInRecord(given.grants),
      uses: given.uses,
      providerOverrides: held?.providers.get(item.declaration.id) ?? {},
      declarationHash: item.declarationHash,
      ...(bundleHash === undefined ? {} : { bundleHash }),
      version: plan.read.manifest.version,
      ...(report === undefined ? {} : { conformance: { ...report, at } }),
      ...(pins === undefined ? {} : { listPins: pins }),
      // A read that was not proven records nothing and stops the integration until the person accepts who publishes it.
      ...(publisher?.ok === true ? { publisher: publisher.publisher } : {}),
      ...(publisher?.ok === false ? { stopped: { reason: 'not-recorded' as const, at } } : {}),
      grantedAt: at
    }
    deps.integrations.grants.put(record)
    undo.push(() => { deps.integrations.grants.delete(principal) })
  }
  // The package's record goes with the rows: the name the site holds is kept as the rows are, and put back with them.
  const restoreNames = keepPackage(deps, plan)
  if (restoreNames === undefined) return refused(notSaved())
  undo.push(restoreNames)
  // The rules once more over every item, nothing awaited before the row's write: a standard that arrived during the waits above may refuse a use that was judged before, and would be live until the next change.
  for (const item of items) { const stale = refusedNow(item.declaration, deps.standards, item.leftOff); if (stale.length > 0) return refused(...stale) }
  // The person chose to keep something from this site, a library alone included, so nothing it was owed before may be released by what they kept: the site comes off the list before the rows are written
  // (a crash between leaves no library beside an entry) and goes back if they are not. One that cannot come off the list refuses the install: a start releases every library a listed site holds (`add` says when an entry was not saved).
  const wasOwed = deps.owed?.holds(plan.origin) === true
  const dropped = wasOwed && deps.owed?.drop(plan.origin) === true
  if (wasOwed && !dropped) return refused(notSaved())
  let written = false
  try {
    // The package's name was kept above, so a package the build's list pairs with this site is told from a site's own claims as the rows are placed: it stands after the browser's own and ahead of a person's.
    const own = ownRowsOf(deps.packageNames)
    const result = deps.integrations.change((rows) => {
      let edit: RegistryEdit = { ok: true, entries: rows }
      for (const input of items.flatMap((item) => item.entries)) {
        if (!edit.ok) break
        if (!input.builtIn && input.declaration.type === 'link-scheme') {
          edit = withAskEachTime(edit.entries, input.key)
          if (!edit.ok) break
        }
        edit = add(edit.entries, startedBy(edit.entries, input, apps, deps.addedByBuild), own)
      }
      return edit.ok && held !== undefined ? { ok: true, entries: takePlaces(edit.entries, held.places, held.from, plan.origin) } : edit
    })
    written = result.ok
    if (!result.ok) {
      const names = items.map((item) => item.declaration.name).join(', ')
      return refused(result.reason === 'duplicate' ? duplicateRefusal(deps.integrations, items, names) : result.reason === 'full' ? tooManyRows(names) : notSaved())
    }
  } finally {
    if (dropped && !written) deps.owed?.add(plan.origin)
  }
  if (deps.libraries !== undefined && bundle !== undefined) {
    // Once the bundle is pinned its staging is gone, so the module is read from the pin; a bundle that was not pinned is still staged.
    const read = async (path: string, maxBytes: number): Promise<Uint8Array | undefined> => bundleHash === undefined ? await deps.bundles.readFetched(bundle, path, maxBytes) : await deps.bundles.readFile(plan.origin, path)
    await keepLibraries(deps.libraries, plan.origin, items.map((item) => item.declaration), { origin: plan.origin, read })
  }
  return { outcome: 'installed', ids: items.map((item) => item.id), bundleHash }
}

async function askAbout (deps: InstallRunDeps, request: InstallRunRequest, plan: InstallPlan, shown: readonly PromptItem[]): Promise<ReturnType<AnswerJudge>> {
  const turnsAgentsOn = deps.agentSwitch?.isOn() === false && shown.some((item) => item.type === 'ai-agent')
  const content = describeInstall({ origin: plan.origin, score: plan.score, items: shown, ...(turnsAgentsOn ? { turnsAgentsOn } : {}), ...(deps.source === undefined ? {} : { source: deps.source }) })
  return (deps.judge ?? asGiven)(shown, readInstallAnswer(content, await deps.ask(request.caller, content.question, request.signal)))
}

/** What one turn of an install produced; `items` is what was written, so the replace offer can be asked once the turn is released. */
interface Done {
  readonly result: InstallRunResult
  readonly items: readonly PlanItem[]
  /** The items an update that ran first changed: the replace offer is made for them with the items, once the turn is released. */
  readonly updated: readonly PlanItem[]
  /** Why an extension of the request was refused while the rest was added: the person is told once the turn is released. */
  readonly notAdded?: string
  /** What the person is told once the turn is released, when what was added is held off because its publisher was not proven. */
  readonly held?: QuestionSpec | undefined
}

/** What an install holds besides the request while it runs: the turn it may give up while the person decides, and the files a page's install staged before it read what is installed. */
interface Step {
  readonly turn: Turn
  readonly early: StagedPage | undefined
}

async function installOnce (deps: InstallRunDeps, request: InstallRunRequest, turn: Turn): Promise<Done> {
  // A page's install stages the files and holds them to the hash first, so what it answers before any plan says nothing of what is installed.
  const early = request.page === undefined ? undefined : await stageForPage(deps, request, request.page)
  if (early !== undefined && 'refusal' in early) return { result: refused(early.refusal), items: [], updated: [] }
  try {
    return await installPlan(deps, early === undefined ? request : { ...request, read: early.read }, { turn, early })
  } finally {
    await early?.release()
  }
}

async function installPlan (deps: InstallRunDeps, request: InstallRunRequest, step: Step): Promise<Done> {
  const planned = await buildInstallPlan(deps, request)
  if (!planned.ok) return { result: refused(planned.refusal), items: [], updated: [] }
  const { plan } = planned
  const blocked = plan.items.flatMap((item) => item.refusals)
  if (blocked.length > 0) {
    noteRefusedAdds(blocked.map((refusal) => refusal.code))
    return { result: refused(...blocked), items: [], updated: [] }
  }
  const wrong = request.page === undefined ? undefined : pagePackageRefusal(deps, plan, request.page)
  if (wrong !== undefined) return { result: refused(wrong), items: [], updated: [] }
  const carried = plan.items.filter(isCarried)
  if (carried.length === 0) return await installPlanned(deps, request, plan, step)
  // A version that takes another's place keeps the name only once that one is gone, so a second look at the plan still finds it.
  if (plan.package?.replaces !== undefined) {
    const moved = await installWithCarried(deps, request, plan, carried, step)
    if (moved.result.outcome === 'installed' && plan.items.every(isCarried)) keepPackage(deps, plan)
    return moved
  }
  // An extension is added by the extension subsystem, which keeps no name of its own, so the site's package is kept first. It is put back
  // only when the site holds nothing afterwards: an extension that was added stays in the package.
  const restoreNames = keepPackage(deps, plan)
  if (restoreNames === undefined) return { result: refused(notSaved()), items: [], updated: [] }
  const done = await installWithCarried(deps, request, plan, carried, step)
  if (done.result.outcome !== 'installed' && !liveOriginsOf(deps.integrations).has(plan.origin)) restoreNames()
  return done
}

/** The install of a plan that carries extensions: what asks nothing waits for the extension's yes, and what asks a question of its own goes first. */
async function installWithCarried (deps: InstallRunDeps, request: InstallRunRequest, plan: InstallPlan, carried: readonly PlanItem[], step: Step): Promise<Done> {
  const rest = { ...plan, items: plan.items.filter((item) => !isCarried(item)) }
  // A version that replaces another moves its extensions last, once the person has said yes to the sheet.
  const quiet = plan.package?.replaces === undefined && rest.items.length > 0 && rest.items.every((item) => item.asksNothing)
  if (quiet) {
    const extensions = await installCarried(deps, plan, carried, request)
    if (extensions.outcome !== 'installed') return { result: extensions, items: [], updated: [] }
    const first = await installPlanned(deps, request, rest, step)
    if (first.result.outcome !== 'installed') return first
    return { ...first, result: { ...first.result, ids: [...extensions.ids, ...first.result.ids] }, ...(extensions.notAdded === undefined ? {} : { notAdded: extensions.notAdded }) }
  }
  const first = rest.items.length === 0 ? undefined : await installPlanned(deps, request, rest, step)
  if (first !== undefined && first.result.outcome !== 'installed') return first
  const extensions = await installCarried(deps, plan, carried, request)
  if (first === undefined) {
    if (extensions.outcome !== 'installed') return { result: extensions, items: [], updated: [] }
    return { result: { outcome: 'installed', ids: extensions.ids, bundleHash: undefined }, items: [], updated: [], ...(extensions.notAdded === undefined ? {} : { notAdded: extensions.notAdded }) }
  }
  const base = first.result
  if (base.outcome !== 'installed') return first
  if (extensions.outcome !== 'installed') {
    return extensions.outcome === 'refused' ? { ...first, notAdded: extensions.refusals.map((refusal) => refusal.words).join(' ') } : first
  }
  return { ...first, result: { ...base, ids: [...base.ids, ...extensions.ids] }, ...(extensions.notAdded === undefined ? {} : { notAdded: extensions.notAdded }) }
}

/** What a page's sheet waits with: the turn it gives up while the person decides, and the plan of the same files made again against what is installed once the turn is back. */
function waitFor (deps: InstallRunDeps, request: InstallRunRequest, plan: InstallPlan, items: readonly PlanItem[], turn: Turn): PageWait {
  return {
    outside: turn.outside,
    fresh: items.map((item) => item.id),
    again: async () => {
      const built = await buildInstallPlan(deps, { ...request, read: plan.read })
      if (!built.ok) return undefined
      // An extension asks its own question, so the sheet's plan is made without it, both times.
      const again = { ...built.plan, items: built.plan.items.filter((item) => !isCarried(item)) }
      const next = newItems(deps, again)
      return next.refusals.length === 0 ? { plan: again, fresh: next.items.map((item) => item.id) } : undefined
    }
  }
}

/** The install of the plan's items that the integrations host runs: the question, the checks and the writes. */
async function installPlanned (deps: InstallRunDeps, request: InstallRunRequest, plan: InstallPlan, step: Step): Promise<Done> {
  const updated: PlanItem[] = []
  const done = (result: InstallRunResult, items: readonly PlanItem[] = []): Done => ({ result, items, updated })
  const fresh = newItems(deps, plan)
  if (fresh.refusals.length > 0) return done(refused(...fresh.refusals))
  const { items } = fresh
  let fetched = await fetchFiles(deps, plan, items, request, step.early)
  if ('refusal' in fetched && fetched.refusal.code === 'other-bundle' && deps.updates !== undefined) {
    const first = await deps.updates.beforeInstall(request.hintedUrl, request.caller, request.signal, updated)
    if (typeof first === 'object') return done(refused(first.refused))
    if (first === 'cancelled') return done({ outcome: 'cancelled', declined: true })
    if (first === 'updated') fetched = await fetchFiles(deps, plan, items, request)
  }
  if ('refusal' in fetched) return done(refused(fetched.refusal))
  const { bundle } = fetched
  const pin = bundle === undefined ? undefined : pinEarly(deps, plan, bundle)
  let handedOver = false
  try {
    const beforeChecks = await checksBeside(deps, plan, items)
    if ('refusal' in beforeChecks) return done(refused(beforeChecks.refusal))
    const checked = await checkAll(beforeChecks, plan, items, bundle, pin)
    if ('refusal' in checked) return done(refused(checked.refusal))
    const connections = await connectionsOf(deps, plan.origin, bundle?.tree.root, items)
    const beside = usesBesideStandards(deps.standards, items, checked.modules, plan.origin)
    // A page's sheet lists every integration of the package, whether or not it asks anything.
    const asked = request.page === undefined ? beside.items.filter((item) => !item.asksNothing) : beside.items
    // Only a question about one integration shows an icon: with several there is no one name for it to stand beside.
    const icon = asked.length === 1 && bundle !== undefined && asked[0] !== undefined ? await deps.icons?.fromFetched(bundle, asked[0].declaration, deps.integrations.entries()) : undefined
    const shown: PromptItem[] = asked.map((item) => ({
      id: item.id,
      name: item.declaration.name,
      type: item.declaration.type,
      grants: item.grants,
      uses: item.uses,
      ...(item.leftOff.length === 0 ? {} : { leftOff: item.leftOff.map((left) => left.words) }),
      titles: titlesOf(beside.standards, item.uses),
      conformance: checked.reports.get(item.id),
      ...readsStartOnOf(item.declaration.type), ...walletAndWebOf(item.declaration.type, item.uses),
      ...(item.declaration.type === 'network-node' ? { connection: connections.get(item.id) ?? 'not rated' } : {}),
      ...(item.declaration.type === 'name-resolution' ? { namespaces: item.declaration.namespaces } : {}),
      ...(icon === undefined ? {} : { icon })
    }))
    if (!fits(shown)) {
      const alone = shown.find((item) => !fits([item]))
      return done(refused(alone === undefined ? tooMany(shown.map((item) => item.name)) : tooLarge(alone.name)))
    }
    // What asks nothing is added with the rest, or alone with no question at all.
    const answer = request.page !== undefined ? await askPage(deps, request.page, plan, shown, bundle, waitFor(deps, request, plan, items, step.turn)) : shown.length === 0 ? { accepted: true as const, items: [] } : await askAbout(deps, request, plan, shown)
    if ('refused' in answer) return done(refused(answer.refused))
    if (!answer.accepted || request.signal?.aborted === true) return done({ outcome: 'cancelled' })
    const undo: (() => void | Promise<void>)[] = []
    handedOver = items.some((item) => item.declaration.type !== 'library')
    const release = deps.registry.hold()
    try {
      const publisher = deps.publisher === undefined ? undefined : await deps.publisher(plan.origin, request.signal)
      // Only now that everything is checked and the person said yes: the version this one takes the place of goes, and it is not put back.
      const from = plan.package?.replaces
      const previous = from === undefined ? undefined : heldVersion(deps.integrations, from)
      if (!await replaceHeld(deps, plan)) {
        handedOver = false
        return done(refused(notSaved()))
      }
      const result = await write(deps, { plan, items: beside.items, answers: new Map(answer.items.map((given) => [given.id, given])), bundle, pin, checked, publisher, held: previous }, undo)
      if (result.outcome !== 'installed') await takeBack(undo)
      else {
        for (const item of items) if (item.principal !== null) reportLeftOff(item.principal, item.declaration.type, item.leftOff)
        if (from === undefined && items.some((item) => item.declaration.type === 'ai-agent')) deps.agentSwitch?.turnOn() // whoever adds an agent has chosen to have one: the question said so, and its Add turns them on
      }
      return result.outcome === 'installed' ? { ...done(result, newToThePerson(items, previous)), held: publisherNotice(plan.origin, items.map((item) => item.declaration.name), publisher) } : done(result, items)
    } catch (error) {
      console.warn(`[integrations] an install was taken back: ${String(error)}`)
      await takeBack(undo)
      return done(refused(notSaved()))
    } finally {
      release()
    }
  } finally {
    if (bundle !== undefined && !handedOver) {
      await pin?.takeBack()
      await bundle.discard()
    }
  }
}

/** `turns` is shared with the removals of the same profile, so an install and a removal never overlap. */
export function createInstallRunner (deps: InstallRunDeps, turns: Turns = createTurns()): InstallRunner {
  return {
    install: async (request) => {
      const finished = await turns(async (turn) => await installOnce(deps, request, turn))
      if (finished.notAdded !== undefined) await deps.ask(request.caller, { kind: 'notice', title: 'Not added', message: finished.notAdded, buttons: ['OK'], cancelId: 0 }, request.signal).catch(() => undefined)
      if (finished.held !== undefined) await deps.ask(request.caller, finished.held, request.signal).catch(() => undefined)
      if (finished.result.outcome === 'installed') {
        await offerReplace(deps.replaceOffer, request.caller, request.signal, [...finished.updated, ...finished.items])
        return finished.result
      }
      if (finished.updated.length > 0) await offerReplace(deps.replaceOffer, request.caller, request.signal, finished.updated)
      const { result } = finished
      if (request.page === undefined || result.outcome !== 'refused' || !saysWhatIsHeld(result.refusals)) return result
      // A page's call ends only once the person has closed this, as it does for a sheet: an answer with nothing shown would tell the page what is held.
      const message = result.refusals.map((refusal) => refusal.words).join(' ')
      await deps.ask(request.caller, { kind: 'notice', title: 'Not added', message, buttons: ['OK'], cancelId: 0 }, request.signal).catch(() => undefined)
      return { outcome: 'cancelled', declined: true, refusals: result.refusals }
    }
  }
}
