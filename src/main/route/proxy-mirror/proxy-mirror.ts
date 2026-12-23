// Copies the system's proxy settings into the config the route controller gives the sessions that follow the system, and keeps
// the copy true. It reads the settings every 30 seconds and asks Chromium's own answer (a session that stays on the system's config)
// every 2 seconds, a slow read or not, which shows a proxy turned on, off or moved at once. A copy is applied only after a session
// of its own, set to it, answers the same as Chromium's session for the same addresses; when it does not, twice running, or when the settings
// cannot be read or carried, every session stays on `{ mode: 'system' }`, where the guard for the names the verifier serves decides.
// A read that fails is made again at once with longer, then again soon; a name asked for meanwhile waits (`nextFinding`). A copy
// already applied is kept through a read that fails or a check that gets no answer, while Chromium's base answers are what they
// were when the copy passed its check. A script the system names is fetched, wrapped and copied the same way. Electron-free
// over the calls it is handed.

import type { SystemProxyConfig } from '../system-follow.js'
import { withinAwake } from '../within.js'
import { BASE_CANARIES, exceptionCanaries, otherWay, UNANSWERED } from './canaries.js'
import { mirroredConfig, mirroredScriptConfig } from './mirrored-config.js'
import { nothingTold } from './mirror-status.js'
import type { MirrorProbe, MirrorReason, MirrorStatus } from './mirror-status.js'
import type { SettingsSourceName, SystemSettings } from './settings-source.js'

/** How often Chromium's own answer is asked, in process. Provisional: a proxy turned on is followed after about this long. */
export const ANSWER_EVERY_MS = 2_000
/** How often the settings are read. Provisional: an edit of the exceptions alone is followed after about this long. */
export const READ_EVERY_MS = 30_000
/** How long a change in Chromium's answers alone, with the settings the same, starts no read after one did. */
export const ANSWERS_QUIET_MS = 2 * READ_EVERY_MS
/** How long Chromium's answer for the ordinary addresses counts as the current one where the settings say to look for a script: five of the two-second questions, so that a busy moment does not make it lapse. */
export const PROBE_FRESH_MS = 5 * ANSWER_EVERY_MS
/** How long the first read and check may hold the start of the browser. */
export const START_BOUND_MS = 6_000
/** How long one question to a session, or one set of the check session, may take. */
const CALL_MS = 5_000
/** How long a fetched script is used before it is fetched again: Chromium notices an edit of a script at the same address very late, if ever. */
export const SCRIPT_EVERY_MS = 30 * 60_000
/** The least time between two fetches that a change in Chromium's answers, or a failed fetch, starts. */
export const SCRIPT_RECHECK_MS = 20_000
/** How soon a failed read is made again, one wait after another; past the last, at `READ_EVERY_MS` as any read. */
export const RETRY_AFTER_MS = [1_000, 2_000, 4_000, 8_000, 16_000]
/** The failed reads in a row after which the settings count as unreadable for good: the log says so, and a name no longer starts a read of its own. */
export const FAILS_FOR_GOOD = 3
/** How long a fetch of the script may hold a pass. */
const SCRIPT_CALL_MS = 35_000

const SYSTEM: SystemProxyConfig = { mode: 'system' }

/** What a pass came to: the config the sessions should be set to, or that the copy applied stays as it is. */
type Decision = { readonly config: SystemProxyConfig, readonly reason: MirrorReason, readonly mode: MirrorStatus['mode'] } | 'kept'
/** How a copy answered against Chromium's own: the same, otherwise, or a question that got no answer. */
type Verdict = 'agrees' | 'differs' | 'unanswered'

