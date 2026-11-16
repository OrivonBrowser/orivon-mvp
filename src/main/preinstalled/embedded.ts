// The files of the pre-installed sites, as the build left them in the browser's own code. The main build replaces the name below with the
// snapshots as JSON text (electron.vite.config.ts, `embedBundle`); a run that never went through that build has none, and no site is added.
import type { EmbeddedSnapshot } from './snapshot.js'

declare const __ORIVON_PREINSTALLED_SITES__: string

/** The snapshots this build carries, one for each listed site; none when the build embedded none. */
export function embeddedSnapshots (): readonly EmbeddedSnapshot[] {
  try {
    const parsed: unknown = JSON.parse(__ORIVON_PREINSTALLED_SITES__)
    return Array.isArray(parsed) ? parsed as EmbeddedSnapshot[] : []
  } catch {
    return []
  }
}
