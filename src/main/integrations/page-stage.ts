// What a page's install does before it reads anything of what is installed: it reads the manifest, holds the address to being the files' own and
// stages the files, and holds them to the hash the page named. A call that came with the wrong hash is refused alike whether or not the package, its
// name or an integration of it is held, so a page learns nothing of the profile by guessing hashes.
import { contentCid } from '../../broker/policy/pin.js'
import type { FirstBundle, FirstManifestApp } from '../../loader/index.js'
import type { Refusal } from './install-refusals.js'
import { readSite } from './install-plan.js'
import type { InstallRunDeps, InstallRunRequest } from './install-runner.js'
import { pageHashRefusal } from './page-install.js'
import type { PageInstall } from './page-install.js'
import { bundleUnavailable, pageAddressDiffers } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'

/** The files of a page's install, staged and checked, with the manifest they were staged from. */
export interface StagedPage {
  readonly read: FirstManifestApp
  /** The staged files, once: whoever takes them pins or discards them. Undefined when they were taken already. */
  readonly take: () => Extract<FirstBundle, { readonly ok: true }> | undefined
  /** Discards the files if nobody took them. */
  readonly release: () => Promise<void>
}

/** The files at the address the page named, held to the hash it named, or why not. Reads nothing of what is installed. */
export async function stageForPage (deps: Pick<InstallRunDeps, 'loader' | 'integrations' | 'bundles'>, request: InstallRunRequest, page: PageInstall): Promise<StagedPage | { readonly refusal: Refusal | RunRefusal }> {
  const site = await readSite(deps, request)
  if (!site.ok) return { refusal: site.refusal }
  const { read } = site
  // A name, a key or a feed leads to a root that can change: the manifest must be the one the address itself names.
  if (contentCid(read.content) !== page.cid) return { refusal: pageAddressDiffers() }
  const staged = await deps.bundles.stage(read, request.hintedUrl, request.signal)
  if (!staged.ok) return { refusal: bundleUnavailable(read.canonicalOrigin, staged.reason) }
  const wrong = pageHashRefusal(staged.tree.root, page)
  if (wrong !== undefined) {
    await staged.discard()
    return { refusal: wrong }
  }
  let held: typeof staged | undefined = staged
  return {
    read,
    take: () => {
      const taken = held
      held = undefined
      return taken
    },
    release: async () => {
      const left = held
      held = undefined
      await left?.discard()
    }
  }
}
