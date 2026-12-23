// Copies the system's proxy settings into the config the route controller gives the sessions that follow the system, and keeps
// the copy true. It reads the settings every 30 seconds and asks Chromium's own answer (a session that stays on the system's config)
// every 2 seconds, which shows a proxy turned on, off or moved at once. A copy is applied only after a session of its own,
// set to it, answers the same as Chromium's session for the same addresses; when it does not, twice running, or when the settings
// cannot be read or carried, every session stays on `{ mode: 'system' }`, where the guard for the names the verifier serves decides.
// A read that fails is made again at once with longer, then again soon; a name asked for meanwhile waits (`nextFinding`). A copy
// already applied is kept through a read that fails or a check that gets no answer, while Chromium's base answers are what
// they were when the copy passed its check. A script the system names is fetched, wrapped and copied the same way. Where the name front
// listens, the copy is first tried as one script of Orivon's own (`name-script.ts`) that answers the front for a name on the integration
// path and the system's own answer for every other host; it is checked against Chromium's own answers on hosts the script leaves to the
// computer, and when it does not agree, or cannot be made, the setting keeps the copy above. A move of the router changes only the lists
// the script carries, so the sessions are given them at once over the base the script was checked with, ahead of any read or check.
// Electron-free over the calls it is handed.

import type { SystemProxyConfig } from '../system-follow.js'
import { withinAwake } from '../within.js'
import { bridgeCarries, bridgeConfigFor } from './bridge-mode.js'
import { BASE_CANARIES, baseCanaries, exceptionCanaries } from './canaries.js'
import { createDiscoveredScript } from './discovered-script.js'
import { CALL_MS, createMirrorChecker } from './mirror-check.js'
import { mirroredConfig, mirroredScriptConfig } from './mirrored-config.js'
import { nothingTold, STAY_REASON, statusWords } from './mirror-status.js'
import type { MirrorCheck, MirrorConfigKind, MirrorProbe, MirrorStatus } from './mirror-status.js'
import type { ConfigFacts, Decision, MirrorPass, ProxyMirror, ProxyMirrorDeps } from './mirror-types.js'
import { leftToComputer } from './name-routing.js'
import type { NameRouting } from './name-routing.js'
import { createNameComposer } from './name-script.js'
import type { ScriptBase } from './name-script.js'
import { environmentSetsProxy } from './read-environment.js'
import type { SystemSettings } from './settings-source.js'
import { createSignInBlocks } from './sign-in-blocks.js'

export type { MirrorPass, ProxyMirror, ProxyMirrorDeps } from './mirror-types.js'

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

const SYSTEM_FACTS: ConfigFacts = { config: 'system' }
const DIRECT_BASE: ScriptBase = { kind: 'direct' }


