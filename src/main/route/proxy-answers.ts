// Which proxy a session would use for a URL, asked of the session's own network context. An answer is shared only by asks
// that overlap and never kept: a PAC script, the network and the system's own settings can answer differently the next time.
// The answer stands only for the proxy setting it was asked under, so a change of a session's proxy is tracked here: a
// caller waits for one under way (`proxySettled`) before it asks, and an ask that spanned one is asked again. What kind of
// config each session was last set to is tracked too, since a session on the system's own config hands a name it is asked
// about to whatever script the system names. Pure over the session it is handed: no `electron` import.

import { PAC_DATA_PREFIX } from './proxy-mirror/pac-wrapper.js'
import { proxySetDelay } from './proxy-set-test-seam.js'
import { within } from './within.js'

/** The part of a session this needs. */
export interface ProxyResolver {
  readonly resolveProxy: (url: string) => Promise<string>
}

/**
 * How long a session may take to say which proxy it would use. A request that waits is not sent: the wait costs a page its
 * load time and nothing else. A session that would run the system's own detection or script is not asked about a name at all
 * (`system-code.ts`), so a slow answer from either never holds one.
 */
export const PROXY_ASK_TIMEOUT_MS = 15_000
/** How long a request waits for a change of its session's proxy to end before it asks which proxy applies. */
export const PROXY_SETTLE_MS = 10_000
/** How long a change of a session's proxy to the system's config waits for the questions the session is answering, which Chromium may be holding for it. */
export const PROXY_ASK_DRAIN_MS = 3_000

/** The part of a proxy config that tells whose code answers a question: Electron's `setProxy` takes more, and none of it matters here. */
export interface ProxyConfigKind {
  readonly mode?: string | undefined
  readonly pacScript?: string | undefined
}

/** Whether a session set to `config` puts a name it is asked about to code that is not Orivon's: the system's config, automatic detection and a script at an address of someone else's (the one the start names) do, a fixed server, direct and a script of Orivon's own (a `data:` address it made) do not. */
export function configRunsSystemCode (config: ProxyConfigKind): boolean {
  if (config.mode === 'pac_script') return config.pacScript !== undefined && !config.pacScript.startsWith(PAC_DATA_PREFIX)
  return config.mode === 'system' || config.mode === 'auto_detect'
}

const epochs = new WeakMap<object, number>()

/** Moves whenever `target`'s proxy begins to be set or has just been set: an answer asked under another epoch stands for another setting. */
export function proxyEpoch (target: object): number {
  return epochs.get(target) ?? 0
}

/** `target` is about to have its proxy set, or just did: whatever it answered before no longer stands. */
export function noteProxySet (target: object): void {
  epochs.set(target, proxyEpoch(target) + 1)
}

interface Setting {
  inFlight: number
  /** The last change took longer than the caller waits for it, or still does. */
  overran: boolean
  /** The session is on a config that hands a name to the system's code, as far as the last change that ended says; a session nothing set is on the system's. */
  onSystem: boolean
  /** Changes under way whose config hands a name to the system's code. */
  towardSystem: number
  settled: Promise<void>
  release: () => void
  /** Questions about which proxy the session would use that have been put and not answered. */
  asking: number
  asked: Promise<void>
  releaseAsked: () => void
}

const settings = new WeakMap<object, Setting>()
/** What each session was last set to, for a network service that starts without it. */
const lastConfigs = new WeakMap<object, ProxyConfigKind>()
const endListeners = new Set<(target: object, ok: boolean) => void>()

/**
 * Calls `listener` each time a change of a session's proxy made through `trackProxySet` ends, with whether the call went through,
 * once the session no longer counts as changing for it. The call's own end, not the end of whoever waited for it. Returns what
 * stops listening.
 */
export function onProxySetEnd (listener: (target: object, ok: boolean) => void): () => void {
  endListeners.add(listener)
  return () => { endListeners.delete(listener) }
}

function announceEnd (target: object, ok: boolean): void {
  for (const listener of [...endListeners]) {
    try {
      listener(target, ok)
    } catch (error) {
      console.error('[route] a listener for the end of a proxy change failed:', error)
    }
  }
}

function settingOf (target: object): Setting {
  let setting = settings.get(target)
  if (setting === undefined) {
    setting = { inFlight: 0, overran: false, onSystem: true, towardSystem: 0, settled: Promise.resolve(), release: () => {}, asking: 0, asked: Promise.resolve(), releaseAsked: () => {} }
    settings.set(target, setting)
  }
  return setting
}

/** Runs `ask`, a question to `target` about which proxy it would use, and counts it until it is answered: a change of the session to the system's config waits for it (`trackProxySet`). */
export async function trackProxyAsk<T> (target: object, ask: () => Promise<T>): Promise<T> {
  const setting = settingOf(target)
  if (setting.asking === 0) setting.asked = new Promise<void>((resolve) => { setting.releaseAsked = resolve })
  setting.asking += 1
  try {
    return await ask()
  } finally {
    setting.asking -= 1
    if (setting.asking === 0) setting.releaseAsked()
  }
}

