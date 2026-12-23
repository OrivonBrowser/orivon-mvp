// The one question T20 asks: does a proxy apply to this computer's own connections, as the system says? While the whole browser
// is on the tunnel the default session is pointed at the tunnel's front, so asking it would always answer "a proxy", and every
// unrouted app's `orivon.net` would be refused. The answer comes from a session of its own that only ever follows the system.
// Main supplies it once; nothing asks before then, and a question asked then fails, which counts as a proxy.
//
// A host on the integration path is never put to that session under its name: it stays on `{ mode: 'system' }` and so hands the name to
// whatever script the system names, which can resolve it or send it anywhere. The table of top-level domains says which hosts those
// are (`NAME_ROUTER`), including a domain whose row was revoked; the question is refused before any session is asked. A dial to an
// address the chain gave is asked about the address, which the script cannot resolve, and a name the chain released to the engine is
// asked by `systemProxyForEngineName`, whose name is Chromium's own. An app's own call is asked about a placeholder address in place of
// such a name, or of a name under a domain found for a proxy, so that it cannot tell which top-level domains the person's integrations take, or a proxy resolves, from a name nobody has.

import type { Session } from 'electron'
import { isIntegrationHost } from '../../protocols/integration-path-host.js'
import { isFoundName } from './found-names.js'
import { urlAboutAddress } from './front-addresses.js'

type SystemProxyProbe = (url: string) => Promise<string>

let probe: SystemProxyProbe | undefined
let only: (() => Session) | undefined

/** The last answer to "does a proxy of the system's own apply?" for an ordinary host (`systemProxyAppliesNow`). */
interface Snapshot { readonly applies: boolean, readonly at: number }
const UNKNOWN: Snapshot = { applies: true, at: Number.NEGATIVE_INFINITY }
/** An ordinary host stands for this computer's own connections. */
const SNAPSHOT_URL = 'https://example.com/'
/** As long as the broker keeps its own answer for one URL (`broker/transport/proxy-probe.ts`). */
export const SNAPSHOT_TTL_MS = 5_000
/** How long the question may take before it counts as not answered (`unanswered`). */
export const SNAPSHOT_ASK_TIMEOUT_MS = 10_000
const TIMED_OUT = Symbol('timed out')
/**
 * What the questions that ran into their limit have come to since the last one that ended, each step said once in the log. The first after an answer ends nothing (`asked again`): a busy computer is no proxy, what is open
 * keeps the last answer, and the next question goes out at once. Nothing opens past a proxy meanwhile, because the broker asks for each new use itself and opens nothing while nothing answers, a site's
 * (`broker/transport/proxy-probe.ts`) and an integration's (`system-ways.ts`). A proxy that did come is gone around by what was open for one more limit at most: a second limit in a row is `closed`, a proxy applies, as before any answer (T20).
 */
let unanswered: 'no' | 'asked again' | 'closed' = 'no'
let snapshot: Snapshot = UNKNOWN
let asking = false
/** The settings changed while a question was on its way: it may have been asked of the old ones, so another follows it. */
let askAgain = false
/** That follow-up is the question for a change the mirror saw (`systemProxyChanged`), not one an old answer asked for. */
let askAgainForChange = false
/**
 * The one more question owed for every change the mirror saw, whatever its first answer says: Chromium's own session may not have read the change yet, or only an earlier one of two changes close together,
 * and a copy of the settings it did not check is applied at once, so the answer is asked for again after the time it is kept. Never more than one for a change, and a newer change or a new probe takes it back.
 */
let recheck: ReturnType<typeof setTimeout> | undefined
/** Who is told of a change, and for the first answer after the unknown one, whether the route it decides is decided by the answer at all (`onSystemProxyAppliesChanged`). */
const moved = new Map<() => void, (() => boolean) | undefined>()

