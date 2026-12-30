// Adds the sites a build lists at the start of a profile, each through the install runner as an install the person pressed Add on, with the
// files from the build's packet store, checked against the bundle hash the build embedded. The site is written down before anything is added and again with its outcome. A site that was added, or whose
// integrations the profile already held, is not tried again, so what the person removed is never added back; one that was not added is tried at the next start, until it has had three counted tries.
// A try counts when it ended in an answer about the site; one refused for a passing reason (`isPassingRefusal`) or cancelled does not, so it is tried again whenever the browser starts, and `again` tries it
// once more in the same run.
import { noteProblem } from '../diagnostics/problem-hook.js'
import type { InstallRunResult, InstallRunner } from '../integrations/install-runner.js'
import { runsPrograms } from '../integrations/declared-sockets.js'
import { isPassingRefusal } from '../integrations/run-refusals.js'
import { manifestOf } from '../shipped-bundle/listed-files.js'
import type { Holds } from './holds.js'
import type { QuitNotice } from './launch.js'
import type { ListedSite } from './listed.js'
import { MAX_PREINSTALL_TRIES, laterIdsOf, laterKey } from './record.js'
import type { PreinstallOutcome, PreinstallRecord } from './record.js'
import type { PreinstalledSite } from './sites.js'
import { originOf } from '../integrations/install-entry-points.js'
import { checkSnapshot } from './snapshot.js'

const AREA = 'integration'

