// Adds the sites a build lists at the start of a profile, each through the install runner as an install the person pressed Add on, with the
// files from the build's packet store, checked against the bundle hash the build embedded. The site is written down before anything is added and again with its outcome. A site that was added, or whose
// integrations the profile already held, is not tried again, so what the person removed is never added back; one that was not added is tried at the next start, until it has had three tries.
import { noteProblem } from '../diagnostics/problem-hook.js'
import type { InstallRunner } from '../integrations/install-runner.js'
import type { ListedSite } from './listed.js'
import { MAX_PREINSTALL_TRIES } from './record.js'
import type { PreinstallOutcome, PreinstallRecord } from './record.js'
import type { PreinstalledSite } from './sites.js'
import { checkSnapshot, originOf } from './snapshot.js'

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
  /** Tries each listed site the record allows, one after the other; what happened to each. */
  readonly run: () => Promise<readonly PreinstallResult[]>
}

/** What a report says of a site that was not added: fixed words, the site's name, and the reason's own code. `tries` is how many tries the site has had, when this note is about the end of one. */
function noteRefused (origin: string, code: string, words: string, tries?: number): void {
  const site = new URL(origin).host
  const later = tries === undefined ? '' : tries >= MAX_PREINSTALL_TRIES ? `: try ${String(tries)} of ${String(MAX_PREINSTALL_TRIES)}, and it will not be tried again` : `: try ${String(tries)} of ${String(MAX_PREINSTALL_TRIES)}, and it is tried again the next time the browser starts`
  noteProblem({ area: AREA, code: `preinstall-refused:${code}`.slice(0, 64), summary: `A site this browser carries, ${site}, was not added when this profile started: ${words}`, detail: `${origin}${later}` })
}

async function attempt (deps: PreinstallDeps, listed: ListedSite, origin: string, tries: number): Promise<PreinstallOutcome> {
  const { site, read } = listed
  const carried = await read?.().catch((error: unknown) => {
    deps.log?.(`[preinstalled] the files of ${origin} were not read: ${String(error)}`)
    return undefined
  })
  if (carried === undefined) {
    noteRefused(origin, 'no-files', 'this build carries none of its files.', tries)
    return 'refused-no-files'
  }
  let files: ReadonlyMap<string, Uint8Array>
  try {
    files = await checkSnapshot(site, carried)
  } catch (error) {
    noteRefused(origin, 'other-files', 'its files are not the ones this build lists.', tries)
    deps.log?.(`[preinstalled] ${String(error)}`)
    return 'refused-other-files'
  }
  const notices: string[] = []
  try {
    const result = await deps.runnerFor(site, origin, files, notices).install({ hintedUrl: `${origin}/`, ids: site.ids })
    for (const words of notices) noteRefused(origin, 'notice', words)
    if (result.outcome === 'installed') return 'installed'
    if (result.outcome === 'cancelled') {
      noteRefused(origin, 'cancelled', 'the install was stopped before it finished.', tries)
      return 'cancelled'
    }
    if (result.refusals.length > 0 && result.refusals.every((refusal) => refusal.code === 'already-added')) return 'present'
    const first = result.refusals[0]
    noteRefused(origin, first?.code ?? 'none', result.refusals.map((refusal) => refusal.words).join(' '), tries)
    return `refused-${first?.code ?? 'none'}`
  } catch (error) {
    noteRefused(origin, 'error', 'it could not be installed.', tries)
    deps.log?.(`[preinstalled] the install of ${origin} failed: ${String(error)}`)
    return 'refused-error'
  }
}

/** A site whose last try was cut short and that has no try left: written down as such, once, so a report names it. */
function settleInterrupted (deps: PreinstallDeps, origin: string): void {
  if (deps.record.outcomeOf(origin) !== 'started' || deps.record.triesOf(origin) < MAX_PREINSTALL_TRIES) return
  noteRefused(origin, 'interrupted', 'the browser stopped while adding it.', deps.record.triesOf(origin))
  deps.record.finish(origin, 'refused-interrupted')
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
        if (!deps.record.mayTry(origin)) {
          settleInterrupted(deps, origin)
          continue
        }
        if (!deps.record.start(origin)) {
          noteProblem({ area: AREA, code: 'preinstall-not-recorded', summary: 'A site this browser carries was not added: the list of sites already tried could not be written.', detail: origin })
          continue
        }
        const outcome = await attempt(deps, listed, origin, deps.record.triesOf(origin))
        if (!deps.record.finish(origin, outcome)) deps.log?.(`[preinstalled] how ${origin} ended could not be written; it stays recorded as started`)
        results.push({ origin, outcome })
      }
      return results
    }
  }
}
