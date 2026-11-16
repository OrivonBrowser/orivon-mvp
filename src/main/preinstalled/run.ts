// Adds the sites a build lists, once each, at the first start of a profile that has not tried them. Each goes through the install runner as
// an install the person pressed Add on, with the files from the build's snapshot, and the site is written down before anything is added and
// again with its outcome, so a site the person removed is never added back by a later start.
import { noteProblem } from '../diagnostics/problem-hook.js'
import type { InstallRunner } from '../integrations/install-runner.js'
import type { ListedSite } from './listed.js'
import type { PreinstallOutcome, PreinstallRecord } from './record.js'
import type { PreinstalledSite } from './sites.js'
import { checkSnapshot, originOf, snapshotFiles } from './snapshot.js'

const AREA = 'integration'

export interface PreinstallResult {
  readonly origin: string
  readonly outcome: PreinstallOutcome
}

export interface PreinstallDeps {
  readonly sites: readonly ListedSite[]
  readonly record: PreinstallRecord
  /** A private session adds nothing and writes nothing: its integrations are the profile's. */
  readonly privateSession: boolean
  /** The runner that adds `site` from `files`; `notices` collects what the runner says in a notice. */
  readonly runnerFor: (site: PreinstalledSite, origin: string, files: ReadonlyMap<string, Uint8Array>, notices: string[]) => InstallRunner
  readonly log?: (message: string) => void
}

export interface Preinstaller {
  /** Tries each listed site the profile has not tried, one after the other; what happened to each. */
  readonly run: () => Promise<readonly PreinstallResult[]>
}

/** What a report says of a site that was not added: fixed words, the site's name, and the reason's own code. */
function noteRefused (origin: string, code: string, words: string): void {
  const site = new URL(origin).host
  noteProblem({ area: AREA, code: `preinstall-refused:${code}`.slice(0, 64), summary: `A site this browser carries, ${site}, was not added when this profile started: ${words}`, detail: origin })
}

async function attempt (deps: PreinstallDeps, listed: ListedSite, origin: string): Promise<PreinstallOutcome> {
  const { site, snapshot } = listed
  if (snapshot === undefined) {
    noteRefused(origin, 'no-files', 'this build carries none of its files.')
    return 'refused-no-files'
  }
  const files = snapshotFiles(snapshot)
  try {
    await checkSnapshot(site, files)
  } catch (error) {
    noteRefused(origin, 'other-files', 'its files are not the ones this build lists.')
    deps.log?.(`[preinstalled] ${String(error)}`)
    return 'refused-other-files'
  }
  const notices: string[] = []
  try {
    const result = await deps.runnerFor(site, origin, files, notices).install({ hintedUrl: `${origin}/`, ids: site.ids })
    for (const words of notices) noteRefused(origin, 'notice', words)
    if (result.outcome === 'installed') return 'installed'
    if (result.outcome === 'cancelled') return 'cancelled'
    const first = result.refusals[0]
    noteRefused(origin, first?.code ?? 'none', result.refusals.map((refusal) => refusal.words).join(' '))
    return `refused-${first?.code ?? 'none'}`
  } catch (error) {
    noteRefused(origin, 'error', 'it could not be installed.')
    deps.log?.(`[preinstalled] the install of ${origin} failed: ${String(error)}`)
    return 'refused-error'
  }
}

export function createPreinstaller (deps: PreinstallDeps): Preinstaller {
  return {
    run: async () => {
      const results: PreinstallResult[] = []
      if (deps.privateSession) return results
      for (const listed of deps.sites) {
        let origin: string
        try {
          origin = originOf(listed.site)
        } catch (error) {
          noteProblem({ area: AREA, code: 'preinstall-bad-address', summary: 'A site this browser carries was not added: its address is not one a site can have.' })
          deps.log?.(`[preinstalled] ${String(error)}`)
          continue
        }
        if (deps.record.tried(origin)) continue
        if (!deps.record.start(origin)) {
          noteProblem({ area: AREA, code: 'preinstall-not-recorded', summary: 'A site this browser carries was not added: the list of sites already tried could not be written.', detail: origin })
          continue
        }
        const outcome = await attempt(deps, listed, origin)
        if (!deps.record.finish(origin, outcome)) deps.log?.(`[preinstalled] how ${origin} ended could not be written; it stays recorded as started`)
        results.push({ origin, outcome })
      }
      return results
    }
  }
}
