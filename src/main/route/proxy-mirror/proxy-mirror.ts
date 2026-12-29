// Copies the system's proxy settings into the config the route controller gives the sessions that follow the system, and keeps the copy true. It reads
// the settings every 30 seconds and asks Chromium's own answer (a session that stays on the system's config) every 2 seconds, which shows a proxy moved
// at once. A copy is applied only after a session of its own, set to it, answers the same as Chromium's session for the same addresses; when it does
// not, twice running, or when the settings cannot be read or carried, every session stays on `{ mode: 'system' }`, where the guard for the names the
// verifier serves decides. A read that fails is made again at once with longer, then again soon; a name asked for meanwhile waits (`nextFinding`). A
// copy already applied is kept through a read that fails or a check that gets no answer, while Chromium's base answers are what they were when the copy
// passed its check. A script the system names is fetched, wrapped and copied the same way. Where the name front listens, the copy is first tried as one
// script of Orivon's own (`name-script.ts`) that answers the front for a name on the integration path and the system's own answer for every other host;
// it is checked against Chromium's own answers on hosts the script leaves to the computer, and when it does not agree, or cannot be made, the setting
// keeps the copy above. A move of the router changes only the lists the script carries, so the sessions are given them at once over the base the script
// was checked with, ahead of any read or check. Electron-free over the calls it is handed.

import type { SystemProxyConfig } from '../system-follow.js'
import { withinAwake } from '../within.js'
import { bridgeCarries, createBridgeConfigs } from './bridge-mode.js'
import { BASE_CANARIES, baseCanaries, createOrdinaryAnswers, exceptionCanaries, otherWay } from './canaries.js'
import { createDiscoveredScript } from './discovered-script.js'
import { createListeners } from './listeners.js'
import { createMirrorChecker } from './mirror-check.js'
import { mirroredConfig } from './mirrored-config.js'
import { STAY_REASON, statusWords } from './mirror-status.js'
import type { MirrorCheck, MirrorConfigKind, MirrorProbe, MirrorStatus } from './mirror-status.js'
import type { ConfigFacts, Decision, MirrorPass, ProxyMirror, ProxyMirrorDeps } from './mirror-types.js'
import { leftToComputer } from './name-routing.js'
import type { NameRouting } from './name-routing.js'
import { createMirrorWaits, createProbe } from './mirror-waits.js'
import { createNamedScript } from './named-script.js'
import { createNameComposer } from './name-script.js'
import type { ScriptBase } from './name-script.js'
import { environmentSetsProxy } from './read-environment.js'
import { codeFree } from './settings-source.js'
import type { SystemSettings } from './settings-source.js'
import { createSignInBlocks } from './sign-in-blocks.js'

