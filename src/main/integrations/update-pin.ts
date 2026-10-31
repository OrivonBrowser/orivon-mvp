// The pin an update makes of the new files, and the way back from it. The files are pinned when a page integration needs them to be
// tested, or else when the write reaches them; the tree they replace stays on disk while a record names it
// (`integration-bundles.ts`), so any failure after the pin puts the earlier files back and nothing has moved.
import type { CheckPin } from './item-run-checks.js'
import type { FetchedBundle, IntegrationBundles, PinResult } from './integration-bundles.js'

export interface UpdatePin extends CheckPin {
  /** Whether the new files were pinned, whether or not they still are. */
  readonly pinned: () => boolean
  /** Puts the files that were pinned before back, or, when there were none, releases the site's bundle. Never rejects. */
  readonly rollback: () => Promise<void>
}

/**
 * `beforePin` runs once, before anything is pinned, and answers the words of what stopped it, if anything did: the hosts of the site
 * stop before the files under them change.
 */
export function createUpdatePin (bundles: Pick<IntegrationBundles, 'pin' | 'pinnedHash' | 'restore' | 'release'>, origin: string, staged: FetchedBundle, beforePin: () => Promise<string | undefined>): UpdatePin {
  let pinning: Promise<PinResult> | undefined
  let hash: string | undefined
  let before: string | undefined
  let pinned = false
  let undone = false
  return {
    ensure: async () => await (pinning ??= (async (): Promise<PinResult> => {
      const stopped = await beforePin()
      if (stopped !== undefined) return { ok: false, reason: stopped }
      before = await bundles.pinnedHash(origin)
      const result = await bundles.pin(staged)
      if (result.ok) {
        hash = result.bundleHash
        pinned = true
      }
      return result
    })()),
    hash: () => hash,
    pinned: () => pinned,
    rollback: async () => {
      if (!pinned || undone) return
      undone = true
      try {
        if (before === hash) return
        if (before === undefined) await bundles.release(origin)
        else if (!await bundles.restore(origin, before)) console.warn(`[integrations] the earlier files of ${origin} were not kept, so they were not put back`)
      } catch (error) {
        console.warn(`[integrations] the earlier files of ${origin} were not put back: ${String(error)}`)
      }
    }
  }
}
