// Which origins have a handler of their own on their own partition (ADR-0007, ADR-0018), and which of those
// answer from the pin: the registry a tab's partition and every "is this an app" question read, and the one call
// that installs or removes a handler. Split from serve.ts, which builds the handlers.

import type { Session } from 'electron'
import { partitionFor } from '../../broker/grants/origin-hash.js'
import type { AppRequestHandler } from '../serve/serve.js'
import { answeringCarryPage } from './carry-page.js'
import { refusal, refusalHeaders } from '../serve/refusal.js'

/**
 * Registers `handler` as `origin`'s own scheme's handler on `appSession`.
 *
 * IDEMPOTENT ACROSS CALLS, DELIBERATELY. Electron's `protocol.handle` throws
 * "The scheme has been registered" on a second call for a scheme already
 * handled on that session (`protocol_registry.cc`'s `RegisterProtocol` uses
 * `try_emplace`, which only inserts once) -- confirmed against Electron's
 * own source rather than assumed. `partitionFor` keys a session to exactly
 * one canonical origin (origin-hash.ts), so a second registration on the
 * SAME session can only mean this same origin was reinstalled within one
 * process run; `unhandle` first, then `handle` again, so the session always
 * answers with whatever `handler` the caller just built from the freshly
 * re-verified pin, never a stale one left over from before the update.
 */
export function registerAppOrigin (appSession: Session, origin: string, answer: AppRequestHandler, from: 'pin' | 'verifier' = 'pin'): void {
  // The empty document the shell's storage carry loads (carry-page.ts) is answered here, in the one place the partition's handler and
  // the relayed answer both come from, and reaches the app's own handler never.
  const handler = answeringCarryPage(answer)
  if (!appSessions.has(appSession)) {
    appSessions.add(appSession)
    for (const listener of [...appSessionListeners]) listener(appSession)
  }
  const scheme = new URL(origin).protocol.replace(':', '')
  if (appSession.protocol.isProtocolHandled(scheme)) {
    appSession.protocol.unhandle(scheme)
  }
  appSession.protocol.handle(scheme, handler)
  servedPartitions.add(partitionFor(origin))
  const wasPinned = pinnedPartitions.has(partitionFor(origin))
  if (from === 'pin') pinnedPartitions.add(partitionFor(origin))
  else pinnedPartitions.delete(partitionFor(origin))
  const key = originKey(origin)
  const added = key !== undefined && !servingHandlers.has(key)
  if (key !== undefined) servingHandlers.set(key, handler)
  if (added || wasPinned !== pinnedPartitions.has(partitionFor(origin))) notifyServingChange()
}

/** A document of a stopped app loads nothing, is framed by nobody and runs no script: a handler sees no WebSocket, so the policy is what refuses one. */
const STOPPED_CSP = "default-src 'none'; frame-ancestors 'none'; sandbox"

/**
 * An origin that turned out bad is no app of this process any more: its next tab is built on the shared session
 * and its next visit is a first visit. What stays on its partition is a handler that refuses everything, so a page,
 * a worker or a popup still alive there reaches nothing, the network included. Never for an origin served from its pin, except through `forgetServingFor`, which is deleting that pin.
 */
export function retireAppOrigin (appSession: Session, origin: string): void {
  for (const listener of [...retireListeners]) listener(origin)
  const scheme = new URL(origin).protocol.replace(':', '')
  if (appSession.protocol.isProtocolHandled(scheme)) appSession.protocol.unhandle(scheme)
  appSession.protocol.handle(scheme, async () => new Response('Orivon: this app was stopped', { status: 404, headers: refusalHeaders('text/plain; charset=utf-8', STOPPED_CSP) }))
  servedPartitions.delete(partitionFor(origin))
  pinnedPartitions.delete(partitionFor(origin))
  const key = originKey(origin)
  if (key !== undefined && servingHandlers.delete(key)) notifyServingChange()
}

/**
 * The handler each served origin is answered with, the very one its partition's protocol handler is. A request for the origin
 * made anywhere else (the verifier's loopback server, for a shared session) is answered by this same handler, so the answer is
 * the same wherever the page runs. Keyed by the origin as the URL parser spells it. An entry leaves with `retireAppOrigin`.
 */
const servingHandlers = new Map<string, AppRequestHandler>()
const servingListeners = new Set<() => void>()

function originKey (origin: string): string | undefined {
  try {
    return new URL(origin).origin
  } catch {
    return undefined
  }
}

function notifyServingChange (): void {
  for (const listener of [...servingListeners]) {
    // One listener's failure is its own: the others still hear of the change.
    try {
      listener()
    } catch (error) {
      console.error('[loader] a listener of the origins served failed:', error)
    }
  }
}

