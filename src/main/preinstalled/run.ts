// Adds the sites a build lists at the start of a profile, each through the install runner as an install the person pressed Add on, with the
// files from the build's packet store, checked against the bundle hash the build embedded. The site is written down before anything is added and again with its outcome. A site that was added, or whose
// integrations the profile already held, is not tried again, so what the person removed is never added back; one that was not added is tried at the next start, until it has had three counted tries.
// A try counts when it ended in an answer about the site; one refused for a passing reason (`isPassingRefusal`) or cancelled does not, so it is tried again whenever the browser starts, and `again` tries it
// once more in the same run.
import { noteProblem } from '../diagnostics/problem-hook.js'
import type { InstallRunResult, InstallRunner } from '../integrations/install-runner.js'
import { isPassingRefusal } from '../integrations/run-refusals.js'
import { manifestOf } from '../shipped-bundle/listed-files.js'
import type { Holds } from './holds.js'
import type { QuitNotice } from './launch.js'
import type { ListedSite } from './listed.js'
import { MAX_PREINSTALL_TRIES } from './record.js'
import type { PreinstallOutcome, PreinstallRecord } from './record.js'
import type { PreinstalledSite } from './sites.js'
import { originOf } from '../integrations/install-entry-points.js'
import { checkSnapshot } from './snapshot.js'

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
  /** Called once the rows of `site` are added, to set how each starts (`PreinstalledSite.starts`); not called for a site the profile already held. */
  readonly settle?: (site: PreinstalledSite, origin: string) => void
  readonly log?: (message: string) => void
  /**
   * Whether a site given up is tried again at each start all the same (a name resolver packet: `pending.ts`'s `reopen` starts its count over). Its report then says so instead of
   * that it will not be tried again. Absent: no site is.
   */
  readonly retriedAtStart?: (origin: string) => Promise<boolean>
  /** Told when the browser quits: the try under way is put back as it stood and no site is begun after it, so a quit is never one of the starts the browser cut short. Absent, a try the process leaves is cut short. */
  readonly quit?: QuitNotice
  /** Takes every site of a pass for the length of the pass, so the person's Try again waits for it (`holds.ts`). */
  readonly holds?: Holds
  /** Takes a site for the length of one try of it, never for the pass: what waits for the try of a packet (`joining.ts`) is not held by the tries around it. */
  readonly trying?: Holds
  /** The clock the pass times each site with, in milliseconds; absent, the real one. */
  readonly now?: () => number
  /**
   * The origins of the sites whose try is made once more, at the end of the same pass, when it was refused for a passing reason in less than `QUICK_REFUSAL_MS` (`ListedReading.providers`: the packets that
   * carry a Web3 Score provider, which a lookup is judged without until it is in). Read once, after the pass's last site; a rejection leaves every try as it ended. Absent, none is made again in the pass.
   */
  readonly retriedInPass?: () => Promise<readonly string[]>
}

export interface Preinstaller {
  /** Tries each listed site the record allows, one after the other; what happened to each. */
  readonly run: () => Promise<readonly PreinstallResult[]>
  /** After a run: tries once more, in turn, each site whose last try was refused for a passing reason or cancelled, and nothing else. */
  readonly again: () => Promise<readonly PreinstallResult[]>
}

/** Whether a try that ended in `outcome` says nothing about the site: it was cancelled, or refused for a reason that comes and goes. Such a try is not one of the site's counted tries. */
export const isPassingOutcome = (outcome: string): boolean => outcome === 'cancelled' || (outcome.startsWith('refused-') && isPassingRefusal(outcome.slice('refused-'.length)))

/** How a try that was not added stands for the count: it is the `tries`th counted try, or it does not count and the site is tried again. `retried`: no try is left, and the site is tried again at the next start all the same. */
type Standing = { readonly tries: number, readonly retried: boolean } | 'passing'

const standingOf = (code: string, tries: number, retried: boolean): Standing => isPassingRefusal(code) ? 'passing' : { tries, retried }

