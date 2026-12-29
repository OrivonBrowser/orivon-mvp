// What a page's request to install a package adds to the steps of an install. The files are always fetched and checked against the hash the page
// named, a package id the page named must be the manifest's, and the one question is put by the page's own sheet instead of the panel: what Add
// grants is what the panel would have started on (`describeInstall`), so a package added from a page holds what the same package would
// from "Add from a site...". Nothing here asks, writes or removes: the runner does.
import { NO_DAILY_LIMIT } from '../../broker/grants/code-grant-storage.js'
import { compareVersions } from '../../broker/policy/update.js'
import type { BrokerUseMethods, BudgetHolding } from '../../broker/use-contracts.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import { amountAllows } from '../shell/question/question-rows.js'
import type { QuestionResult } from '../shell/question/question-spec.js'
import type { InstallPlan, InstallPlanDeps } from './install-plan.js'
import type { InstallRunDeps, InstallRunRequest, InstallRunResult } from './install-runner.js'
import { ADD_TO_BROWSER, describeInstall, readInstallAnswer } from './install-prompt.js'
import type { PromptAnswer, PromptContent, PromptItem, PromptRow } from './install-prompt.js'
import type { IntegrationsService } from './integrations-service.js'
import type { InstalledIcons } from './installed-icons.js'
import type { FetchedBundle } from './integration-bundles.js'
import { pageChanged, pageHashDiffers, pagePackageDiffers, pageVersionLower } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'
import { holdsKeys, installedOf, planUpdate } from './update-plan.js'
import { keepsKeysHere } from './kept-keys.js'
import type { UpdateItem } from './update-plan.js'
import { UPDATE_KEYS_GRANT_ID } from './planned-grants.js'
import { riskLevelOf } from '../consent/risk-scale.js'
import type { RiskLevel } from '../consent/risk-scale.js'
import { registryIdOf } from './cycle-check.js'

/** The refusals that say what this browser holds. A page is not told one of them without the person seeing it, nor apart from a Cancel. */
const SAYS_WHAT_IS_HELD: ReadonlySet<string> = new Set([
  'already-added', 'declared-differently', 'page-version-lower', 'package-name-held', 'other-bundle', 'kept-bundle', 'unreadable-entry', 'entry-past-cap', 'too-many-rows'
])

/** How an install ends for whoever asked. A page's call for what is held ends only once the person has closed a notice, as it does for a sheet: an answer with nothing shown would tell the page what is held. */
export async function answerForPage (deps: Pick<InstallRunDeps, 'ask'>, request: Pick<InstallRunRequest, 'page' | 'caller' | 'signal'>, result: InstallRunResult): Promise<InstallRunResult> {
  if (request.page === undefined || result.outcome !== 'refused' || !result.refusals.some((refusal) => SAYS_WHAT_IS_HELD.has(refusal.code))) return result
  const message = result.refusals.map((refusal) => refusal.words).join(' ')
  await deps.ask(request.caller, { kind: 'notice', title: 'Not added', message, buttons: ['OK'], cancelId: 0 }, request.signal).catch(() => undefined)
  return { outcome: 'cancelled', declined: true, refusals: result.refusals }
}

/** What the sheet is told of the version a page's install replaces. */
export interface PageUpdate {
  /** The version held, as its manifest said, when it said one. */
  readonly from: string | undefined
  /** The integrations of the version offered that the held one lacks or is another type from. */
  readonly newItems: ReadonlySet<number>
  /** The rows of `content` the held version did not have; every row of an integration the held version lacks. */
  readonly newRows: ReadonlySet<number>
  /** What the person made of each other row of the held version, by the row's choice id (`r<n>`): the answer to Add keeps it, and only a new row takes its default. */
  readonly kept: ReadonlyMap<string, KeptChoice>
  /** The Accounts of the version held that keep their keys in its own storage: it goes with the version, and the new one starts empty. */
  readonly losesKeys: readonly string[]
  /** The integrations of the version held that the version offered does not have: they are removed with it. */
  readonly dropped: readonly string[]
  /** What changes in a held integration that no row of the install question says: the code that holds keys is replaced, or it now supplies, reaches or does more. */
  readonly changes: readonly PageChange[]
}