/** Keeps `next` as the answer, and tells the listeners when what it says is not what the last one said: every route that read the old answer has moved. */
function keep (next: Snapshot): void {
  const changed = next.applies !== snapshot.applies
  const first = snapshot === UNKNOWN
  snapshot = next
  if (!changed) return
  for (const [listener, decides] of [...moved]) {
    try {
      // The unknown answer only said a proxy applies, to fail closed: a route that no answer decides was never on it, so the first real one moves nothing.
      if (first && decides?.() === false) continue
      listener()
    } catch (error) {
      console.error('[route] a listener of the system proxy answer failed:', error instanceof Error ? error.message : 'unexpected error')
    }
  }
}

/**
 * Called whenever the answer `systemProxyAppliesNow` gives changes: a route that was decided by it (a network node's host, a local node's start) is on the old answer until it is moved. The first answer after
 * the unknown one is told only when `decides` is not given or says the answer decides that route now: a start with no proxy and the whole browser off moves nothing. Returns the unsubscribe.
 */
export function onSystemProxyAppliesChanged (listener: () => void, decides?: () => boolean): () => void {
  moved.set(listener, decides)
  return () => { moved.delete(listener) }
}

/** The session that only ever follows the system, for a request of Orivon's own that must share its sign-in with no other. Undefined for a host on the integration path and one under a found domain, whose names are never put to it. */
export function systemOnlySession (url: string): Session | undefined {
  return namesIntegrationHost(url) || namesFoundHost(url) ? undefined : only?.()
}

/** Called once at start by whoever owns the routes: `next` answers for ordinary hosts, from the session `from` gives. */
export function setSystemProxyProbe (next: SystemProxyProbe | undefined, from?: () => Session): void {
  probe = next
  only = from
  unanswered = 'no'
  clearTimeout(recheck)
  recheck = undefined
  keep(UNKNOWN)
}

/** Whether `url` names a host the table puts on the integration path, in any spelling of the name. A URL that does not parse names none, and the question for it is asked as before, which fails on it. */
function namesIntegrationHost (url: string): boolean {
  try {
    return isIntegrationHost(new URL(url).hostname)
  } catch {
    return false
  }
}

/** Whether `url` names a host under a found domain, switched on or off, in any spelling of the name. A URL that does not parse names none. */
function namesFoundHost (url: string): boolean {
  try {
    return isFoundName(new URL(url).hostname)
  } catch {
    return false
  }
}

/** Chromium's answer for `url` on the system's proxy settings: `DIRECT`, or the proxy it names. A host on the integration path rejects without a question. */
export async function systemProxyFor (url: string): Promise<string> {
  if (namesIntegrationHost(url)) throw new Error('the system proxy is not asked about a name on the integration path')
  if (probe === undefined) throw new Error('the system proxy cannot be asked yet')
  return await probe(url)
}

/**
 * The same question for a name the chain released to the engine: the person's order sent it to Chromium's own networking, which hands the name to
 * the computer's setting and its DNS, so the session that only follows the system is asked about the name itself.
 */
export async function systemProxyForEngineName (url: string): Promise<string> {
  if (probe === undefined) throw new Error('the system proxy cannot be asked yet')
  return await probe(url)
}

/** An address of TEST-NET-1, which no table puts on the integration path and which no script of the system can resolve to a name. */
const PLACEHOLDER_ADDRESS = '192.0.2.1'

/**
 * The question T20 asks for a net call of an app, and for the loader's third-party reach. A name on the integration path, and a name under a found domain (which only its
 * carrier looks up, and an app asked about here is on no route), is asked about `PLACEHOLDER_ADDRESS`, so the answer is the one a name nobody has gets: an app holding every host would otherwise read
 * the refusal of the first and the miss of the second, and learn which top-level domains the person's integrations take or which a proxy was found to resolve. The name never
 * reaches a script of the system, which could resolve it, and the call itself ends as a name that does not resolve (`chromium-resolver.ts`, `reach.ts`). A host-specific script may
 * answer the placeholder otherwise than it would the name.
 */
export async function systemProxyForApp (url: string): Promise<string> {
  return await systemProxyFor(namesIntegrationHost(url) || namesFoundHost(url) ? urlAboutAddress(url, PLACEHOLDER_ADDRESS) : url)
}