/**
 * A try refused for a passing reason within this long answered at once: a source that was not served yet, not one that is silent or slow. Such a try is made once more at the end of the pass for the sites
 * `PreinstallDeps.retriedInPass` names, when every site before it is in; a source that took longer is left to the background rounds, so a start never waits twice for one that hangs. Provisional: a measured
 * first start's refusals took 0.2 to 0.35 s.
 */
export const QUICK_REFUSAL_MS = 2_000

/** The longest reason a report's log line carries: the start of a host's own words. */
const REASON_CHARS = 300

/** What a report says of a site that was not added: fixed words, the site's name, and the reason's own code; the reason the install found goes to the log line with it. `standing` is given when this note is about the end of a try. */
function noteRefused (origin: string, code: string, words: string, standing?: Standing, reason?: string): void {
  const site = new URL(origin).host
  const max = String(MAX_PREINSTALL_TRIES)
  const later = standing === undefined
    ? ''
    : standing === 'passing'
      ? `: it does not count as one of its ${max} tries, so it is tried again`
      : standing.tries >= MAX_PREINSTALL_TRIES && !standing.retried ? `: try ${String(standing.tries)} of ${max}, and it will not be tried again` : `: try ${String(standing.tries)} of ${max}, and it is tried again the next time the browser starts${standing.tries >= MAX_PREINSTALL_TRIES ? ', counting from none' : ''}`
  const why = reason === undefined || reason === '' ? '' : `. Why: ${reason.slice(0, REASON_CHARS)}`
  noteProblem({ area: AREA, code: `preinstall-refused:${code}`.slice(0, 64), summary: `A site this browser carries, ${site}, was not added when this profile started: ${words}`, detail: `${origin}${later}${why}` })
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

/**
 * The install of `ids` from `origin`. One that is refused while it holds ids the site may do without (`PreinstalledSite.optional`) is followed by one without them, which writes nothing more than the first
 * did (a refused install asked nothing and wrote nothing): what the optional ones were refused for is told in a notice, and a refusal of the rest is the answer.
 */
async function installWithOptional (runner: InstallRunner, origin: string, ids: readonly string[], optional: readonly string[], notices: string[]): Promise<InstallRunResult> {
  const hintedUrl = `${origin}/`
  const first = await runner.install({ hintedUrl, ids })
  if (first.outcome !== 'refused' || first.refusals.every((refusal) => refusal.code === 'already-added')) return first
  const required = ids.filter((id) => !optional.includes(id))
  if (required.length === 0 || required.length === ids.length) return first
  const second = await runner.install({ hintedUrl, ids: required })
  if (second.outcome === 'installed') notices.push(`it was added without what it may do without: ${first.refusals.map((refusal) => refusal.words).join(' ')}`)
  return second
}

async function attempt (deps: PreinstallDeps, listed: ListedSite, origin: string, tries: number, ahead?: Loaded): Promise<PreinstallOutcome> {
  const { site } = listed
  const loaded = ahead ?? await load(listed, origin)
  // Only the last try of the count says whether the site is tried again at the next start all the same.
  const retried = tries >= MAX_PREINSTALL_TRIES && await deps.retriedAtStart?.(origin) === true
  if ('code' in loaded) {
    if (loaded.log !== undefined) deps.log?.(loaded.log)
    noteRefused(origin, loaded.code, loaded.code === 'no-files' ? 'this build carries none of its files.' : 'its files are not the ones this build lists.', { tries, retried })
    return loaded.code === 'no-files' ? 'refused-no-files' : 'refused-other-files'
  }
  const notices: string[] = []
  try {
    const result = await installWithOptional(deps.runnerFor(site, origin, loaded.files, notices), origin, idsToAdd(deps, site, loaded.files), site.optional ?? [], notices)
    for (const words of notices) noteRefused(origin, 'notice', words)
    if (result.outcome === 'installed') {
      try {
        deps.settle?.(site, origin)
      } catch (error) {
        deps.log?.(`[preinstalled] how the rows of ${origin} start was not set: ${String(error)}`)
      }
      return 'installed'
    }
    if (result.outcome === 'cancelled') {
      noteRefused(origin, 'cancelled', 'the install was stopped before it finished.', 'passing')
      return 'cancelled'
    }
    if (result.refusals.length > 0 && result.refusals.every((refusal) => refusal.code === 'already-added')) return 'present'
    // The refusal that names the try is the first one that is about the site; the try passes only when every refusal comes and goes.
    const shown = result.refusals.find((refusal) => !isPassingRefusal(refusal.code)) ?? result.refusals[0]
    const code = shown?.code ?? 'none'
    const reason = result.refusals.flatMap((refusal) => 'detail' in refusal && refusal.detail !== undefined ? [refusal.detail] : []).join('; ')
    noteRefused(origin, code, result.refusals.map((refusal) => refusal.words).join(' '), standingOf(code, tries, retried), reason)
    return `refused-${code}`
  } catch (error) {
    noteRefused(origin, 'error', 'it could not be installed.', { tries, retried })
    deps.log?.(`[preinstalled] the install of ${origin} failed: ${String(error)}`)
    return 'refused-error'
  }
}

/** A site whose last try was cut short and that has no try left: written down as such, once, so a report names it. */
async function settleInterrupted (deps: PreinstallDeps, origin: string): Promise<void> {
  if (deps.record.cutShortOf(origin) === 0) return
  noteRefused(origin, 'interrupted', 'the browser stopped while adding it.', { tries: MAX_PREINSTALL_TRIES, retried: await deps.retriedAtStart?.(origin) === true })
  deps.record.giveUp(origin, 'refused-interrupted')
}

/** The origin of each site that has one: a site with an address no site can have is refused where it is tried. */
const originsOf = (sites: readonly ListedSite[]): string[] => sites.flatMap(({ site }) => {
  try {
    return [originOf(site)]
  } catch {
    return []
  }
})

export function createPreinstaller (deps: PreinstallDeps): Preinstaller {
  const pass = async (again: boolean): Promise<readonly PreinstallResult[]> => {
    const results: PreinstallResult[] = []
    if (deps.privateSession) return results
    const leave = deps.holds?.enter(originsOf(deps.sites))
    const timings: string[] = []
    const began = (deps.now ?? Date.now)()
    try {
      return await tryEach(deps, again, results, timings)
    } finally {
      leave?.()
      // What a start waits for the sites it carries is a chain of tries, one after another: this line is what says which try held it, in a report or a log, with no build of its own.
      if (timings.length > 0) deps.log?.(`[preinstalled] ${again ? 'the second round' : 'the pass'} took ${String((deps.now ?? Date.now)() - began)} ms: ${timings.join(', ')}`)
    }
  }
  return { run: async () => await pass(false), again: async () => await pass(true) }
}

/** How one try of a site ended and how long it took; `quit`: the browser began to quit during it and the site was put back as it stood. */
interface Tried { readonly outcome: PreinstallOutcome, readonly tookMs: number, readonly quit: boolean }

/** One try of `listed`: written down as started, made, and written down with how it ended, with the site held from the first to the last of them. None when the record cannot be written. */
async function tryOnce (deps: PreinstallDeps, listed: ListedSite, origin: string, timings: string[], ahead?: Loaded): Promise<Tried | undefined> {
  if (!deps.record.start(origin)) {
    noteProblem({ area: AREA, code: 'preinstall-not-recorded', summary: 'A site this browser carries was not added: the list of sites already tried could not be written.', detail: origin })
    return undefined
  }
  const done = deps.trying?.enter([origin])
  try {
    const leave = deps.quit?.whileTrying(() => { deps.record.release(origin) })
    const tried = (deps.now ?? Date.now)()
    const outcome = await attempt(deps, listed, origin, deps.record.triesOf(origin) + 1, ahead)
    const tookMs = (deps.now ?? Date.now)() - tried
    timings.push(`${new URL(origin).host} ${String(tookMs)} ms (${outcome})`)
    leave?.()
    // A try that ends once the quit began says nothing about the site unless it added it: the browser was going away under it.
    if (deps.quit?.quitting() === true && outcome !== 'installed' && outcome !== 'present') {
      deps.record.release(origin)
      return { outcome, tookMs, quit: true }
    }
    if (!deps.record.finish(origin, outcome, !isPassingOutcome(outcome))) deps.log?.(`[preinstalled] how ${origin} ended could not be written; it stays recorded as started`)
    return { outcome, tookMs, quit: false }
  } finally {
    done?.()
  }
}

/** Whether a try that ended in `tried` was refused for a passing reason at once: such a try is made once more at the end of the pass, for the sites that ask for it. */
const refusedAtOnce = (tried: Tried): boolean => tried.outcome.startsWith('refused-') && isPassingOutcome(tried.outcome) && tried.tookMs < QUICK_REFUSAL_MS

/**
 * Makes once more, in the order they were first tried, each try of the first pass that was refused at once for a passing reason and whose site `deps.retriedInPass` names: every site of the pass is in
 * by now, so what the refusal waited for (a reader another site of the pass adds) is there. A site that is not added now is left to the background rounds as it always was.
 */
async function retryAtOnce (deps: PreinstallDeps, refused: readonly { readonly listed: ListedSite, readonly origin: string }[], results: PreinstallResult[], timings: string[]): Promise<void> {
  if (refused.length === 0 || deps.retriedInPass === undefined || deps.quit?.quitting() === true) return
  let named: ReadonlySet<string>
  try {
    named = new Set(await deps.retriedInPass())
  } catch (error) {
    deps.log?.(`[preinstalled] the sites to try once more in the pass were not read: ${String(error)}`)
    return
  }
  for (const { listed, origin } of refused) {
    if (!named.has(origin)) continue
    if (deps.quit?.quitting() === true) break
    if (!deps.record.mayTry(origin)) continue
    const second = await tryOnce(deps, listed, origin, timings)
    if (second === undefined) continue
    const at = results.findIndex((result) => result.origin === origin)
    if (at >= 0) results[at] = { origin, outcome: second.outcome }
    if (second.quit) break
  }
}

async function tryEach (deps: PreinstallDeps, again: boolean, results: PreinstallResult[], timings: string[]): Promise<readonly PreinstallResult[]> {
  const refused: { listed: ListedSite, origin: string }[] = []
  for (const listed of deps.sites) {
    let origin: string
    try {
      origin = originOf(listed.site)
    } catch (error) {
      noteProblem({ area: AREA, code: 'preinstall-bad-address', summary: 'A site this browser carries was not added: its address is not one a site can have.' })
      deps.log?.(`[preinstalled] ${String(error)}`)
      continue
    }
    if (deps.quit?.quitting() === true) break
    if (again && !isPassingOutcome(deps.record.outcomeOf(origin) ?? '')) continue
    if (!deps.record.mayTry(origin)) {
      await settleInterrupted(deps, origin)
      continue
    }
    // With the extensions off, the files are read first: a site that lists nothing but extensions is neither tried nor written down, and what cannot be read is refused below as it is with them on.
    const ahead = deps.withExtensions === false ? await load(listed, origin) : undefined
    if (ahead !== undefined && 'files' in ahead && idsToAdd(deps, listed.site, ahead.files).length === 0) {
      results.push({ origin, outcome: 'skipped' })
      continue
    }
    const tried = await tryOnce(deps, listed, origin, timings, ahead)
    if (tried === undefined) continue
    results.push({ origin, outcome: tried.outcome })
    if (tried.quit) return results
    // The rounds are the second try of what a pass left; only the pass itself makes a try again at once.
    if (!again && refusedAtOnce(tried)) refused.push({ listed, origin })
  }
  await retryAtOnce(deps, refused, results, timings)
  return results
}