export interface ProxyMirrorDeps {
  readonly source: SettingsSourceName
  /** Reads the settings, or undefined when this computer's cannot be read yet: the mirror then does nothing at all. Never rejects. */
  readonly read: ((patient?: boolean) => Promise<SystemSettings>) | undefined
  /** Nothing follows the system (a window held to a tunnel). */
  readonly held?: boolean
  /** The text of the proxy script at `url`, fetched direct; rejects when it cannot be. Without it, a script stays with the system. */
  readonly fetchScript?: (url: string) => Promise<string>
  /** Makes Chromium's own session read its settings and its script again, so that it answers for the script as it is now. */
  readonly reloadSystem?: () => Promise<void>
  /** Chromium's own answer for the address, from a session that stays on `{ mode: 'system' }`. */
  readonly systemAnswer: (url: string) => Promise<string>
  /** A session of the mirror's own: set to a config to try, then asked. */
  readonly check: { readonly set: (config: SystemProxyConfig) => Promise<void>, readonly answer: (url: string) => Promise<string> }
  /** `config()` has changed: every session that follows the system takes it. Resolves with whether every one did; the mirror calls it again on its next pass when one did not. */
  readonly apply: () => Promise<boolean>
  readonly log?: (line: string) => void
}

/** What a pass saw and decided, for whoever follows the mirror instead of reading the settings again. */
export interface MirrorPass {
  readonly status: MirrorStatus
  /** Chromium's own answer for each of `BASE_CANARIES`, in their order, as the pass asked it; `unanswered` for a question that got none. */
  readonly answers: readonly string[]
  /** Moves when a read found other settings, or another text of the script they name. A failed read moves nothing. */
  readonly revision: number
}

export interface ProxyMirror {
  /** What the sessions that follow the system are set to now; `{ mode: 'system' }` until a copy has been checked. */
  config: () => SystemProxyConfig
  status: () => MirrorStatus
  /** Calls `listener` at the end of every pass, including one that changed nothing, with what that pass saw, and when Chromium's answers move between two or during one, with nothing told of the settings yet. Returns the call that removes it. A listener that throws is skipped and the mirror goes on. */
  onPass: (listener: (pass: MirrorPass) => void) => () => void
  /** Reads once (bounded), then keeps reading. Resolves with nothing read at all when this computer's settings cannot be read yet. */
  start: () => Promise<void>
  /** Reads, checks and applies once; resolves when that ended. */
  refresh: () => Promise<void>
  /** Resolves when the read or question that may say something has ended, starting one where none is under way (`mirror-status.ts`). */
  nextFinding: () => Promise<void>
  /** Calls `listener` whenever the mirror has just looked and can tell. Returns the call that removes it. */
  onTold: (listener: () => void) => () => void
  stop: () => void
}

const STAY_REASON: Readonly<Record<Exclude<SystemSettings['kind'], 'manual' | 'script'>, MirrorReason>> = {
  none: 'no-proxy', detect: 'detect', unsupported: 'unsupported', unreadable: 'unreadable'
}