/**
 * Whether a proxy of the system's own applies to this computer's connections, as of the last answer, for a reader that cannot wait: the route a network node's host
 * leaves by is read on every connect (`RouteHub.hostKindOf`). It is the question T20 asks, so it fails closed as that one does: before the first answer, when the
 * question fails, and when it does not answer within `SNAPSHOT_ASK_TIMEOUT_MS` twice in a row (`unanswered`), a proxy applies. An answer older than `SNAPSHOT_TTL_MS` is asked again in the background while the old one is read, and a new answer that differs from the old
 * one is told to `onSystemProxyAppliesChanged`.
 */
export function systemProxyAppliesNow (now: () => number = Date.now): boolean {
  if (!asking && now() - snapshot.at >= SNAPSHOT_TTL_MS) ask(now)
  return snapshot.applies
}

/**
 * The computer's own proxy settings changed, as the proxy mirror saw: the question is asked again now, whatever the age of the last answer, and a new answer that differs is told to `onSystemProxyAppliesChanged`. A reader
 * that opens nothing new (a network node's host on steady sockets) reads nothing, so the answer would otherwise wait for the next one that does. A question already on its way is followed by another. The session
 * the question goes to is Chromium's own and may not have read the change yet, so whatever the answer says it is asked for once more after `SNAPSHOT_TTL_MS`, and no more than once for the change.
 */
export function systemProxyChanged (now: () => number = Date.now): void {
  clearTimeout(recheck)
  recheck = undefined
  if (asking) {
    askAgain = true
    askAgainForChange = true
  } else {
    ask(now, true)
  }
}

/** Asks the question once more after the answer's age, for a change whose first answer may have been the old one. */
function recheckLater (now: () => number): void {
  clearTimeout(recheck)
  recheck = setTimeout(() => {
    recheck = undefined
    if (asking) askAgain = true
    else ask(now, false)
  }, SNAPSHOT_TTL_MS)
  recheck.unref()
}

/** Asks the question in the background and keeps the answer. `forChange`: the mirror saw the settings change, so the question is asked again once, whatever the answer says (`recheck`). */
function ask (now: () => number, forChange = false): void {
  asking = true
  const question = async (): Promise<boolean | typeof TIMED_OUT> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const answer = await Promise.race([
        systemProxyFor(SNAPSHOT_URL),
        new Promise<typeof TIMED_OUT>((resolve) => { timer = setTimeout(() => { resolve(TIMED_OUT) }, SNAPSHOT_ASK_TIMEOUT_MS) })
      ])
      if (answer === TIMED_OUT) return TIMED_OUT
      unanswered = 'no'
      return answer.trim() !== 'DIRECT'
    } catch {
      unanswered = 'no'
      return true
    } finally {
      clearTimeout(timer)
    }
  }
  void question().then((answer) => {
    if (answer === TIMED_OUT) {
      const next = unanswered === 'no' && snapshot !== UNKNOWN ? 'asked again' : 'closed'
      if (next !== unanswered) console.error(`[route] the question whether a proxy of the system applies did not answer within ${String(SNAPSHOT_ASK_TIMEOUT_MS / 1000)} s: ${next === 'closed' ? 'a proxy is taken to apply until it does' : 'what is open stays, and it is asked again now'} (T20)`)
      unanswered = next
      if (next === 'asked again') {
        askAgain = true
        askAgainForChange ||= forChange
        return
      }
    }
    keep({ applies: answer === TIMED_OUT || answer, at: now() })
    if (forChange) recheckLater(now)
  }).finally(() => {
    asking = false
    if (!askAgain) return
    const again = askAgainForChange
    askAgain = false
    askAgainForChange = false
    ask(now, again)
  }).catch((error: unknown) => {
    // Nothing awaits this question: a throw while its answer is kept or the next one is asked would be a rejection nobody handles.
    console.error('[route] the answer about a proxy of the system could not be kept:', error instanceof Error ? error.message : 'unexpected error')
  })
}
