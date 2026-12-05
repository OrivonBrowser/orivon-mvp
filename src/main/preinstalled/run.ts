// Adds the sites a build lists at the start of a profile, each through the install runner as an install the person pressed Add on, with the
// files from the build's packet store, checked against the bundle hash the build embedded. The site is written down before anything is added and again with its outcome. A site that was added, or whose
// integrations the profile already held, is not tried again, so what the person removed is never added back; one that was not added is tried at the next start, until it has had three tries. A try refused because a source did not answer is not one of the three.
import { noteProblem } from '../diagnostics/problem-hook.js'
import type { InstallRunner } from '../integrations/install-runner.js'
import { manifestOf } from '../shipped-bundle/listed-files.js'
import type { ListedSite } from './listed.js'
import { MAX_PREINSTALL_TRIES, NO_ANSWER_REFUSALS } from './record.js'
import type { PreinstallOutcome, PreinstallRecord } from './record.js'
import type { PreinstalledSite } from './sites.js'
import { checkSnapshot, originOf } from './snapshot.js'

const AREA = 'integration'

export interface PreinstallResult {
  readonly origin: string
  /** `skipped`: the site lists nothing but extensions and none are added now (`PreinstallDeps.withExtensions`); nothing was tried or written down. */
  readonly outcome: PreinstallOutcome | 'skipped'
}

export interface PreinstallDeps {
  readonly sites: readonly ListedSite[]
  readonly record: PreinstallRecord
  /** A private session adds nothing and writes nothing: its integrations are the profile's. */
  readonly privateSession: boolean
  /**
   * Whether the extensions a site carries are added: they follow the default profile's seeds. Off, a site's extensions are left out of what is added, and a site that lists
   * nothing else is skipped before it is tried or written down, so a start with the seeds on adds it. Absent, they are added.
   */
  readonly withExtensions?: boolean
  /** The runner that adds `site` from `files`; `notices` collects what the runner says in a notice. */
  readonly runnerFor: (site: PreinstalledSite, origin: string, files: ReadonlyMap<string, Uint8Array>, notices: string[]) => InstallRunner
  readonly log?: (message: string) => void
}

export interface Preinstaller {
  /** Tries each listed site the record allows, one after the other; what happened to each. */
  readonly run: () => Promise<readonly PreinstallResult[]>
}

/**
 * What a report says of a site that was not added: fixed words, the site's name, and the reason's own code. `tries` is how many tries the site has had counting this one, when this
 * note is about the end of one; `counted` false says the try got no answer, so it is not one of them and the site is tried again whatever `tries` says.
 */
function noteRefused (origin: string, code: string, words: string, tries?: number, why: readonly string[] = [], counted = true): void {
  const site = new URL(origin).host
  const of = `of ${String(MAX_PREINSTALL_TRIES)}`
  const again = 'and it is tried again the next time the browser starts'
  let later = ''
  if (tries !== undefined) {
    if (!counted) later = `: no answer, so it does not count as one of its ${String(MAX_PREINSTALL_TRIES)} tries (${String(tries - 1)} made), ${again}`
    else later = tries >= MAX_PREINSTALL_TRIES ? `: try ${String(tries)} ${of}, and it will not be tried again` : `: try ${String(tries)} ${of}, ${again}`
  }
  noteProblem({ area: AREA, code: `preinstall-refused:${code}`.slice(0, 64), summary: `A site this browser carries, ${site}, was not added when this profile started: ${words}`, detail: [`${origin}${later}`, ...why].join('; ') })
}

/** A site's files read and checked against the list, or the code of the refusal and what to log with it. */
type Loaded =
  | { readonly files: ReadonlyMap<string, Uint8Array> }
  | { readonly code: 'no-files' | 'other-files', readonly log?: string }

async function load ({ site, read }: ListedSite, origin: string): Promise<Loaded> {
  let carried: ReadonlyMap<string, Uint8Array> | undefined
  try {
    carried = await read?.()
  } catch (error) {
    return { code: 'no-files', log: `[preinstalled] the files of ${origin} were not read: ${String(error)}` }
  }
  if (carried === undefined) return { code: 'no-files' }
  try {
    return { files: await checkSnapshot(site, carried) }
  } catch (error) {
    return { code: 'other-files', log: `[preinstalled] ${String(error)}` }
  }
}