/** The handler that answers for `origin` now, or undefined when the shell serves nothing there. */
export function servingHandlerFor (origin: string): AppRequestHandler | undefined {
  const key = originKey(origin)
  return key === undefined ? undefined : servingHandlers.get(key)
}

/** Every origin the shell serves now, as the URL parser spells it. */
export function servedOrigins (): readonly string[] {
  return [...servingHandlers.keys()]
}

/**
 * Calls `listener` whenever an origin starts or stops being served, or is served from its pin where it was read live (or the
 * other way round), after the change; not when a served origin's handler is replaced and nothing the listener could ask
 * about it differs. Returns the function that stops the calls.
 */
export function onServingChange (listener: () => void): () => void {
  servingListeners.add(listener)
  return () => { servingListeners.delete(listener) }
}

const retireListeners = new Set<(origin: string) => void>()

/** Calls `listener` with the origin of every app `retireAppOrigin` stops serving: what was tied to its being served ends there. */
export function onAppOriginRetired (listener: (origin: string) => void): () => void {
  retireListeners.add(listener)
  return () => { retireListeners.delete(listener) }
}

/** The sessions `registerAppOrigin` has served an origin from, and who wants to hear of each. */
const appSessions = new Set<Session>()
const appSessionListeners = new Set<(appSession: Session) => void>()

/** Whether an app has been served from `target` in this run: a partition of an app's own. */
export function isAppSession (target: Session): boolean {
  return appSessions.has(target)
}

/**
 * Calls `listener` with every session an app is served from: the ones already so, and each new one
 * as its first origin registers. A cache-served app's page runs in such a session, so whatever must
 * guard an app's requests there installs through this rather than waiting for a tab to open.
 */
export function forEachAppSession (listener: (appSession: Session) => void): void {
  appSessionListeners.add(listener)
  for (const appSession of [...appSessions]) listener(appSession)
}

/**
 * Work to finish for an app's session before the app is served from it, so that nothing loads in a session that is
 * not yet as it must be. Awaited in order by `prepareAppSession`.
 */
const appSessionPreparers: Array<(appSession: Session, origin: string, from: 'pin' | 'verifier', build?: string) => Promise<void>> = []

/**
 * `from` tells a preparer whether the app is served from its pin (a start, the pin landing, or the pin moving to a newer build) or live
 * from the verifier (the first time it is let in). `build` is the bundle the pin holds, so a preparer can tell a pin that moved from one
 * that stayed; a live serving has none.
 */
export function beforeAppSessionServes (preparer: (appSession: Session, origin: string, from: 'pin' | 'verifier', build?: string) => Promise<void>): void {
  appSessionPreparers.push(preparer)
}

/** Runs every preparer for `origin`'s session. A rejection stops the app being served from it. */
export async function prepareAppSession (appSession: Session, origin: string, from: 'pin' | 'verifier' = 'pin', build?: string): Promise<void> {
  for (const preparer of appSessionPreparers) await preparer(appSession, origin, from, build)
}

const appSessionServedListeners = new Set<(origin: string, from: 'pin' | 'verifier') => void>()

/**
 * Calls `listener` each time an app's handler has replaced what answered for its origin, once the app answers from it: for a first
 * serving, for the pin landing, and for a pin that moved to a newer build (which `onServingChange` does not report, since the set
 * of origins served is the same). A preparer's work that the new handler is waiting on, such as a settling that must follow the
 * serving, starts here. Returns the way to stop the calls.
 */
export function afterAppSessionServes (listener: (origin: string, from: 'pin' | 'verifier') => void): () => void {
  appSessionServedListeners.add(listener)
  return () => { appSessionServedListeners.delete(listener) }
}

/** Tells the listeners of `afterAppSessionServes` that `origin` now answers from the handler it was just given. One listener's failure is its own. */
export function notifyAppSessionServed (origin: string, from: 'pin' | 'verifier'): void {
  for (const listener of [...appSessionServedListeners]) {
    try {
      listener(origin, from)
    } catch (error) {
      console.error('[loader] a listener of the apps served failed:', error)
    }
  }
}

/** A preparer fails with this to say, in words the person reads, why the app did not open. Any other failure gets `UNKNOWN_REASON`. */
export class AppNotReady extends Error {
  /** `reason` completes "Orivon did not open this Web3site because ..."; `advice` is what the person can do about it. */
  constructor (readonly reason: string, readonly advice = 'Open it again in a moment.', options?: ErrorOptions) {
    super(reason, options)
    this.name = 'AppNotReady'
  }
}

export interface ServeOptions {
  /** The bundle the pin holds, for the preparers (`beforeAppSessionServes`). */
  readonly build?: string | undefined
  /** Whether a newer serving of the origin stands, asked once the session is prepared or has failed to be. */
  readonly left?: () => boolean
}

const UNKNOWN_NOT_READY = new AppNotReady('the session it opens in could not be made ready')