/** One such change in words; a `risk` draws it as a row of that risk. */
export interface PageChange {
  readonly words: string
  readonly detail?: string
  readonly risk?: RiskLevel
}

/** One row of the version held as the person has it now: whether it is on, and the figure of a metered one (`null`: no limit). */
export interface KeptChoice {
  readonly on: boolean
  readonly amount?: number | null
}

/** Everything the sheet draws, which only the runner can say once the files are fetched and checked. */
export interface PageSheetAsk {
  readonly plan: InstallPlan
  readonly content: PromptContent
  /** The root hash of the files fetched, as the page named it. */
  readonly bundleHash: string
  /** The picture the package names, as a vetted `data:` URL. */
  readonly picture: string | undefined
  readonly update: PageUpdate | undefined
  /** AI agents are switched off and an agent is among the items: Add turns them on. */
  readonly turnsAgentsOn: boolean
}

/** The page's request, as the runner takes it. `sheet` resolves true only for a press of the sheet's own Add or Update. */
export interface PageInstall {
  /** The content identifier the address names itself: the root the manifest must be read from, never one a name, a key or a feed leads to. */
  readonly cid: string
  /** `sha256:<hex>`: what the files at the address must hash to. */
  readonly sha256: string
  /** The package id the page named, which must be the manifest's `id`. */
  readonly package: string | undefined
  /** The origin of the page that asked. */
  readonly askedBy: string
  readonly sheet: (ask: PageSheetAsk) => Promise<boolean>
}

/**
 * Why the plan is not the package the page named, or undefined. Checked before any file is fetched. A name the page names must be the manifest's `id` and
 * also the name the package takes: an `id` that no origin may claim (the browser's own `orivon.` names) gives the package its origin's name instead.
 */
export function pagePackageRefusal (deps: Pick<PageDeps, 'packageNames'>, plan: InstallPlan, page: PageInstall): RunRefusal | undefined {
  const taken = plan.package?.name
  if (page.package !== undefined && !(page.package === plan.read.manifest.id && page.package === taken)) return pagePackageDiffers(page.package, taken)
  // A page moves the package it asked for on to a later version, never back: the version offered must not sort before the one held.
  const replaces = plan.package?.replaces
  const held = replaces === undefined ? undefined : deps.packageNames.of(replaces)?.version
  const order = held === undefined ? 0 : compareVersions(plan.read.manifest.version, held)
  return order === null || order < 0 ? pageVersionLower(held ?? '', plan.read.manifest.version) : undefined
}

/** Why the files fetched are not the ones the page named, or undefined. */
export const pageHashRefusal = (root: string, page: PageInstall): RunRefusal | undefined => root === page.sha256 ? undefined : pageHashDiffers()

/** One row of the version held as the person has it now, read from the record of what they accepted and from the budgets they set; undefined when it cannot be read. */
export function keptChoice (row: PromptRow, record: IntegrationGrant | undefined, budgets: readonly BudgetHolding[]): KeptChoice | undefined {
  if (record === undefined) return undefined
  if (row.kind === 'grant') {
    const held = record.grants.find((grant) => grant.id === row.grant.id)
    return held === undefined ? undefined : { on: held.on }
  }
  if (row.group === undefined) return undefined
  const { code } = row.use
  const group = row.group.id
  const budget = budgets.find((each) => each.code === code && each.group === group)?.budget
  return { on: record.uses.some((use) => use.code === code && use.groups.includes(group)), ...(budget === undefined ? {} : { amount: budget === NO_DAILY_LIMIT ? null : budget }) }
}

