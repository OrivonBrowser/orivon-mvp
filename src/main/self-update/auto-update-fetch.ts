// One try at having a release ready: the claim, the download and the installer's preparation. It reports how that went
// and decides nothing about trying again; ./auto-update.ts does.
import type { Ability, PackageFile, ReleaseReader, SignedRelease, UpdateInstaller } from './auto-update-types.js'
import { spaceFor } from './package-download.js'

/** The percentage a page shows moves at most this often. */
export const PROGRESS_EVERY_MS = 500

export type FetchOutcome =
  | { readonly kind: 'ready' }
  /** Another browser of this install holds the claim. */
  | { readonly kind: 'busy' }
  /** Stopped, or switched off while it was being made ready. */
  | { readonly kind: 'stopped' }
  | { readonly kind: 'failed', readonly stage: 'download' | 'prepare', readonly why: string }
  /** The disk has less than the `needed` bytes. */
  | { readonly kind: 'failed', readonly stage: 'space', readonly why: string, readonly needed: number }

export interface FetchDeps {
  readonly reader: ReleaseReader
  readonly installer: UpdateInstaller
  readonly enabled: () => boolean
  /** The bytes needed when the disk that holds `dir` has less. */
  readonly shortOfSpace: (dir: string, file: PackageFile) => Promise<number | undefined>
  readonly now: () => number
  readonly log: (line: string) => void
  /** Called once the claim is held, before anything is fetched. */
  readonly starting: () => Promise<void>
  readonly percent: (percent: number) => void
}

export const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error)).slice(0, 200)

export async function fetchAndPrepare (deps: FetchDeps, release: SignedRelease, able: Extract<Ability, { ok: true }>, controller: AbortController, from: string): Promise<FetchOutcome> {
  const { installer, reader } = deps
  const unclaim = installer.claim()
  if (unclaim === null) return { kind: 'busy' }
  let stage: 'download' | 'prepare' = 'download'
  let file: PackageFile | undefined
  try {
    const wanted = able.packageName(release.version)
    file = release.files.find((entry) => entry.name === wanted)
    if (file === undefined) throw new Error(`the release has no ${wanted}`)
    const needed = await deps.shortOfSpace(installer.downloadDir, file)
    if (needed !== undefined) return { kind: 'failed', stage: 'space', why: 'not enough free disk space', needed }
    await deps.starting()
    deps.log(`downloading ${wanted} from ${from}`)
    let shownAt = deps.now()
    deps.percent(0)
    const path = await reader.download(release, file, installer.downloadDir, ({ received, total }) => {
      const percent = total > 0 ? Math.min(100, Math.floor(received / total * 100)) : 0
      if (controller.signal.aborted || (percent < 100 && deps.now() - shownAt < PROGRESS_EVERY_MS)) return
      shownAt = deps.now()
      deps.percent(percent)
    }, controller.signal)
    stage = 'prepare'
    if (controller.signal.aborted) return { kind: 'stopped' }
    await installer.prepare(release, path)
    // Switched off while it was being made ready, which cannot be stopped.
    if (!deps.enabled()) {
      await installer.discard()
      return { kind: 'stopped' }
    }
    return { kind: 'ready' }
  } catch (error) {
    if (controller.signal.aborted) return { kind: 'stopped' }
    const why = reasonOf(error)
    if (file !== undefined && (error as NodeJS.ErrnoException).code === 'ENOSPC') return { kind: 'failed', stage: 'space', why, needed: spaceFor(file) }
    return { kind: 'failed', stage, why }
  } finally {
    unclaim()
  }
}