/**
 * `prepareAppSession` and then `serve`, which registers the app's handler. When preparing fails, the app is still given
 * its partition, answered by a handler that refuses every request and says why, before the failure is passed on.
 * Without that the origin has no partition of its own, so a tab for it opens as an ordinary website on the shared
 * session: for an app whose tunnel could not start, that is a direct connection, and for an app whose website's workers
 * could not be cleared, a worker the check never saw. Each later load prepares again, one attempt at a time, and is
 * answered by the app once that works. The page says what a preparer's `AppNotReady` says.
 *
 * An origin that `options.left` says another serving has taken meanwhile is left as that one made it: neither served nor
 * stopped here.
 */
export async function prepareAppSessionOrStop (appSession: Session, origin: string, from: 'pin' | 'verifier', serve: () => void, options: ServeOptions = {}): Promise<void> {
  try {
    await prepareAppSession(appSession, origin, from, options.build)
  } catch (error) {
    if (options.left?.() === true) return
    console.error('[loader] an app\'s session could not be prepared; the app is stopped, not opened as a website:', origin, error)
    stopUntilPrepared(appSession, origin, from, serve, options.build, error)
    throw error
  }
  if (options.left?.() !== true) serve()
}

function stopUntilPrepared (appSession: Session, origin: string, from: 'pin' | 'verifier', serve: () => void, build: string | undefined, failure: unknown): void {
  const key = originKey(origin) ?? origin
  let retrying: Promise<void> | undefined
  const stopped: AppRequestHandler = async (request) => {
    // Only while this stop still stands: a newer pin's handler, or a retirement, is never overwritten.
    retrying ??= prepareAppSession(appSession, origin, from, build)
      .then(() => { if (servingHandlers.get(key) === mine) serve() })
      .catch((error: unknown) => {
        failure = error
        console.error('[loader] an app\'s session still could not be prepared:', origin, error)
      })
      .finally(() => { retrying = undefined })
    await retrying
    const now = servingHandlers.get(key)
    if (now !== undefined && now !== mine) return await now(request)
    const page = stoppedPage(failure instanceof AppNotReady ? failure : UNKNOWN_NOT_READY)
    return new Response(page, { status: 503, headers: { ...refusalHeaders('text/html; charset=utf-8', STOPPED_PAGE_CSP), 'cache-control': 'no-store' } })
  }
  registerAppOrigin(appSession, origin, stopped, from)
  const mine = servingHandlers.get(key)
}

/** The stopped page is styled and nothing else. */
const STOPPED_PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox"

/** The page a stopped app answers every request with. The reason and advice are Orivon's own sentences, never a page's text. */
function stoppedPage (why: AppNotReady): string {
  return `<!doctype html><meta charset="utf-8"><title>This Web3site did not open</title><body style="font-family:system-ui;margin:3rem"><h1>This Web3site did not open</h1><p>Orivon did not open this Web3site, and sent nothing, because ${why.reason}. ${why.advice}</p></body>`
}

/** The partitions whose handler answers from the origin's pin, a subset of `servedPartitions`: the rest answer from the verifier until the pin lands. */
const pinnedPartitions = new Set<string>()

/** Partitions this process has actually installed an app handler into, from the pin or from the verifier.
 *
 * Keyed by partition, not origin, so the two sides cannot disagree about
 * canonical spelling: `partitionFor` is already the one function that decides
 * what "the same app" means, and tab-view.ts computes the identical string.
 *
 * An entry leaves only through `retireAppOrigin`, for an app that was served from
 * the verifier and then blocked, or whose data is being deleted (`forgetServingFor`); `registerAppOrigin` otherwise re-registers in place
 * (see its own doc), and a handler lives for the process.
 */
const servedPartitions = new Set<string>()

/**
 * Does `origin`'s own partition answer for it right now -- from its pin, or from the verifier while the pin is
 * still coming (`isOriginPinnedSync` says which) -- synchronously, with no side effect? The name is the older
 * of the two meanings: this is the test for "this origin runs in a partition of its own".
 *
 * Needed because a tab's partition is fixed when its `WebContentsView` is
 * constructed, and because the toolbar's own delivery/level query
 * (`../../main/permissions/site-info-controller.js`) must not itself probe
 * `session.fromPartition(...)` per navigation: that call CREATES the session
 * it asks about, and `partitionFor` yields a `persist:` partition -- so
 * probing it for every ordinary website visited would mint an on-disk app
 * partition for each one, which is the cost A109 removed.
 */
export function isOriginServedFromCacheSync (origin: string): boolean {
  return servedPartitions.has(partitionFor(origin))
}

/** Whether `origin`'s partition answers from its pin, as opposed to the verifier (`isOriginServedFromCacheSync` is true for both). */
export function isOriginPinnedSync (origin: string): boolean {
  return pinnedPartitions.has(partitionFor(origin))
}
