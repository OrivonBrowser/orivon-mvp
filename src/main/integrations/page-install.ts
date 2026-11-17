// What a page's request to install a package adds to the steps of an install. The files are always fetched and checked against the hash the page
// named, a package id the page named must be the manifest's, and the one question is put by the page's own sheet instead of the panel: what Add
// grants is what the panel would have started on (`describeInstall`), so a package added from a page holds what the same package would
// from "Add from a site...". Nothing here asks, writes or removes: the runner does.
import type { QuestionResult } from '../shell/question/question-spec.js'
import type { InstallPlan, InstallPlanDeps } from './install-plan.js'
import { ADD_TO_BROWSER, describeInstall, readInstallAnswer } from './install-prompt.js'
import type { PromptAnswer, PromptContent, PromptItem } from './install-prompt.js'
import type { InstalledIcons } from './installed-icons.js'
import type { FetchedBundle } from './integration-bundles.js'
import { pageHashDiffers, pagePackageDiffers } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'
import { installedOf, planUpdate } from './update-plan.js'
import { registryIdOf } from './cycle-check.js'

/** What the sheet is told of the version a page's install replaces. */
export interface PageUpdate {
  /** The version held, as its manifest said, when it said one. */
  readonly from: string | undefined
  /** The integrations of the version offered that the held one lacks or is another type from. */
  readonly newItems: ReadonlySet<number>
  /** The rows of `content` the held version did not have; every row of an integration the held version lacks. */
  readonly newRows: ReadonlySet<number>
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
export function pagePackageRefusal (plan: InstallPlan, page: PageInstall): RunRefusal | undefined {
  const taken = plan.package?.name
  return page.package === undefined || (page.package === plan.read.manifest.id && page.package === taken) ? undefined : pagePackageDiffers(page.package, taken)
}

/** Why the files fetched are not the ones the page named, or undefined. */
export const pageHashRefusal = (root: string, page: PageInstall): RunRefusal | undefined => root === page.sha256 ? undefined : pageHashDiffers()

/** The integrations of the version `replaces` holds, set against the version offered. */
export function updateOf (deps: Pick<InstallPlanDeps, 'skipRunnableGate' | 'integrations' | 'packageNames'>, plan: InstallPlan, content: PromptContent): PageUpdate | undefined {
  const from = plan.package?.replaces
  if (from === undefined) return undefined
  // The held rows are keyed by their old origin; the version offered keys the same declaration by its own.
  const held = installedOf(deps.integrations.entries(), from).map((row) => ({ ...row, id: registryIdOf(plan.origin, row.declaration) }))
  const { items } = planUpdate(deps, held, plan)
  const newItems = new Set<number>()
  const newRows = new Set<number>()
  content.items.forEach((item, position) => {
    const change = items.find((each) => each.next?.id === item.id)
    if (change === undefined || change.kind === 'type-changed') newItems.add(position)
    content.rows.forEach((row, index) => {
      if (row.item !== position) return
      const isNew = change === undefined || change.kind === 'type-changed' || (change.kind === 'widened' && (row.kind === 'grant' ? change.grants.some((grant) => grant.id === row.grant.id) : change.uses.some((use) => use.code === row.use.code)))
      if (isNew) newRows.add(index)
    })
  })
  return { from: deps.packageNames.of(from)?.version, newItems, newRows }
}

/** What an Add on the sheet agrees to: every required row, and each optional one that starts on, with each metered row at the figure it starts at. */
export function addAnswer (content: PromptContent): PromptAnswer {
  const choices = content.question.choices ?? []
  const amounts = Object.fromEntries(choices.flatMap((choice) => choice.amount === undefined ? [] : [[choice.id, choice.amount.value] as const]))
  const result: QuestionResult = { response: ADD_TO_BROWSER, checkboxChecked: false, clicked: true, chosen: choices.filter((choice) => choice.fixed === true || choice.on === true).map((choice) => choice.id), amounts }
  return readInstallAnswer(content, result)
}

/** What a page's install reads of the runner's own dependencies. */
export interface PageDeps extends Pick<InstallPlanDeps, 'skipRunnableGate' | 'integrations' | 'packageNames'> {
  readonly agentSwitch?: { readonly isOn: () => boolean } | undefined
  readonly icons?: Partial<Pick<InstalledIcons, 'pictureFromFetched'>> | undefined
  readonly replace?: ((origin: string) => Promise<boolean>) | undefined
}

/** The one question of a page's install, put by the page's sheet: the answer is an Add, or nothing is added. `shown` is every integration of the package. */
export async function askPage (deps: PageDeps, page: PageInstall, plan: InstallPlan, shown: readonly PromptItem[], bundle: FetchedBundle | undefined): Promise<PromptAnswer> {
  if (bundle === undefined) return { accepted: false }
  const content = describeInstall({ origin: plan.origin, score: plan.score, items: shown })
  const path = plan.package?.record.info?.picture
  const picture = path === undefined ? undefined : await deps.icons?.pictureFromFetched?.(bundle, path, plan.package?.record.title ?? plan.origin, deps.integrations.entries())
  const turnsAgentsOn = deps.agentSwitch?.isOn() === false && shown.some((item) => item.type === 'ai-agent')
  const added = await page.sheet({ plan, content, bundleHash: bundle.tree.root, picture, update: updateOf(deps, plan, content), turnsAgentsOn })
  return added ? addAnswer(content) : { accepted: false }
}

/** Takes away the version of the package that this install takes the place of, once the person has said yes; true when none is held or it is all gone. */
export async function replaceHeld (deps: Pick<PageDeps, 'replace'>, plan: InstallPlan): Promise<boolean> {
  const origin = plan.package?.replaces
  return origin === undefined || await deps.replace?.(origin) === true
}