/**
 * Runs `work`, a change of `target`'s proxy to `config`, and tracks it: answers asked before and across it are forgotten,
 * `proxySetInFlight` is true until the call itself ends (not when whoever waits for it gives up), and a call that outlasts
 * `overranMs` leaves `proxySetOverran` true until a later one is quick, because whoever gave up on it no longer knows which
 * proxy the session has. A change that does not say its config counts as one to the system's, and a change that fails may have
 * gone through, so `proxyMayRunSystemCode` stays true after one that was meant to reach the system's. A change to the system's
 * config first waits, for up to `PROXY_ASK_DRAIN_MS`, for the questions the session is answering: Chromium resolves them one at
 * a time and restarts a pending one under a new config, so one put while the session held a copy of Orivon's own could otherwise be
 * answered by the system's code. `onProxySetEnd` hears how each change ended.
 */
export async function trackProxySet<T> (target: object, work: () => Promise<T>, overranMs = PROXY_SETTLE_MS, config?: ProxyConfigKind): Promise<T> {
  const setting = settingOf(target)
  const toSystem = config === undefined || configRunsSystemCode(config)
  noteProxySet(target)
  if (setting.inFlight === 0) setting.settled = new Promise<void>((resolve) => { setting.release = resolve })
  setting.inFlight += 1
  if (toSystem) setting.towardSystem += 1
  let late = false
  let ok = false
  const timer = setTimeout(() => { late = true; setting.overran = true }, overranMs)
  try {
    if (toSystem && setting.asking > 0) await within(setting.asked, PROXY_ASK_DRAIN_MS, 'the session still had questions to answer').catch(() => {})
    const delay = proxySetDelay()
    if (delay !== undefined) await delay
    const result = await work()
    setting.onSystem = toSystem
    ok = true
    if (config !== undefined) lastConfigs.set(target, config)
    return result
  } catch (error) {
    setting.onSystem = setting.onSystem || toSystem
    throw error
  } finally {
    clearTimeout(timer)
    if (toSystem) setting.towardSystem -= 1
    if (!late && setting.inFlight === 1) setting.overran = false
    setting.inFlight -= 1
    noteProxySet(target)
    if (setting.inFlight === 0) setting.release()
    announceEnd(target, ok)
  }
}

/** The config `target` was last set to through `trackProxySet`, as the caller gave it; undefined for a session nothing set. */
export function lastProxyConfig<C extends ProxyConfigKind> (target: object): C | undefined {
  return lastConfigs.get(target) as C | undefined
}

/** Whether a change of `target`'s proxy has begun and not ended: the session may be on the old setting, the new one or neither. */
export function proxySetInFlight (target: object): boolean {
  return (settings.get(target)?.inFlight ?? 0) > 0
}

/** Whether the last change of `target`'s proxy took longer than whoever applied it waited, so what it recorded about the session may be wrong. */
export function proxySetOverran (target: object): boolean {
  return settings.get(target)?.overran === true
}

/** Whether `target` may hand a name it is asked about to the system's own code: it is on the system's config, or being set to or from it, or a change of it ran past the wait for it. A session nothing has set is on the system's config. */
export function proxyMayRunSystemCode (target: object): boolean {
  const setting = settings.get(target)
  return setting === undefined || setting.onSystem || setting.towardSystem > 0 || setting.overran
}

/** Resolves when no change of `target`'s proxy is under way, and rejects when one still is after `ms`. */
export async function proxySettled (target: object, ms = PROXY_SETTLE_MS): Promise<void> {
  const setting = settings.get(target)
  if (setting === undefined || setting.inFlight === 0) return
  await within(setting.settled, ms, 'the session\'s proxy was still being set')
}

/** Answers `resolve` gives, dropped when `epoch()` moves; callers that ask while an answer is on its way share it, and nothing is kept once it has come. */
export function createProxyAnswers (options: { resolve: (url: string) => Promise<string>, epoch: () => number, askTimeoutMs?: number }): (url: string) => Promise<string> {
  const askTimeoutMs = options.askTimeoutMs ?? PROXY_ASK_TIMEOUT_MS
  const asking = new Map<string, { readonly epoch: number, readonly answer: Promise<string> }>()
  return async (url) => {
    const target = new URL(url)
    // A proxy rule is by host. A PAC script for `https:` and `wss:` is shown no path, so the host is all that can differ; for `http:` and `ws:` it is shown the whole URL, which is why those are not asked about (`verifier-name-guard.ts`).
    const key = `${target.protocol}//${target.host}`
    const epoch = options.epoch()
    const earlier = asking.get(key)
    if (earlier !== undefined && earlier.epoch === epoch) return await earlier.answer
    const answer = within(options.resolve(`${key}/`), askTimeoutMs, 'the session did not say which proxy it would use')
    const entry = { epoch, answer }
    asking.set(key, entry)
    const done = (): void => { if (asking.get(key) === entry) asking.delete(key) }
    answer.then(done, done)
    return await answer
  }
}

const bySession = new WeakMap<object, (url: string) => Promise<string>>()

/** The proxy `session` would use for `url`, from the one set of asks under way the session has. */
export async function proxyAnswerFor (session: ProxyResolver, url: string): Promise<string> {
  let answers = bySession.get(session)
  if (answers === undefined) {
    answers = createProxyAnswers({ resolve: async (target) => await trackProxyAsk(session, async () => await session.resolveProxy(target)), epoch: () => proxyEpoch(session) })
    bySession.set(session, answers)
  }
  return await answers(url)
}
