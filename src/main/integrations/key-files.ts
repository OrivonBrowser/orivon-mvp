// Whether the files an update offers are other than the ones an integration that holds keys was accepted with. An Account or a Crypto that runs as a page declares no hash
// of its code, so an update that moves only the site's files leaves its declaration as accepted, and the declaration says nothing of the code that holds the person's keys.
// The offered files are read once for it, as the tree root the loader gives them, and compared with the root its record holds; a record that holds none counts as other files.
// The update asks in the row a changed declaration asks in. The root is read for every integration that holds keys and runs from files, a changed declaration among them, so
// that the files the person is asked about are the files that move. Generic by type (`holdsKeys`), never by id. Pure over the effects it is given: it writes and pins nothing.
import { contentCid } from '../../broker/policy/pin.js'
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
  /** `files` is undefined when no integration that holds keys runs from the offered files: nothing about the files can change what is asked. */
  | { readonly ok: true, readonly files: OfferedFiles | undefined }
  | { readonly ok: false, readonly refusal: RunRefusal }

export type RootRead = { readonly root: string } | { readonly refusal: RunRefusal }

export interface KeyFiles {
  /** Reads the files `offered` carries against the integrations of `held` that hold keys and run from files. A refusal when the files cannot be fetched. */
  readonly read: (held: readonly InstalledRow[], offered: InstallPlan, signal?: AbortSignal) => Promise<KeyFilesRead>
  /** The tree root of the files `offered` carries, which a look at whether they are the ones pinned compares; fetched once for a content address. A refusal when they cannot be fetched. */
  readonly root: (offered: InstallPlan, signal?: AbortSignal) => Promise<RootRead>
}

export function createKeyFiles (deps: KeyFilesDeps): KeyFiles {
  // A content address names its files, so the root read for one stands for it for as long as the browser runs; one entry for each site.
  const roots = new Map<string, { readonly cid: string, readonly root: string }>()

  async function rootOf (offered: InstallPlan, signal: AbortSignal | undefined): Promise<RootRead> {
    const cid = contentCid(offered.root)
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
      // A record that holds no root of files fails closed: it cannot show the files are the ones accepted, so it asks as one whose files moved.
      const running = held.flatMap((row) => {
        const next = offered.items.find((item) => item.id === row.id)
        return next !== undefined && holdsKeys(next.declaration) && runFilesOf(next.declaration).length > 0 ? [{ id: row.id, accepted: deps.integrations.grants.get(row.principal)?.bundleHash }] : []
      })
      if (running.length === 0) return { ok: true, files: undefined }
      const read = await rootOf(offered, signal)
      if ('refusal' in read) return { ok: false, refusal: read.refusal }
      return { ok: true, files: { root: read.root, moved: new Set(running.filter((each) => each.accepted === undefined || each.accepted !== read.root).map((each) => each.id)) } }
    }
  }
}