export function createProxyMirror (deps: ProxyMirrorDeps): ProxyMirror {
  const log = deps.log ?? ((line: string) => { console.info(line) })
  /** The config the sessions stay on where nothing is copied or composed: the computer's own, or the start's proxy where the start names one. */
  const SYSTEM: SystemProxyConfig = deps.fallback ?? { mode: 'system' }
  let applied: SystemProxyConfig = SYSTEM
  /** What `applied` is: set with it, before the sessions are told, since a listener of the change (the requests with no session) asks. */
  let appliedKind: MirrorConfigKind = 'system'
  /** The system's manual settings as a plain copy, while one is applied or a composed script stands over them. */
  let copy: SystemProxyConfig | undefined
  /** What the composed script applied was made from, while one is: a move of the router makes it again over this. */
  let appliedBase: ScriptBase | undefined
  const composer = createNameComposer()
  /** The script the computer finds by itself, where its settings only say to look for one and Chromium's answer shows it found one. */
  const discovery = createDiscoveredScript({ discover: deps.discover, fetchScript: deps.fetchScript, log })
  /** What the last pass composed under, as JSON, so that a moved router or a front on another port starts a pass. */
  let lastRouting = ''
  /** Whether every session took `applied`; when one did not, the next pass calls `apply` again. */
  let taken = true
  /** The bridge's config for the port it listens on, made once for each port: a session set to that very object is on the bridge, whatever port the bridge has since. */
  let bridge: { readonly key: string, readonly config: SystemProxyConfig } | undefined
  const bridges = new WeakSet<SystemProxyConfig>()
  /** The computer's setting the bridge was last given (alone: not the routing, the bridge's port or Chromium's answers), and the settings a sign-in blocked it for: it is tried again for another, and for the same one once the block lapses. */
  let bridgedFor: string | undefined
  const blocks = createSignInBlocks()
  let status: MirrorStatus = { source: deps.source, mode: 'unknown', state: 'system', reason: deps.held === true ? 'held' : deps.read === undefined ? 'no-reader' : 'starting' }
  /** What the last pass looked at, so a pass that sees the same does nothing. */
  let lastInputs = ''
  /** The last two lines the mirror logged, so that a pass that changes neither says nothing. */
  let lastSaid = statusWords(status)
  let lastScriptSaid: string | undefined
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

  /** Judges a candidate config against Chromium's own answer, and says in the log each check that found a difference. */
  const checker = createMirrorChecker({ source: deps.source, systemAnswer: deps.systemAnswer, check: deps.check, stopped: () => stopped, log })
  const { ask, check } = checker

  /** Chromium's own answer for the ordinary addresses, kept as the probe when no read has come in since it was asked. */
  async function sample (): Promise<string> {
    const generation = readGeneration
    // An answer is as old as its question: a stall or a sleep between the two must not make it look fresh.
    const at = Date.now()
    const answers = await Promise.all(BASE_CANARIES.map(async (url) => await ask(deps.systemAnswer, url) ?? 'unanswered'))
    const direct = answers.every((answer) => answer === 'DIRECT')
    // A proxy in one answer is a finding; a question that got none tells nothing.
    const answered = direct || answers.some((answer) => answer !== 'DIRECT' && answer !== 'unanswered')
    if (generation === readGeneration) probe = { direct, answered, at, generation }
    return answers.join('\n')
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

  /** What a script of Orivon's own would be made from for `settings`, or undefined where nothing is composed: no name front, settings that cannot be carried, a search for a script that may find one, a script not fetched. */
  function baseOf (settings: SystemSettings): ScriptBase | undefined {
    switch (settings.kind) {
      // GNOME with no manual host and KDE with no proxy give Chromium nothing, and it reads the environment: a proxy named there is the computer's, and only the system's own config follows it.
      case 'none': return (deps.source === 'gnome' || deps.source === 'kde') && environmentSetsProxy(deps.environment ?? {}) ? undefined : DIRECT_BASE
      case 'detect': return probeNow() === 'direct' ? DIRECT_BASE : discovery.base()
      case 'manual': return { kind: 'manual', proxyRules: settings.proxyRules, exceptions: settings.exceptions }
      case 'script': return script?.url === settings.url ? { kind: 'script', text: script.text } : undefined
      default: return undefined
    }
  }

  /** The composed config for `settings`, the addresses to check it with, and what it was made from; undefined where none is made. */
  function composed (settings: SystemSettings): { readonly config: SystemProxyConfig, readonly base: ScriptBase, readonly from: NonNullable<MirrorStatus['composedFrom']>, readonly urls: readonly string[] } | undefined {
    const routing = deps.routing?.()
    const base = baseOf(settings)
    if (routing === undefined || base === undefined) return undefined
    const config = composer.compose(base, routing)
    if (config === undefined) return undefined
    const left = leftToComputer(routing)
    const exceptions = settings.kind === 'manual' ? settings.exceptions : []
    return { config, base, from: settings.kind === 'detect' && base.kind === 'script' ? 'discovered' : base.kind, urls: [...baseCanaries(left), ...exceptionCanaries(exceptions, { leftToComputer: left, misses: true })] }
  }

  /** Whether a name front stands and the setting can be read, yet no script of Orivon's own can be made from it: the plain copy has no front in it, so where the bridge listens it carries the setting. */
  function composerRefuses (settings: SystemSettings): boolean {
    return deps.bridgePort?.() !== undefined && deps.routing?.() !== undefined && baseOf(settings) !== undefined && composed(settings) === undefined
  }

  /**
   * What the sessions should be set to for `settings`. A copy that Chromium's answer does not match is tried once more after a fresh
   * read, since the settings may have changed between the read and the question. With `keepable` (a checked copy is applied and
   * Chromium's base answers have not moved), a read that failed or a check that got no answer decides nothing: the copy stays.
   */
  async function decide (settings: SystemSettings, read: (patient?: boolean) => Promise<SystemSettings>, keepable: boolean): Promise<Decision> {
    let current = settings
    let checked: MirrorCheck = 'skipped'
    checker.begin()
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt === 1) {
        current = await read(true)
        if (current.kind === 'unreadable') countFailure(true)
        checker.rechecking()
      }
      if (current.kind === 'unreadable' && attempt === 0 && keepable) return 'kept'
      // A difference that stays means Chromium's session may hold another text than the fetch did: it is made to read the script again.
      if (current.kind === 'script' && attempt === 1) {
        if (!passFetched && !passReloaded) await updateScript(current.url, true)
        if (!passReloaded) await reloadSystem()
      }
      const own = composed(current)
      if (own === undefined && (current.kind === 'manual' || current.kind === 'script') && composerRefuses(current)) return { config: SYSTEM, reason: 'unsupported', mode: current.kind, facts: { ...SYSTEM_FACTS, check: checked } }
      if (own !== undefined) {
        const verdict = await check(own.config, own.urls, { mode: current.kind, candidate: 'composed' })
        checked = verdict
        if (verdict === 'agrees') return { config: own.config, reason: 'copied', mode: current.kind, facts: { config: 'composed', composedFrom: own.from, check: verdict, bytes: composer.sizeOf(own.config) ?? 0 }, base: own.base, ...(current.kind === 'manual' ? { copy: mirroredConfig(current) as SystemProxyConfig } : {}) }
        if (verdict === 'unanswered' && attempt === 0 && keepable) return 'kept'
        // A composed script whose answers differ is checked once more after a fresh read, since the settings may have moved between the read and the question. Where it differs again it is not kept for a setting that has no plain copy to fall back on (the next pass tries it again), and where the bridge listens a manual or script setting is the bridge's, never the plain copy that has no name front in it.
        const plainCopyNext = (current.kind === 'manual' || current.kind === 'script') && deps.bridgePort?.() === undefined
        if (!plainCopyNext) {
          if (attempt === 1) return { config: SYSTEM, reason: 'disagrees', mode: current.kind, facts: { config: 'system', check: verdict } }
          continue
        }
      }
      if (current.kind !== 'manual' && current.kind !== 'script') return { config: SYSTEM, reason: STAY_REASON[current.kind], mode: current.kind, facts: { ...SYSTEM_FACTS, check: checked } }
      const config = current.kind === 'manual' ? mirroredConfig(current) : scriptConfig(current.url)
      if (config === undefined) {
        if (current.kind === 'script') return { config: SYSTEM, reason: 'unfetched', mode: 'script', facts: { ...SYSTEM_FACTS, check: checked } }
        continue
      }
      const verdict = await check(config, [...BASE_CANARIES, ...exceptionCanaries(current.kind === 'manual' ? current.exceptions : [])], { mode: current.kind, candidate: 'copied' })
      if (verdict === 'agrees') return { config, reason: 'copied', mode: current.kind, facts: { config: 'copied', check: checked === 'skipped' ? verdict : checked } }
      checked = verdict
      if (verdict === 'unanswered' && attempt === 0 && keepable) return 'kept'
    }
    return { config: SYSTEM, reason: 'disagrees', mode: settings.kind === 'script' ? 'script' : 'manual', facts: { ...SYSTEM_FACTS, check: checked } }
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

  /**
   * A move of the router changes the lists a composed script carries and nothing about the computer's own answer, which the canaries
   * never ask a name on the integration path about: the script applied is made again over the base it was checked with and given to the
   * sessions before anything is read or checked, so that no session runs the old lists while a read, a script's fetch or a check that
   * gets no answer is waited for. The pass then checks it as any other. A routing that cannot be composed over the base puts the sessions
   * on the system's config, where the fence holds the names.
   */
  async function recompose (): Promise<void> {
    const routing = deps.routing?.()
    const behind = composer.routingOf(applied)
    if (appliedBase === undefined || routing === undefined || behind === undefined || stopped) return
    const key = JSON.stringify(routing)
    if (key === JSON.stringify(behind)) return
    const config = composer.compose(appliedBase, routing)
    lastRouting = routingKey()
    if (config === undefined) {
      applied = SYSTEM
      appliedKind = 'system'
      appliedBase = undefined
    } else {
      applied = config
    }
    taken = await applyOnce()
  }

  function bridgeNow (): SystemProxyConfig | undefined {
    const port = deps.bridgePort?.()
    if (port === undefined) return undefined
    const hosts = [...new Set([...deps.developerHosts?.() ?? [], ...deps.launchMapped?.() ?? []])]
    const key = JSON.stringify([port, hosts])
    if (bridge?.key !== key) {
      bridge = { key, config: bridgeConfigFor(port, hosts) }
      bridges.add(bridge.config)
    }
    return bridge.config
  }

  /** What the bridge adds to a pass: a setting left to the system that it carries is given to it, unless the computer's proxy asked for a sign-in under this very setting. */
  function viaBridge (outcome: Decision, key: string): Decision {
    const config = bridgeNow()
    if (outcome === 'kept' || config === undefined || outcome.config !== SYSTEM) return outcome
    if (!bridgeCarries({ reason: outcome.reason, source: deps.source, environment: deps.environment ?? {}, probe: probeNow() })) return outcome
    if (blocks.has(key)) return { ...outcome, reason: 'sign-in' }
    bridgedFor = key
    return { ...outcome, config, state: 'bridged', facts: { ...outcome.facts, config: 'bridge' } }
  }

  /** The computer's proxy asked the bridge for a sign-in, which Orivon does not pass on: the sessions go back to the system's config at once, where Chromium can answer it, and the guards say why a name on the integration path is held. A challenge only a connection can answer blocks the setting for good. */
  function signIn (connectionBased = false): void {
    if (appliedKind !== 'bridge' || stopped) return
    if (bridgedFor !== undefined) blocks.add(bridgedFor, connectionBased)
    applied = SYSTEM
    appliedKind = 'system'
    appliedBase = undefined
    copy = undefined
    status = { source: deps.source, mode: status.mode, state: 'system', reason: 'sign-in', ...(status.config === undefined ? {} : { config: 'system' as const }) }
    const said = statusWords(status)
    if (said !== lastSaid) log(said)
    lastSaid = said
    // orivon:floating-ok -- applyOnce and refresh never reject
    void applyOnce().then(async (took) => { taken = took; await refresh() })
  }

  /** What a moved router, or a bridge on another port, starts a pass for. */
  const routingKey = (): string => JSON.stringify([deps.routing?.() ?? null, deps.bridgePort?.() ?? null])

  /** One pass; resolves with the base answers it saw, or undefined when it did nothing. */
  async function pass (): Promise<string | undefined> {
    const read = deps.read
    if (read === undefined || stopped) return undefined
    passFetched = false
    passReloaded = false
    try {
      await recompose()
      let settings = await read()
      if (settings.kind === 'unreadable' && !stopped) {
        // One failed or late read is not a finding. A session on the system's config is asked nothing about a name until the second has ended.
        if (applied === SYSTEM && status.reason !== 'unreadable') interim = { source: deps.source, mode: 'unknown', state: 'system', reason: 'starting' }
        settings = await read(true)
      }
      readGeneration += 1
      countFailure(settings.kind === 'unreadable')
      // The sessions that follow the system are put on its config only at the end of the pass, and the pass may wait on a script's fetch: until then the guard reads what the read found, where that may run code and the status said it did not.
      if (applied === SYSTEM && settings.kind !== 'none' && settings.kind !== status.mode) interim = { source: deps.source, mode: settings.kind, state: 'system', reason: 'starting' }
      return await settle(read, settings)
    } finally {
      interim = undefined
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
    if (await discovery.follow(settings.kind, probeNow(), answers !== lastAnswers || status.reason === 'disagrees', deps.routing?.())) scriptVersion += 1
    const routing = routingKey()
    // A search for a script composes only while Chromium's answers say it finds none, so that answer is an input too.
    const inputs = JSON.stringify([settings, scriptVersion, routing, settings.kind === 'detect' ? probeNow() : '', blocks.lapsed()])
    const found = JSON.stringify([settings, scriptVersion])
    if (settings.kind !== 'unreadable' && found !== revised) {
      revised = found
      revision += 1
    }
    const settled = status.reason !== 'starting' && status.reason !== 'unreadable' && status.reason !== 'disagrees'
    if (settled && inputs === lastInputs && answers === lastAnswers) {
      await retryApply()
      return answers
    }
    const decision = await decide(settings, read, applied !== SYSTEM && answers === lastAnswers)
    checker.report()
    const outcome = viaBridge(decision, JSON.stringify([settings, scriptVersion]))
    if (stopped) return undefined
    if (outcome === 'kept') {
      // Nothing was decided, and a router that moved has been followed: a pass that is kept must not start again at once for it.
      lastRouting = routing
      await retryApply()
      return answers
    }
    const inputsMoved = inputs !== lastInputs
    const answersMoved = answers !== lastAnswers
    answersQuietUntil = !inputsMoved && answersMoved ? Date.now() + ANSWERS_QUIET_MS : 0
    lastInputs = inputs
    lastAnswers = answers
    lastRouting = routing
    const next: MirrorStatus = { source: deps.source, mode: outcome.mode, state: outcome.state ?? (outcome.config === SYSTEM ? 'system' : 'mirrored'), reason: outcome.reason, ...(deps.routing === undefined ? {} : outcome.facts) }
    const publish = (): void => {
      const said = statusWords(next)
      if (said !== lastSaid) log(said)
      lastSaid = said
      const script = next.config === undefined ? undefined : `[route] name script: ${next.config}${next.composedFrom === undefined ? '' : ` from ${next.composedFrom}`}${next.bytes === undefined ? '' : `, ${String(next.bytes)} bytes`}${next.check === undefined ? '' : `, check ${next.check}`}`
      if (script !== undefined && script !== lastScriptSaid) log(script)
      lastScriptSaid = script
      status = next
      interim = undefined
    }
    // Sessions are put on the system's config one by one: one that already is must be judged by what the settings now are, not by the copy it left.
    if (next.state === 'system') publish()
    if (outcome.config !== applied && JSON.stringify(outcome.config) !== JSON.stringify(applied) || !taken) {
      applied = outcome.config
      appliedKind = outcome.facts.config ?? 'system'
      appliedBase = outcome.base
      copy = outcome.copy
      taken = await applyOnce()
      // A sign-in moved the sessions meanwhile and said so.
      if (applied !== outcome.config) return answers
    } else if (inputsMoved || answersMoved) {
      // What Chromium answers moved even where nothing the pass reads did (a script whose answer follows the network, a change it read late): it is told once each time the answer moves, as `lastAnswers` takes the one it has now above.
      deps.changed?.()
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
    if (running !== undefined) return await running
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

  async function tick (): Promise<void> {
    if (running !== undefined || stopped) return
    const answers = await sample()
    tell()
    const moved = routingKey() !== lastRouting
    if ((moved || (answers !== lastAnswers && Date.now() >= answersQuietUntil)) && running === undefined && !stopped) await refresh()
  }

  return {
    config: () => applied,
    composedConfig: () => appliedKind === 'composed' ? applied : undefined,
    bridgeConfig: () => appliedKind === 'bridge' ? applied : undefined,
    routingOf: composer.routingOf,
    copiedConfig: () => copy ?? applied,
    isBridge: (config) => bridges.has(config),
    signIn,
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
