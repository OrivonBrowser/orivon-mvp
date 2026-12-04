// Whether the files an update offers are other than the ones an integration that holds keys was accepted with. An Account or a Crypto that runs as a page declares no hash
// of its code, so an update that moves only the site's files leaves its declaration as accepted, and the declaration says nothing of the code that holds the person's keys.
// The offered files are read once for it, as the tree root the loader gives them, and compared with the root its record holds; the update asks in the row a changed
// declaration asks in. Generic by type (`holdsKeys`), never by id. Pure over the effects it is given: it writes and pins nothing.
import { runFilesOf } from './install-plan.js'
import type { InstallPlan } from './install-plan.js'
import type { IntegrationBundles } from './integration-bundles.js'
import type { IntegrationsService } from './integrations-service.js'
import { bundleUnavailable } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'
import { holdsKeys } from './update-plan.js'
import type { InstalledRow, OfferedFiles } from './update-plan.js'

export interface KeyFilesDeps {
  readonly integrations: { readonly grants: Pick<IntegrationsService['grants'], 'get'> }
  readonly bundles: Pick<IntegrationBundles, 'stage'>
}

export type KeyFilesRead =
  /** `files` is undefined when no integration that holds keys runs from files and is declared as accepted: nothing about the files can change what is asked. */
  | { readonly ok: true, readonly files: OfferedFiles | undefined }
  | { readonly ok: false, readonly refusal: RunRefusal }

export type RootRead = { readonly root: string } | { readonly refusal: RunRefusal }

export interface KeyFiles {
  /** Reads the files `offered` carries against the integrations of `held` that hold keys, declared as they were accepted. A refusal when the files cannot be fetched. */
  readonly read: (held: readonly InstalledRow[], offered: InstallPlan, signal?: AbortSignal) => Promise<KeyFilesRead>
  /** The tree root of the files `offered` carries, which a look at whether they are the ones pinned compares; fetched once for a content address. A refusal when they cannot be fetched. */
  readonly root: (offered: InstallPlan, signal?: AbortSignal) => Promise<RootRead>
}

export function createKeyFiles (deps: KeyFilesDeps): KeyFiles {
  // A content address names its files, so the root read for one stands for it for as long as the browser runs; one entry for each site.
  const roots = new Map<string, { readonly cid: string, readonly root: string }>()

  async function rootOf (offered: InstallPlan, signal: AbortSignal | undefined): Promise<RootRead> {
    const cid = offered.root?.cid
    const known = roots.get(offered.origin)
    if (cid !== undefined && known?.cid === cid) return { root: known.root }
    const staged = await deps.bundles.stage(offered.read, offered.origin, signal)
    if (!staged.ok) return { refusal: bundleUnavailable(offered.origin, staged.reason) }
    const { root } = staged.tree
    await staged.discard()
    if (cid !== undefined) roots.set(offered.origin, { cid, root })
    return { root }
  }

  return {
    root: rootOf,
    read: async (held, offered, signal) => {
      // Only a declaration as accepted needs the files read: any other change to one that holds keys is asked about already.
      const running = held.flatMap((row) => {
        const next = offered.items.find((item) => item.id === row.id)
        const accepted = deps.integrations.grants.get(row.principal)?.bundleHash
        return next !== undefined && next.declarationHash === row.declarationHash && holdsKeys(next.declaration) && runFilesOf(next.declaration).length > 0 && accepted !== undefined ? [{ id: row.id, accepted }] : []
      })
      if (running.length === 0) return { ok: true, files: undefined }
      const read = await rootOf(offered, signal)
      if ('refusal' in read) return { ok: false, refusal: read.refusal }
      return { ok: true, files: { root: read.root, moved: new Set(running.filter((each) => each.accepted !== read.root).map((each) => each.id)) } }
    }
  }
}
