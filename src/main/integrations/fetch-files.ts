// The files of the site an install needs, fetched and checked before anything is written.
import type { FetchedBundle } from './integration-bundles.js'
import type { InstallPlan, PlanItem } from './install-plan.js'
import type { InstallRunDeps, InstallRunRequest } from './install-runner.js'
import { movesKeptBundle } from './kept-bundle.js'
import { pageHashRefusal } from './page-install.js'
import type { StagedPage } from './page-stage.js'
import { bundleUnavailable, fileMissing, keptOtherBundle, otherBundle } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'

export type Fetched = { readonly bundle: FetchedBundle | undefined } | { readonly refusal: RunRefusal }

/**
 * The site's files, when an item needs them: fetched and verified against the root the plan read, into staging. A page's install has staged and
 * checked them already (`early`, before the plan was made), and takes those.
 */
export async function fetchFiles (deps: InstallRunDeps, plan: InstallPlan, items: readonly PlanItem[], request: InstallRunRequest, early?: StagedPage): Promise<Fetched> {
  if (request.page === undefined && !items.some((item) => item.files.length > 0)) return { bundle: undefined }
  const result = early?.take() ?? await deps.bundles.stage(plan.read, request.hintedUrl, request.signal)
  if (!result.ok) return { refusal: bundleUnavailable(plan.origin, result.reason) }
  // Files staged again (the update of the installed integrations moved the others on) are held to the page's hash as the first were.
  const wrong = request.page === undefined || early !== undefined ? undefined : pageHashRefusal(result.tree.root, request.page)
  if (wrong !== undefined) {
    await result.discard()
    return { refusal: wrong }
  }
  const missing = items.flatMap((item) => item.files).find((path) => !deps.bundles.hasFetched(result, path))
  const running = deps.integrations.grants.list().some((grant) => grant.origin === plan.origin && grant.bundleHash !== undefined && grant.bundleHash !== result.tree.root)
  // A library is kept by its hash among the shared copies and pins no files of the site, so a record that runs from the files pinned now is not moved by it.
  const kept = items.some((item) => item.declaration.type !== 'library') ? await movesKeptBundle(deps, plan.origin, result.tree.root) : undefined
  const refusal = missing !== undefined ? fileMissing(plan.origin, missing) : running ? otherBundle(plan.origin) : kept !== undefined ? keptOtherBundle(plan.origin, kept) : undefined
  if (refusal === undefined) return { bundle: result }
  await result.discard()
  return { refusal }
}