export function createProxyMirror (deps: ProxyMirrorDeps): ProxyMirror {
  const log = deps.log ?? ((line: string) => { console.info(line) })
  let applied: SystemProxyConfig = SYSTEM
  /** Whether every session took `applied`; when one did not, the next pass calls `apply` again. */
  let taken = true
  let status: MirrorStatus = { source: deps.source, mode: 'unknown', state: 'system', reason: deps.held === true ? 'held' : deps.read === undefined ? 'no-reader' : 'starting' }
  /** What the last pass looked at, so a pass that sees the same does nothing. */
  let lastInputs = ''
  let lastAnswers = ''
  let revision = 0
  let revised = ''
  /** Moves when a read comes in: an answer of Chromium's taken before it says nothing of the settings it found. */
  let readGeneration = 0
  /** Chromium's last answer for the ordinary addresses, whether every one was DIRECT, and under which read. */
  let probe: { readonly direct: boolean, readonly answered: boolean, readonly at: number, readonly generation: number } | undefined
  /** What the guard reads from the moment a read finds settings that may run code until the pass that checks them ends: the pass takes as long as a script's fetch, and the sessions are put on the system's config only at its end. */
  let interim: MirrorStatus | undefined
  /** The script the settings name, as last fetched. A failed fetch keeps the text for the same address. */
  let script: { readonly url: string, readonly text: string, readonly fetchedAt: number, readonly tried: number } | undefined
  /** Moves whenever the text of the script changes, so that the pass sees a new script as a new input. */
  let scriptVersion = 0
  /** The config made for the script as of `scriptVersion`: wrapping and encoding a megabyte takes about 160 ms of the main thread, and each attempt of each pass that is not settled asks for it. */
  let built: { readonly version: number, readonly config: SystemProxyConfig } | undefined
  /** Chromium's answers for the ordinary addresses as last seen, by a pass or between two; one that did not come leaves the one before it. */
  let looked: readonly string[] = []
  /** Chromium's answers moved since the read of the pass now running began, so what it finds may be the settings of before. */
  let overtaken = false
  /** The pass now running was made because the one before it was overtaken. */
  let reread = false
  /** Until then a change in Chromium's answers alone starts no read: a script that answers by the clock or at random changes them at every question, and each read of the settings spawns a process. */
  let answersQuietUntil = 0
  /** What the pass now running did with the script, so that it fetches and reloads once and not again for the same difference. */
  let passFetched = false
  let passReloaded = false
  const listeners = new Set<(pass: MirrorPass) => void>()
  let running: Promise<void> | undefined
  let queued = false
  let stopped = false
  let timers: Array<ReturnType<typeof setInterval>> = []
  const toldListeners = new Set<() => void>()
  /** Failed reads in a row, and the read waiting to be made again after the last. */
  let failed = 0
  let again: ReturnType<typeof setTimeout> | undefined
  /** What the guard reads while nothing can be told of the settings. */
  const untold: MirrorStatus = { source: deps.source, mode: 'unknown', state: 'system', reason: 'starting' }

  const ask = async (question: (url: string) => Promise<string>, url: string): Promise<string | undefined> => {
    try {
      return (await withinAwake(question(url), CALL_MS, 'a session did not answer')).trim()
    } catch {
      return undefined
    }
  }

  /** Chromium's own answer for the ordinary addresses, kept as the probe when no read has come in since it was asked. */
  async function sample (): Promise<string> {
    const generation = readGeneration
    // An answer is as old as its question: a stall or a sleep between the two must not make it look fresh.
    const at = Date.now()
    const answers = await Promise.all(BASE_CANARIES.map(async (url) => await ask(deps.systemAnswer, url) ?? UNANSWERED))
    const direct = answers.every((answer) => answer === 'DIRECT')
    // A proxy in one answer is a finding; a question that got none tells nothing.
    const answered = direct || answers.some((answer) => answer !== 'DIRECT' && answer !== UNANSWERED)
    if (generation === readGeneration) probe = { direct, answered, at, generation }
    return answers.join('\n')
  }

  /** Whether `answers` name another way than the ones last looked at, which they replace. */
  function moved (answers: string): boolean {
    const before = looked
    looked = answers.split('\n').map((answer, at) => answer === UNANSWERED ? before[at] ?? answer : answer)
    return otherWay(before, looked)
  }

  /** What the probe says now: nothing, where no answer was taken after the last read or the last is old. */
  function probeNow (): MirrorProbe {
    if (probe === undefined || probe.generation !== readGeneration || Date.now() - probe.at > PROBE_FRESH_MS || !probe.answered) return 'unsure'
    return probe.direct ? 'direct' : 'not-direct'
  }

  function published (): MirrorStatus {
    const current = interim ?? status
    return current.mode === 'detect' ? { ...current, probe: probeNow() } : current
  }

  /** How a session set to `config` answers beside Chromium's own, for the base addresses and the ones the exceptions cover. A real difference outweighs a question that got no answer. */
  async function check (config: SystemProxyConfig, exceptions: readonly string[]): Promise<Verdict> {
    if (stopped) return 'unanswered'
    try {
      await withinAwake(deps.check.set(config), CALL_MS, 'the check session was not set')
    } catch {
      return 'unanswered'
    }
    const urls = [...BASE_CANARIES, ...exceptionCanaries(exceptions)]
    const pairs = await Promise.all(urls.map(async (url) => await Promise.all([ask(deps.systemAnswer, url), ask(deps.check.answer, url)])))
    if (pairs.some(([system, copy]) => system !== undefined && copy !== undefined && system !== copy)) return 'differs'
    return pairs.some(([system, copy]) => system === undefined || copy === undefined) ? 'unanswered' : 'agrees'
  }

  /**
   * What the sessions should be set to for `settings`. A copy that Chromium's answer does not match is tried once more after a fresh
   * read, since the settings may have changed between the read and the question. With `keepable` (a checked copy is applied and
   * Chromium's base answers have not moved), a read that failed or a check that got no answer decides nothing: the copy stays.
   */
  async function decide (settings: SystemSettings, read: (patient?: boolean) => Promise<SystemSettings>, keepable: boolean): Promise<Decision> {
    let current = settings
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt === 1) {
        current = await read(true)
        if (current.kind === 'unreadable') countFailure(true)
      }
      if (current.kind === 'unreadable' && attempt === 0 && keepable) return 'kept'
      if (current.kind !== 'manual' && current.kind !== 'script') return { config: SYSTEM, reason: STAY_REASON[current.kind], mode: current.kind }
      // A difference that stays means Chromium's session may hold another text than the fetch did: it is made to read the script again.
      if (current.kind === 'script' && attempt === 1) {
        if (!passFetched && !passReloaded) await updateScript(current.url, true)
        if (!passReloaded) await reloadSystem()
      }
      const config = current.kind === 'manual' ? mirroredConfig(current) : scriptConfig(current.url)
      if (config === undefined) {
        if (current.kind === 'script') return { config: SYSTEM, reason: 'unfetched', mode: 'script' }
        continue
      }
      const verdict = await check(config, current.kind === 'manual' ? current.exceptions : [])
      if (verdict === 'agrees') return { config, reason: 'copied', mode: current.kind }
      if (verdict === 'unanswered' && attempt === 0 && keepable) return 'kept'
    }
    return { config: SYSTEM, reason: 'disagrees', mode: settings.kind === 'script' ? 'script' : 'manual' }
  }

  /** The config for the script fetched from `url`, or undefined when none was fetched. */
  function scriptConfig (url: string): SystemProxyConfig | undefined {
    if (script?.url !== url) return undefined
    if (built?.version !== scriptVersion) built = { version: scriptVersion, config: mirroredScriptConfig(script.text) }
    return built.config
  }

  /**
   * Fetches the script at `url` when it is due: for a new address, once its text is older than half an hour, when Chromium's answers
   * moved (an edit it noticed), when a fetch failed, or when `force` says so. A fetch that fails keeps the text for the same address.
   * When the text changed, Chromium's own session is made to read its script again, since it would not notice the edit for a long
   * time and the check would find the copy different. Resolves with whether it did.
   */
  async function updateScript (url: string, force: boolean, answersMoved = false): Promise<boolean> {
    const fetchScript = deps.fetchScript
    const held = script?.url === url ? script : undefined
    const now = Date.now()
    if (fetchScript === undefined) return false
    const due = held === undefined || force || now - held.fetchedAt >= SCRIPT_EVERY_MS || ((answersMoved || held.tried > held.fetchedAt) && now - held.tried >= SCRIPT_RECHECK_MS)
    if (!due) return false
    let text: string | undefined
    passFetched = true
    try {
      text = await withinAwake(fetchScript(url), SCRIPT_CALL_MS, 'the proxy script took too long')
    } catch {
      text = undefined
    }
    if (stopped) return false
    if (text === undefined) {
      script = held === undefined ? undefined : { ...held, tried: now }
      return false
    }
    script = { url, text, fetchedAt: now, tried: now }
    if (text === held?.text) return false
    scriptVersion += 1
    return held !== undefined && await reloadSystem()
  }

  /** Makes Chromium's own session read its script again. Resolves with whether it did. */
  async function reloadSystem (): Promise<boolean> {
    const reload = deps.reloadSystem
    if (reload === undefined || stopped) return false
    passReloaded = true
    try {
      await withinAwake(reload(), CALL_MS, 'Chromium did not read its script again')
      return true
    } catch {
      return false
    }
  }

  /** Has every session set to `applied`; false when one did not, or the call itself failed. */
  async function applyOnce (): Promise<boolean> {
    try {
      return await deps.apply()
    } catch (error) {
      console.error('[route] setting the sessions to the system proxy failed:', error instanceof Error ? error.message : 'unexpected error')
      return false
    }
  }

  /** Calls `apply` again for a config that not every session took. */
  async function retryApply (): Promise<void> {
    if (taken || stopped) return
    taken = await applyOnce()
  }

  /** One pass; resolves with the base answers it saw, or undefined when it did nothing. */
  async function pass (): Promise<string | undefined> {
    const read = deps.read
    if (read === undefined || stopped) return undefined
    passFetched = false
    passReloaded = false
    reread = overtaken
    overtaken = false
    try {
      let settings = await read()
      if (settings.kind === 'unreadable' && !stopped) {
        // One failed or late read is not a finding. A session on the system's config is asked nothing about a name until the second has ended.
        if (applied === SYSTEM && status.reason !== 'unreadable') interim = untold
        settings = await read(true)
      }
      readGeneration += 1
      countFailure(settings.kind === 'unreadable')
      // The sessions that follow the system are put on its config only at the end of the pass, and the pass may wait on a script's fetch: until then the guard reads what the read found, where that may run code and the status said it did not.
      if (!overtaken && applied === SYSTEM && settings.kind !== 'none' && settings.kind !== status.mode) interim = { source: deps.source, mode: settings.kind, state: 'system', reason: 'starting' }
      return await settle(read, settings)
    } finally {
      interim = overtaken && applied === SYSTEM ? untold : undefined
    }
  }

  /** Has a failed read made again soon, and says in the log when reads keep failing. */
  function countFailure (failedNow: boolean): void {
    clearTimeout(again)
    failed = failedNow ? failed + 1 : 0
    if (failed === FAILS_FOR_GOOD) log(`[route] proxy settings: cannot be read (${deps.source}), so a name Orivon serves opens only once a read works, the proxy is off, or through a tunnel`)
    const wait = failedNow ? RETRY_AFTER_MS[failed - 1] : undefined
    if (wait === undefined || stopped) return
    again = setTimeout(() => { void refresh() }, wait) // orivon:floating-ok -- refresh never rejects
    again.unref()
  }

  async function settle (read: (patient?: boolean) => Promise<SystemSettings>, settings: SystemSettings): Promise<string | undefined> {
    let answers = await sample()
    if (settings.kind === 'script') {
      if (await updateScript(settings.url, false, answers !== lastAnswers)) answers = await sample()
    } else if (settings.kind !== 'unreadable') {
      script = undefined
      built = undefined
    }
    const inputs = JSON.stringify([settings, scriptVersion])
    const turned = moved(answers) && inputs === lastInputs && (settings.kind === 'none' || settings.kind === 'detect')
    // A first read has nothing before it to have moved from: it found no proxy, and Chromium names one.
    const missed = lastInputs === '' && settings.kind === 'none' && looked.some((answer) => answer !== 'DIRECT' && answer !== UNANSWERED)
    // What was read may be the settings of before Chromium's answers moved.
    if ((turned || missed) && Date.now() >= answersQuietUntil) overtake()
    if (settings.kind !== 'unreadable' && inputs !== revised) {
      revised = inputs
      revision += 1
    }
    const settled = status.reason !== 'starting' && status.reason !== 'unreadable' && status.reason !== 'disagrees'
    if (settled && inputs === lastInputs && answers === lastAnswers) {
      await retryApply()
      return answers
    }
    const outcome = await decide(settings, read, applied !== SYSTEM && answers === lastAnswers)
    if (stopped) return undefined
    if (outcome === 'kept') {
      await retryApply()
      return answers
    }
    // Answers that moved during the read are the next read's to explain, so they are no sign yet of a script that answers otherwise each time.
    answersQuietUntil = inputs === lastInputs && otherWay(lastAnswers.split('\n'), answers.split('\n')) && (!overtaken || reread) ? Date.now() + ANSWERS_QUIET_MS : 0
    lastInputs = inputs
    lastAnswers = answers
    const next: MirrorStatus = { source: deps.source, mode: outcome.mode, state: outcome.config === SYSTEM ? 'system' : 'mirrored', reason: outcome.reason }
    const publish = (): void => {
      if (JSON.stringify(next) !== JSON.stringify(status)) log(`[route] system proxy: ${next.state === 'mirrored' ? 'copied' : 'left to the system'} (${next.source}, ${next.mode}, ${next.reason})`)
      status = next
      interim = overtaken && next.state === 'system' ? untold : undefined
    }
    // Sessions are put on the system's config one by one: one that already is must be judged by what the settings now are, not by the copy it left.
    if (next.state === 'system') publish()
    if (JSON.stringify(outcome.config) !== JSON.stringify(applied) || !taken) {
      applied = outcome.config
      taken = await applyOnce()
    }
    publish()
    return answers
  }

  /** Tells the listeners what a pass saw. `sample` joins the answers with a newline, which no answer holds. */
  function announce (answers: string): void {
    const seen: MirrorPass = { status: published(), answers: answers.split('\n'), revision }
    for (const listener of listeners) {
      try {
        listener(seen)
      } catch (error) {
        console.error('[route] a listener of the system proxy mirror failed:', error instanceof Error ? error.message : 'unexpected error')
      }
    }
  }

  function tell (): void {
    if (stopped || nothingTold(published())) return
    for (const listener of [...toldListeners]) {
      try {
        listener()
      } catch (error) {
        console.error('[route] a listener of the system proxy mirror failed:', error instanceof Error ? error.message : 'unexpected error')
      }
    }
  }

  async function nextFinding (): Promise<void> {
    if (stopped || deps.read === undefined || deps.held === true) return
    if (running !== undefined) {
      // The pass that can tell may have another behind it, as slow as itself.
      let heard: () => void = () => {}
      const told = new Promise<void>((resolve) => { heard = resolve })
      toldListeners.add(heard)
      try { await Promise.race([running, told]) } finally { toldListeners.delete(heard) }
      return
    }
    // The settings are read: only Chromium's answer is missing or old.
    if (status.mode === 'detect') {
      await sample()
      tell()
      return
    }
    if (failed >= FAILS_FOR_GOOD) return
    await refresh()
  }

  /** One pass at a time; a call during one runs one more pass after it. Never rejects. */
  function refresh (): Promise<void> {
    if (running !== undefined) {
      queued = true
      return running
    }
    const loop = async (): Promise<void> => {
      do {
        queued = false
        try {
          const answers = await pass()
          if (answers !== undefined && !stopped) {
            announce(answers)
            tell()
          }
        } catch (error) {
          console.error('[route] reading the system proxy failed:', error instanceof Error ? error.message : 'unexpected error')
        }
      } while (queued && !stopped)
    }
    running = loop().finally(() => { running = undefined })
    return running
  }

  /** The pass now running may be of the settings before: another goes after it, and nothing is told until that one's read. */
  function overtake (): void {
    overtaken = true
    queued = true
  }

  async function tick (): Promise<void> {
    if (stopped) return
    const answers = await sample()
    if (stopped) return
    // Not looked at while quiet, so that what moved meanwhile is heard afterwards.
    const heard = Date.now() >= answersQuietUntil && moved(answers)
    if (heard) {
      // The read that says what the settings are now may take a minute: whoever acts on a move hears of this one before it.
      if (running !== undefined) overtake()
      if (applied === SYSTEM) interim = untold
      announce(answers)
    }
    tell()
    if (running === undefined && (heard || (answers !== lastAnswers && Date.now() >= answersQuietUntil))) await refresh()
  }

  return {
    config: () => applied,
    status: published,
    onPass: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    start: async () => {
      if (deps.read === undefined || deps.held === true) return
      await withinAwake(refresh(), START_BOUND_MS, 'the first read of the system proxy took too long').catch(() => {})
      if (stopped) return
      timers = [
        setInterval(() => { void tick() }, ANSWER_EVERY_MS), // orivon:floating-ok -- tick asks sessions through `ask`, which catches
        setInterval(() => { void refresh() }, READ_EVERY_MS) // orivon:floating-ok -- refresh never rejects
      ]
      for (const timer of timers) timer.unref()
    },
    refresh,
    nextFinding,
    onTold: (listener) => {
      toldListeners.add(listener)
      return () => { toldListeners.delete(listener) }
    },
    stop: () => {
      stopped = true
      clearTimeout(again)
      for (const timer of timers) clearInterval(timer)
      timers = []
    }
  }
}