/** The integrations of the version `replaces` holds, set against the version offered, and what the person made of each row both have. */
export function updateOf (deps: Pick<PageDeps, 'skipRunnableGate' | 'integrations' | 'packageNames' | 'use'>, plan: InstallPlan, content: PromptContent, root: string): PageUpdate | undefined {
  const from = plan.package?.replaces
  if (from === undefined) return undefined
  // The held rows are keyed by their old origin; the version offered keys the same declaration by its own.
  const held = installedOf(deps.integrations.entries(), from).map((row) => ({ ...row, id: registryIdOf(plan.origin, row.declaration) }))
  // The version offered is other content, so code that holds keys is other code unless a record says it runs from these very files.
  const moved = new Set(held.filter((row) => holdsKeys(row.declaration) && deps.integrations.grants.get(row.principal)?.bundleHash !== root).map((row) => row.id))
  const { items } = planUpdate(deps, held, plan, undefined, { root, moved })
  const newItems = new Set<number>()
  const newRows = new Set<number>()
  const kept = new Map<string, KeptChoice>()
  content.items.forEach((item, position) => {
    const change = items.find((each) => each.next?.id === item.id)
    if (change === undefined || change.kind === 'type-changed') newItems.add(position)
    const record = change === undefined || change.kind === 'type-changed' ? undefined : deps.integrations.grants.get(change.principal)
    const budgets = record === undefined ? [] : deps.use?.budgets.holdings(record.principal) ?? []
    content.rows.forEach((row, index) => {
      if (row.item !== position) return
      const isNew = change === undefined || change.kind === 'type-changed' || (change.kind === 'widened' && (row.kind === 'grant' ? change.grants.some((grant) => grant.id === row.grant.id) : change.uses.some((use) => use.code === row.use.code)))
      if (isNew) newRows.add(index)
      else {
        const choice = keptChoice(row, record, budgets)
        if (choice !== undefined) kept.set(`r${String(index)}`, choice)
      }
    })
  })
  const losesKeys = held.filter((row) => keepsKeysHere(row.declaration)).map((row) => row.declaration.name)
  const offered = new Set(plan.items.map((item) => item.id))
  const dropped = held.filter((row) => !offered.has(row.id)).map((row) => row.declaration.name)
  return { from: deps.packageNames.of(from)?.version, newItems, newRows, kept, changes: changesOf(items), losesKeys: [...new Set(losesKeys)], dropped: [...new Set(dropped)] }
}

/** The key-code row and the facts of each held integration the update changes, named when more than one is. */
function changesOf (items: readonly UpdateItem[]): readonly PageChange[] {
  const asked = items.filter((item) => item.kind === 'widened' || item.kind === 'type-changed')
  return asked.flatMap((item) => {
    const name = items.length > 1 && item.next !== undefined ? `${item.next.declaration.name}: ` : ''
    const key = item.grants.find((grant) => grant.id === UPDATE_KEYS_GRANT_ID)
    const replaced = key === undefined ? [] : [{ words: `${name}${key.words}`, ...(key.detail === undefined ? {} : { detail: key.detail }), risk: riskLevelOf(key.risk) }]
    return [...replaced, ...item.facts.map((fact) => ({ words: `${name}${fact}` }))]
  })
}

/**
 * What an Add on the sheet agrees to: every required row, and each optional one that starts on, with each metered row at the figure it starts at. A row
 * the version this replaces had too keeps what the person made of it: one they switched off stays off, one they switched on stays on, and a budget they set
 * stays; only a row that is new takes its default.
 */
export function addAnswer (content: PromptContent, update?: Pick<PageUpdate, 'kept'>): PromptAnswer {
  const choices = content.question.choices ?? []
  const was = (id: string): KeptChoice | undefined => update?.kept.get(id)
  const amounts = Object.fromEntries(choices.flatMap((choice) => {
    const figure = was(choice.id)?.amount
    return choice.amount === undefined ? [] : [[choice.id, figure !== undefined && amountAllows(choice.amount, figure) ? figure : choice.amount.value] as const]
  }))
  const on = (choice: (typeof choices)[number]): boolean => choice.fixed === true || (was(choice.id)?.on ?? choice.on === true)
  const result: QuestionResult = { response: ADD_TO_BROWSER, checkboxChecked: false, clicked: true, chosen: choices.filter(on).map((choice) => choice.id), amounts }
  return readInstallAnswer(content, result)
}

/** What a page's install reads of the runner's own dependencies. */
export interface PageDeps extends Pick<InstallPlanDeps, 'skipRunnableGate' | 'packageNames'> {
  readonly integrations: InstallPlanDeps['integrations'] & Pick<IntegrationsService, 'grants'>
  /** The budgets the person set on the version held, which an update keeps. */
  readonly use?: { readonly budgets: Pick<BrokerUseMethods['budgets'], 'holdings'> } | undefined
  readonly agentSwitch?: { readonly isOn: () => boolean } | undefined
  readonly icons?: Partial<Pick<InstalledIcons, 'pictureFromFetched'>> | undefined
  readonly replace?: ((origin: string) => Promise<boolean>) | undefined
}