export interface PreinstallResult {
  readonly origin: string
  /** `skipped`: the site lists nothing a pre-install adds now (only programs to run, or extensions while `PreinstallDeps.withExtensions` is off); nothing was tried or written down. */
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
  /** Called once the rows of `site` are added, to set how each starts (`PreinstalledSite.starts`); not called for a site the profile already held, unless the try before was cut short. */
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
  /** Whether the profile holds a row of `origin`: only then is it tried with the ids a later build gave the site (`PacketListing.later`). Absent: none is tried. */
  readonly holdsRows?: (origin: string) => boolean
  /**
   * Brings the rows the profile holds of `origin` to `files`, where that asks the person nothing, so an integration added from them runs beside them. `newer`: the rows are of a
   * later version than the files, which are left alone, and nothing is added now.
   */
  readonly bringToBuild?: (site: PreinstalledSite, origin: string, files: ReadonlyMap<string, Uint8Array>) => Promise<'ready' | 'newer'>
  /** The clock the pass times each site with, in milliseconds; absent, the real one. */
  readonly now?: () => number
  /** Whether `site`'s try starts no test host because the build carries its files (`carriedByBuild`): the pass's line says so beside the try, so a start that held on to a host is told from one that ran none. Said only of a try that added the site or found it held. Absent, no try is. */
  readonly checkedByBuild?: (site: PreinstalledSite, origin: string) => boolean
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

/**
 * The ids of `site` to add from its checked `files`. A declaration that runs a program on this computer is never among them: its grant is the
 * severe one, and a pre-install answers the question with nobody there, so the person adds it. Without the extensions, those are left out too.
 */
function idsToAdd (deps: PreinstallDeps, site: PreinstalledSite, files: ReadonlyMap<string, Uint8Array>): readonly string[] {
  const read = manifestOf(files)
  const left = (read.ok ? read.manifest.integrations ?? [] : []).filter((declaration) => runsPrograms(declaration) || (deps.withExtensions === false && declaration.type === 'extension'))
  const ids = new Set(left.map((declaration) => declaration.id))
  return site.ids.filter((id) => !ids.has(id))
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

/** `cutShort`: the try before this one was started and never ended, so the rows it finds held may be the ones that try added and did not settle. */
async function attempt (deps: PreinstallDeps, listed: ListedSite, origin: string, tries: number, ahead?: Loaded, cutShort = false): Promise<PreinstallOutcome | 'skipped'> {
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
  const settle = (): void => {
    try {
      deps.settle?.(site, origin)
    } catch (error) {
      deps.log?.(`[preinstalled] how the rows of ${origin} start was not set: ${String(error)}`)
    }
  }
  try {
    const ids = idsToAdd(deps, site, loaded.files)
    // Nothing a pre-install may add: asking for no ids would be asking for all of them.
    if (ids.length === 0) return 'skipped'
    const result = await installWithOptional(deps.runnerFor(site, origin, loaded.files, notices), origin, ids, site.optional ?? [], notices)
    for (const words of notices) noteRefused(origin, 'notice', words)
    if (result.outcome === 'installed') {
      settle()
      return 'installed'
    }
    if (result.outcome === 'cancelled') {
      noteRefused(origin, 'cancelled', 'the install was stopped before it finished.', 'passing')
      return 'cancelled'
    }
    if (result.refusals.length > 0 && result.refusals.every((refusal) => refusal.code === 'already-added')) {
      if (cutShort) settle()
      return 'present'
    }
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

/** Tries `listed` as a whole when the record allows it. `quit`: the browser is going away, and nothing more is begun. */
async function tryWhole (deps: PreinstallDeps, again: boolean, listed: ListedSite, origin: string, results: PreinstallResult[], timings: string[]): Promise<'quit' | 'done'> {
  if (again && !isPassingOutcome(deps.record.outcomeOf(origin) ?? '')) return 'done'
  if (!deps.record.mayTry(origin)) {
    await settleInterrupted(deps, origin)
    return 'done'
  }
  // With the extensions off, the files are read first: a site with nothing to add is neither tried nor written down, and what cannot be read is refused below as it is with them on.
  const ahead = deps.withExtensions === false ? await load(listed, origin) : undefined
  if (ahead !== undefined && 'files' in ahead && idsToAdd(deps, listed.site, ahead.files).length === 0) {
    results.push({ origin, outcome: 'skipped' })
    return 'done'
  }
  const cutShort = deps.record.cutShortOf(origin) > 0
  if (!deps.record.start(origin)) {
    noteProblem({ area: AREA, code: 'preinstall-not-recorded', summary: 'A site this browser carries was not added: the list of sites already tried could not be written.', detail: origin })
    return 'done'
  }
  const leave = deps.quit?.whileTrying(() => { deps.record.release(origin) })
  const tried = (deps.now ?? Date.now)()
  const outcome = await attempt(deps, listed, origin, deps.record.triesOf(origin) + 1, ahead, cutShort)
  timings.push(`${new URL(origin).host} ${String((deps.now ?? Date.now)() - tried)} ms (${outcome}${(outcome === 'installed' || outcome === 'present') && deps.checkedByBuild?.(listed.site, origin) === true ? '; checked by the build' : ''})`)
  leave?.()
  if (outcome === 'skipped') {
    deps.record.forget(origin)
    results.push({ origin, outcome })
    return 'done'
  }
  // A try that ends once the quit began says nothing about the site unless it added it: the browser was going away under it.
  if (deps.quit?.quitting() === true && outcome !== 'installed' && outcome !== 'present') {
    deps.record.release(origin)
    results.push({ origin, outcome })
    return 'quit'
  }
  if (!deps.record.finish(origin, outcome, !isPassingOutcome(outcome))) deps.log?.(`[preinstalled] how ${origin} ended could not be written; it stays recorded as started`)
  // A packet added whole holds what a later build gave it, so a later id is never tried over it, and one the person removes stays removed.
  if (outcome === 'installed' || outcome === 'present') {
    for (const id of laterIdsOf(listed.site)) deps.record.finish(laterKey(origin, id), outcome, true)
  }
  results.push({ origin, outcome })
  return 'done'
}

/** `site` as far as the one id `id` of it goes: what a try of it adds and how its row starts. */
function onlyId (site: PreinstalledSite, id: string): PreinstalledSite {
  const { optional: _optional, later: _later, starts, ...rest } = site
  const start = starts?.[id]
  return { ...rest, ids: [id], ...(start === undefined ? {} : { starts: { [id]: start } }) }
}

/** The ids a later build gave `listed`, each tried once over a profile that already holds the packet's rows. Its result is told in the log and the record alone: no caller reads it as the packet's. */
async function tryLater (deps: PreinstallDeps, again: boolean, listed: ListedSite, origin: string, timings: string[]): Promise<void> {
  if (deps.holdsRows === undefined || deps.record.mayTry(origin)) return
  for (const id of laterIdsOf(listed.site)) {
    const key = laterKey(origin, id)
    if (deps.quit?.quitting() === true) return
    if (again && !isPassingOutcome(deps.record.outcomeOf(key) ?? '')) continue
    if (!deps.record.mayTry(key)) {
      if (deps.record.cutShortOf(key) > 0) deps.record.giveUp(key, 'refused-interrupted')
      continue
    }
    if (!deps.holdsRows(origin)) {
      // The person removed the whole packet, which stays removed: written down so that an Add of one of its integrations brings no other with it at a later start.
      if (deps.record.added(origin)) deps.record.giveUp(key, 'refused-removed')
      continue
    }
    const one: ListedSite = { ...listed, site: onlyId(listed.site, id) }
    const cutShort = deps.record.cutShortOf(key) > 0
    if (!deps.record.start(key)) {
      noteProblem({ area: AREA, code: 'preinstall-not-recorded', summary: 'A site this browser carries was not added: the list of sites already tried could not be written.', detail: origin })
      continue
    }
    const leave = deps.quit?.whileTrying(() => { deps.record.release(key) })
    const tried = (deps.now ?? Date.now)()
    const loaded = await load(one, origin)
    let held: 'ready' | 'newer' = 'ready'
    try {
      if ('files' in loaded) held = await deps.bringToBuild?.(one.site, origin, loaded.files) ?? 'ready'
    } catch (error) {
      deps.log?.(`[preinstalled] the rows of ${origin} were not brought to this build's files: ${String(error)}`)
    }
    if (held === 'newer') {
      leave?.()
      deps.record.release(key)
      deps.log?.(`[preinstalled] ${origin} runs a later version than this build carries, so ${id} is not added from the build's files`)
      continue
    }
    const outcome = await attempt(deps, one, origin, deps.record.triesOf(key) + 1, loaded, cutShort)
    timings.push(`${new URL(origin).host}#${id} ${String((deps.now ?? Date.now)() - tried)} ms (${outcome})`)
    leave?.()
    if (outcome === 'skipped') {
      deps.record.forget(key)
      continue
    }
    if (deps.quit?.quitting() === true && outcome !== 'installed' && outcome !== 'present') {
      deps.record.release(key)
      return
    }
    if (!deps.record.finish(key, outcome, !isPassingOutcome(outcome))) deps.log?.(`[preinstalled] how ${key} ended could not be written; it stays recorded as started`)
  }
}

async function tryEach (deps: PreinstallDeps, again: boolean, results: PreinstallResult[], timings: string[]): Promise<readonly PreinstallResult[]> {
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
    if (await tryWhole(deps, again, listed, origin, results, timings) === 'quit') break
    await tryLater(deps, again, listed, origin, timings)
  }
  return results
}