export type { MirrorPass, ProxyMirror, ProxyMirrorDeps } from './mirror-types.js'
export { FAILS_FOR_GOOD, RETRY_AFTER_MS } from './mirror-waits.js'
export { SCRIPT_EVERY_MS, SCRIPT_RECHECK_MS } from './named-script.js'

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
  const bridges = createBridgeConfigs()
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
  /** What the guard reads from the moment a read finds settings that may run code until the pass that checks them ends: the pass takes as long as a script's fetch, and the sessions are put on the system's config only at its end. */
  let interim: MirrorStatus | undefined
  /** The script the settings name, as last fetched. */
  const script = createNamedScript(deps, () => stopped)
  /** Chromium's answers for the ordinary addresses as last seen, by a pass or between two. */
  const ordinary = createOrdinaryAnswers()
  /** Chromium's answers moved since the read of the pass now running began, so what it finds may be the settings of before. */
  let overtaken = false
  /** The answers a move was last told for between two passes or during one, so that the pass after it does not tell the same move again. */
  let heardAnswers = ''
  /** The pass now running was made because the one before it was overtaken. */
  let reread = false
  /** Until then a change in Chromium's answers alone starts no read: a script that answers by the clock or at random changes them at every question, and each read of the settings spawns a process. */
  let answersQuietUntil = 0
  const passes = createListeners<[pass: MirrorPass]>()
  let running: Promise<void> | undefined
  let queued = false
  let stopped = false
  let timers: Array<ReturnType<typeof setInterval>> = []
  /** What the guard reads while nothing can be told of the settings. */
  const untold: MirrorStatus = { source: deps.source, mode: 'unknown', state: 'system', reason: 'starting' }

  /** Judges a candidate config against Chromium's own answer, and says in the log each check that found a difference. */
  const checker = createMirrorChecker({ source: deps.source, systemAnswer: deps.systemAnswer, check: deps.check, stopped: () => stopped, log })
  const { ask, check } = checker

  const probe = createProbe(async (url) => await ask(deps.systemAnswer, url), () => readGeneration, PROBE_FRESH_MS)
  const waits = createMirrorWaits({ source: deps.source, log, refresh: async () => { await refresh() }, stopped: () => stopped, published: () => published() })

  function published (): MirrorStatus {
    const current = interim ?? status
    return current.mode === 'detect' ? { ...current, probe: probe.now() } : current
  }

  /** What a script of Orivon's own would be made from for `settings`, or undefined where nothing is composed: no name front, settings that cannot be carried, a search for a script that may find one, a script not fetched. */
  function baseOf (settings: SystemSettings): ScriptBase | undefined {
    switch (settings.kind) {
      // GNOME with no manual host and KDE with no proxy give Chromium nothing, and it reads the environment: a proxy named there is the computer's, and only the system's own config follows it.
      case 'none': return (deps.source === 'gnome' || deps.source === 'kde') && environmentSetsProxy(deps.environment ?? {}) ? undefined : DIRECT_BASE
      // A script that proxies only some hosts answers ordinary addresses DIRECT too: DIRECT stands for no script only once a search has found none.
      case 'detect': return discovery.base() ?? (probe.now() === 'direct' ? DIRECT_BASE : undefined)
      case 'manual': return { kind: 'manual', proxyRules: settings.proxyRules, exceptions: settings.exceptions }
      case 'script': {
        const text = script.text(settings.url)
        return text === undefined ? undefined : { kind: 'script', text }
      }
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
        if (current.kind === 'unreadable') waits.count(true)
        // The second read may find what the first did not: the guard stops asking at once, not when the pass ends.
        doubt(current)
        checker.rechecking()
      }
      if (current.kind === 'unreadable' && attempt === 0 && keepable) return 'kept'
      // A difference that stays means Chromium's session may hold another text than the fetch did: it is made to read the script again.
      if (current.kind === 'script' && attempt === 1) await script.recheck(current.url)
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
          if (attempt === 1) return { config: SYSTEM, reason: 'disagrees', mode: current.kind, facts: { config: 'system', check: verdict }, codeFree: codeFree(settings) && codeFree(current) }
          continue
        }
      }
      if (current.kind !== 'manual' && current.kind !== 'script') return { config: SYSTEM, reason: STAY_REASON[current.kind], mode: current.kind, facts: { ...SYSTEM_FACTS, check: checked } }
      const config = current.kind === 'manual' ? mirroredConfig(current) : script.config(current.url)
      if (config === undefined) {
        if (current.kind === 'script') return { config: SYSTEM, reason: 'unfetched', mode: 'script', facts: { ...SYSTEM_FACTS, check: checked } }
        continue
      }
      const verdict = await check(config, [...BASE_CANARIES, ...exceptionCanaries(current.kind === 'manual' ? current.exceptions : [])], { mode: current.kind, candidate: 'copied' })
      if (verdict === 'agrees') return { config, reason: 'copied', mode: current.kind, facts: { config: 'copied', check: checked === 'skipped' ? verdict : checked } }
      checked = verdict
      if (verdict === 'unanswered' && attempt === 0 && keepable) return 'kept'
    }
    return { config: SYSTEM, reason: 'disagrees', mode: settings.kind === 'script' ? 'script' : 'manual', facts: { ...SYSTEM_FACTS, check: checked }, codeFree: codeFree(settings) && codeFree(current) }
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

  /** What the bridge adds to a pass: a setting left to the system that it carries is given to it, unless the computer's proxy asked for a sign-in under this very setting. */
  function viaBridge (outcome: Decision, key: string): Decision {
    const port = deps.bridgePort?.()
    const config = port === undefined ? undefined : bridges.at(port, [...new Set([...deps.developerHosts?.() ?? [], ...deps.launchMapped?.() ?? []])])
    if (outcome === 'kept' || config === undefined || outcome.config !== SYSTEM) return outcome
    if (!bridgeCarries({ reason: outcome.reason, source: deps.source, environment: deps.environment ?? {}, probe: probe.now() })) return outcome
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
    script.begin()
    reread = overtaken
    overtaken = false
    try {
      await recompose()
      let settings = await read()
      if (settings.kind === 'unreadable' && !stopped) {
        // One failed or late read is not a finding. A session on the system's config is asked nothing about a name until the second has ended.
        if (applied === SYSTEM && status.reason !== 'unreadable') interim = untold
        settings = await read(true)
      }
      readGeneration += 1
      waits.count(settings.kind === 'unreadable')
      if (settings.kind !== 'none' && settings.kind !== status.mode) interimFor(settings)
      doubt(settings)
      return await settle(read, settings)
    } finally {
      interim = overtaken && applied === SYSTEM ? untold : undefined
    }
  }

  /** The sessions that follow the system are put on its config only at the end of a pass, which may wait on a script's fetch: until then the guard reads what a read found, where that may run code and the status said it did not. */
  function interimFor (settings: SystemSettings): void {
    if (applied === SYSTEM && !overtaken) interim = { ...untold, mode: settings.kind }
  }

  /** Takes back at once that nothing of the system's can run, when a read finds otherwise. */
  function doubt (settings: SystemSettings): void {
    if (status.codeFree === true && !codeFree(settings)) interimFor(settings)
  }

  async function settle (read: (patient?: boolean) => Promise<SystemSettings>, settings: SystemSettings): Promise<string | undefined> {
    let answers = await probe.sample()
    if (settings.kind === 'script') {
      if (await script.update(settings.url, false, answers !== lastAnswers)) answers = await probe.sample()
    } else if (settings.kind !== 'unreadable') {
      script.drop()
    }
    if (await discovery.follow(settings.kind, probe.now(), answers !== lastAnswers || status.reason === 'disagrees', deps.routing?.())) script.bump()
    const routing = routingKey()
    // With no script found, detection composes only while Chromium's answers say there is none, so that answer is an input too.
    const inputs = JSON.stringify([settings, script.version(), routing, settings.kind === 'detect' ? probe.now() : '', blocks.lapsed()])
    const found = JSON.stringify([settings, script.version()])
    const turned = ordinary.moved(answers) && found === revised && (settings.kind === 'none' || settings.kind === 'detect')
    // A first read has nothing before it to have moved from: it found no proxy, and Chromium names one.
    const missed = lastInputs === '' && settings.kind === 'none' && ordinary.namesProxy()
    // What was read may be the settings of before Chromium's answers moved.
    if ((turned || missed) && Date.now() >= answersQuietUntil) overtake()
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
    const outcome = viaBridge(decision, JSON.stringify([settings, script.version()]))
    if (stopped) return undefined
    if (outcome === 'kept') {
      // Nothing was decided, and a router that moved has been followed: a pass that is kept must not start again at once for it.
      lastRouting = routing
      await retryApply()
      return answers
    }
    const inputsMoved = inputs !== lastInputs
    const answersMoved = answers !== lastAnswers
    // Answers that moved during the read are the next read's to explain, so they are no sign yet of a script that answers otherwise each time.
    answersQuietUntil = !inputsMoved && otherWay(lastAnswers.split('\n'), answers.split('\n')) && (!overtaken || reread) ? Date.now() + ANSWERS_QUIET_MS : 0
    lastInputs = inputs
    lastAnswers = answers
    lastRouting = routing
    const asksSystem = outcome.codeFree === true && outcome.config === SYSTEM && outcome.reason === 'disagrees'
    const next: MirrorStatus = { source: deps.source, mode: outcome.mode, state: outcome.state ?? (outcome.config === SYSTEM ? 'system' : 'mirrored'), reason: outcome.reason, ...(asksSystem ? { codeFree: true } : {}), ...(deps.routing === undefined ? {} : outcome.facts) }
    const publish = (): void => {
      const said = statusWords(next)
      if (said !== lastSaid) log(said)
      lastSaid = said
      const script = next.config === undefined ? undefined : `[route] name script: ${next.config}${next.composedFrom === undefined ? '' : ` from ${next.composedFrom}`}${next.bytes === undefined ? '' : `, ${String(next.bytes)} bytes`}${next.check === undefined ? '' : `, check ${next.check}`}`
      if (script !== undefined && script !== lastScriptSaid) log(script)
      lastScriptSaid = script
      status = next
      interim = overtaken && next.state === 'system' ? untold : undefined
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
    } else if (inputsMoved || (answersMoved && answers !== heardAnswers)) {
      // What Chromium answers moved even where nothing the pass reads did (a script whose answer follows the network, a change it read late): it is told once each time the answer moves, as `lastAnswers` takes the one it has now above.
      deps.changed?.()
    }
    publish()
    return answers
  }

  /**
   * Tells the listeners what was seen. `unread`: Chromium's answers moved and no read begun since has ended, so whatever the settings were found to be, nothing is told of them.
   * The probe joins the answers with a newline, which no answer holds.
   */
  function announce (answers: string, unread: boolean): void {
    const told = !unread ? published() : applied === SYSTEM ? untold : { ...status, mode: untold.mode, reason: untold.reason }
    passes.tell({ status: told, answers: answers.split('\n'), revision })
  }

  async function nextFinding (): Promise<void> {
    if (stopped || deps.read === undefined || deps.held === true) return
    if (running !== undefined) {
      // The pass that can tell may have another behind it, as slow as itself.
      let remove: () => void = () => {}
      const told = new Promise<void>((resolve) => { remove = waits.onTold(resolve) })
      await Promise.race([running, told]).finally(remove)
      return
    }
    // The settings are read: only Chromium's answer is missing or old.
    if (status.mode === 'detect') {
      await probe.sample()
      waits.tell()
      return
    }
    if (waits.forGood()) return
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
            announce(answers, overtaken)
            waits.tell()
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
    if (applied === SYSTEM) interim = untold
  }

  async function tick (): Promise<void> {
    if (stopped) return
    const answers = await probe.sample()
    if (stopped) return
    // Not looked at while quiet, so that what moved meanwhile is heard afterwards.
    const heard = Date.now() >= answersQuietUntil && ordinary.moved(answers)
    if (heard) {
      // The read that says what the settings are now may take a minute: whoever acts on a move hears of this one before it.
      if (running !== undefined) overtake()
      else if (applied === SYSTEM) interim = untold
      announce(answers, true)
      heardAnswers = answers
      deps.changed?.()
    }
    waits.tell()
    if (running === undefined && (heard || routingKey() !== lastRouting || (answers !== lastAnswers && Date.now() >= answersQuietUntil))) await refresh()
  }

  return {
    config: () => applied,
    composedConfig: () => appliedKind === 'composed' ? applied : undefined,
    bridgeConfig: () => appliedKind === 'bridge' ? applied : undefined,
    routingOf: composer.routingOf,
    copiedConfig: () => copy ?? applied,
    isBridge: bridges.made,
    signIn,
    status: published,
    onPass: passes.add,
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
    look: async () => {
      if (deps.read === undefined || deps.held !== true) return undefined
      const settings = await deps.read()
      return { source: deps.source, mode: settings.kind, state: 'system', reason: 'held' }
    },
    nextFinding,
    onTold: waits.onTold,
    stop: () => {
      stopped = true
      waits.stop()
      for (const timer of timers) clearInterval(timer)
      timers = []
    }
  }
}