/** The ids of `site` to add from its checked `files`: all of them, or without the extensions its manifest declares when the extensions are not added. */
function idsToAdd (deps: PreinstallDeps, site: PreinstalledSite, files: ReadonlyMap<string, Uint8Array>): readonly string[] {
  if (deps.withExtensions !== false) return site.ids
  const read = manifestOf(files)
  const extensions = new Set(read.ok ? (read.manifest.integrations ?? []).filter((declaration) => declaration.type === 'extension').map((declaration) => declaration.id) : [])
  return site.ids.filter((id) => !extensions.has(id))
}

/** How a try ended, and whether it is one of the site's counted tries (`NO_ANSWER_REFUSALS`: a try refused only because a source did not answer is not). */
interface Attempted {
  readonly outcome: PreinstallOutcome
  readonly counted: boolean
}

async function attempt (deps: PreinstallDeps, listed: ListedSite, origin: string, tries: number, ahead?: Loaded): Promise<Attempted> {
  const { site } = listed
  const loaded = ahead ?? await load(listed, origin)
  if ('code' in loaded) {
    if (loaded.log !== undefined) deps.log?.(loaded.log)
    noteRefused(origin, loaded.code, loaded.code === 'no-files' ? 'this build carries none of its files.' : 'its files are not the ones this build lists.', tries)
    return { outcome: loaded.code === 'no-files' ? 'refused-no-files' : 'refused-other-files', counted: true }
  }
  const notices: string[] = []
  try {
    const result = await deps.runnerFor(site, origin, loaded.files, notices).install({ hintedUrl: `${origin}/`, ids: idsToAdd(deps, site, loaded.files) })
    for (const words of notices) noteRefused(origin, 'notice', words)
    if (result.outcome === 'installed') return { outcome: 'installed', counted: true }
    if (result.outcome === 'cancelled') {
      noteRefused(origin, 'cancelled', 'the install was stopped before it finished.', tries)
      return { outcome: 'cancelled', counted: true }
    }
    if (result.refusals.length > 0 && result.refusals.every((refusal) => refusal.code === 'already-added')) return { outcome: 'present', counted: true }
    const first = result.refusals[0]
    const counted = !(result.refusals.length > 0 && result.refusals.every((refusal) => NO_ANSWER_REFUSALS.has(refusal.code)))
    noteRefused(origin, first?.code ?? 'none', result.refusals.map((refusal) => refusal.words).join(' '), tries, result.refusals.flatMap((refusal) => 'detail' in refusal && refusal.detail !== undefined ? [refusal.detail] : []), counted)
    return { outcome: `refused-${first?.code ?? 'none'}`, counted }
  } catch (error) {
    noteRefused(origin, 'error', 'it could not be installed.', tries)
    deps.log?.(`[preinstalled] the install of ${origin} failed: ${String(error)}`)
    return { outcome: 'refused-error', counted: true }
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
        // With the extensions off, the files are read first: a site that lists nothing but extensions is neither tried nor written down, and what cannot be read is refused below as it is with them on.
        const ahead = deps.withExtensions === false ? await load(listed, origin) : undefined
        if (ahead !== undefined && 'files' in ahead && idsToAdd(deps, listed.site, ahead.files).length === 0) {
          results.push({ origin, outcome: 'skipped' })
          continue
        }
        if (!deps.record.start(origin)) {
          noteProblem({ area: AREA, code: 'preinstall-not-recorded', summary: 'A site this browser carries was not added: the list of sites already tried could not be written.', detail: origin })
          continue
        }
        const { outcome, counted } = await attempt(deps, listed, origin, deps.record.triesOf(origin), ahead)
        if (!deps.record.finish(origin, outcome, counted)) deps.log?.(`[preinstalled] how ${origin} ended could not be written; it stays recorded as started`)
        results.push({ origin, outcome })
      }
      return results
    }
  }
}