/** What the sheet is told: the plan, the question the same install would have asked and what an update changes. */
export async function sheetAskOf (deps: PageDeps, plan: InstallPlan, shown: readonly PromptItem[], bundle: FetchedBundle, picture: string | undefined, listsMove?: string): Promise<PageSheetAsk> {
  const content = describeInstall({ origin: plan.origin, score: plan.score, items: shown })
  // An update turns nothing on that the person turned off.
  const turnsAgentsOn = plan.package?.replaces === undefined && deps.agentSwitch?.isOn() === false && shown.some((item) => item.type === 'ai-agent')
  const update = updateOf(deps, plan, content, bundle.tree.root)
  return { plan, content, bundleHash: bundle.tree.root, picture, update: update === undefined || listsMove === undefined ? update : { ...update, changes: [...update.changes, { words: listsMove }] }, turnsAgentsOn }
}

/**
 * What the sheet showed, as one line of text: the package, each integration with what refuses it, each row of the question, and what an update adds and keeps.
 * Two plans of the same files that make the same line put the same sheet in front of the person.
 */
function shownOf (ask: PageSheetAsk, fresh: readonly string[]): string {
  const { plan, content, update } = ask
  return JSON.stringify([
    plan.package?.name, plan.package?.replaces, fresh, ask.turnsAgentsOn, content.question,
    plan.items.map((item) => [item.id, item.declarationHash, item.refusals.map((refusal) => refusal.code)]),
    update === undefined ? null : [update.from, [...update.newItems], [...update.newRows], [...update.kept], update.changes, update.losesKeys, update.dropped]
  ])
}

/** What a page's sheet is asked beside the plan: the turn it waits outside of, and the plan again once it has the turn back. */
export interface PageWait {
  /** Runs the wait with the install's turn given up (`Turn.outside`). */
  readonly outside: <T>(wait: () => Promise<T>) => Promise<T>
  /** The plan of the same files against what is installed now, and the ids it would add; undefined when it no longer holds. */
  readonly again: () => Promise<{ readonly plan: InstallPlan, readonly fresh: readonly string[] } | undefined>
  readonly fresh: readonly string[]
  /** What the checks found of an Address list that gives the connected sites other addresses than the version held did. */
  readonly listsMove?: string | undefined
}

/**
 * The one question of a page's install, put by the page's sheet: the answer is an Add, or nothing is added. `shown` is every integration of the package.
 * The person decides outside the install's turn, so a removal queued meanwhile is not held for as long as they take; the plan is made again once the turn is
 * back, and an install whose sheet no longer says what it would do is refused, never added.
 */
export async function askPage (deps: PageDeps, page: PageInstall, plan: InstallPlan, shown: readonly PromptItem[], bundle: FetchedBundle | undefined, wait: PageWait): Promise<PromptAnswer | { readonly refused: RunRefusal }> {
  if (bundle === undefined) return { accepted: false }
  const path = plan.package?.record.info?.picture
  const picture = path === undefined ? undefined : await deps.icons?.pictureFromFetched?.(bundle, path, plan.package?.record.title ?? plan.origin, deps.integrations.entries())
  const ask = await sheetAskOf(deps, plan, shown, bundle, picture, wait.listsMove)
  if (!await wait.outside(async () => await page.sheet(ask))) return { accepted: false }
  const again = await wait.again()
  if (again === undefined || shownOf(await sheetAskOf(deps, again.plan, shown, bundle, picture, wait.listsMove), again.fresh) !== shownOf(ask, wait.fresh)) return { refused: pageChanged() }
  return addAnswer(ask.content, ask.update)
}

/** Takes away the version of the package that this install takes the place of, once the person has said yes; true when none is held or it is all gone. */
export async function replaceHeld (deps: Pick<PageDeps, 'replace'>, plan: InstallPlan): Promise<boolean> {
  const origin = plan.package?.replaces
  return origin === undefined || await deps.replace?.(origin) === true
}
