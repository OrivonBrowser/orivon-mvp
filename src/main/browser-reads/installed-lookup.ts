// What `orivon.integrations.installed` calls: the list `listInstalled` builds, kept between calls. Building it reads the pin file of every package, so a
// page that asks often would read them all each time; the list is kept until the registry says the installed set changed, and for no longer than
// `INSTALLED_TTL_MS` besides, because an update pins its files a moment before the registry's change and an undone one pins them back with no change at all.
// A private window refuses: its registry is the profile's, so the list would link the private session to the profile.
import { fail } from '../../broker/errors.js'
import type { InstalledPackage } from '../../contracts/index.js'

/** The longest a built list is kept when no change was announced. */
export const INSTALLED_TTL_MS = 30_000

/** `IntegrationsService.onChange`: calls `listener` after every change of the registry, and returns the way to stop. */
export type RegistryChanges = (listener: () => void) => () => void

export interface InstalledLookupInput {
  /** Fixed for the life of the process. */
  readonly privateSession: boolean
  /** Reads the list afresh. */
  readonly build: () => Promise<readonly InstalledPackage[]>
  /** The registry's change event, or undefined while the registry has not started: read at each call, so the order the subsystems start in decides nothing. */
  readonly changes: () => RegistryChanges | undefined
  readonly now?: () => number
}

export function createInstalledLookup (input: InstalledLookupInput): () => Promise<readonly InstalledPackage[]> {
  const now = input.now ?? Date.now
  let kept: { readonly at: number, readonly list: Promise<readonly InstalledPackage[]> } | undefined
  let watching: RegistryChanges | undefined
  const drop = (): void => { kept = undefined }

  return async () => {
    if (input.privateSession) throw fail('unavailable', 'the installed list is not available in a private window')
    const changes = input.changes()
    if (changes !== undefined && changes !== watching) {
      watching = changes
      changes(drop)
    }
    const at = now()
    if (kept !== undefined && at - kept.at < INSTALLED_TTL_MS) return await kept.list
    const entry = { at, list: input.build() }
    kept = entry
    // A build that failed is not kept, and one a change overtook was dropped already.
    return await entry.list.catch((error: unknown) => {
      if (kept === entry) kept = undefined
      throw error
    })
  }
}
