// One owner per (Session, webRequest event). Electron keeps exactly one
// listener per event per session -- a second `session.webRequest.onXxx(...)`
// call for a session that already has one SILENTLY REPLACES it, with no
// warning -- so any two features that each called Electron's own
// `onBeforeRequest`/`onBeforeSendHeaders`/`onHeadersReceived` (or one of the
// five observer events) directly on the same session would fight over which
// one actually runs, and whoever registered last would win.
// `webRequestOwnerFor(session)` is the one place that ever calls those
// methods on a session it covers; everyone else registers a handler with it
// instead, and ./web-request-compose.ts is what actually combines the three
// that answer. See README.md's Design notes for which sessions still
// register directly (never this one), and for why each handler also
// declares a `WebRequestFilter` rather than leaving Electron's own listener
// unfiltered.

import type { Session, WebRequestFilter } from 'electron'
import type {
  CallbackResponse, OnBeforeRedirectListenerDetails, OnBeforeRequestListenerDetails, OnBeforeSendHeadersListenerDetails,
  OnCompletedListenerDetails, OnErrorOccurredListenerDetails, OnHeadersReceivedListenerDetails,
  OnResponseStartedListenerDetails, OnSendHeadersListenerDetails
} from 'electron'
import { createCancelLog } from '../diagnostics/cancel-log.js'
import { composeWebRequest } from './web-request-compose.js'
import type { FailedPart, OrderedHandler } from './web-request-compose.js'

/** Registered last among an event's handlers, when nothing else about
 * order matters: the verifier's partition stamp and the granted-origin CSP
 * both need to run after anything else that may have touched the same
 * headers first. Two handlers both registered at RUN_LAST run in the order
 * they were registered (composeWebRequest's own stable sort). */
export const RUN_LAST = Number.MAX_SAFE_INTEGER

/** The composed result of every `onBeforeSendHeaders` handler on one
 * session: narrower than Electron's own `BeforeSendResponse` (whose
 * `requestHeaders` also allows `string[]` values, which
 * `OnBeforeSendHeadersListenerDetails.requestHeaders` never actually is) so
 * a handler never has to re-check a shape Electron itself never sends. */
export interface RequestHeadersResult {
  readonly cancel?: boolean
  readonly requestHeaders: Record<string, string>
}

/** The composed result of every `onHeadersReceived` handler on one session. */
export interface ResponseHeadersResult {
  readonly cancel?: boolean
  readonly responseHeaders: Record<string, string[]>
  readonly statusLine?: string
}

export type BeforeRequestHandler = OrderedHandler<OnBeforeRequestListenerDetails, CallbackResponse>['run']
export type BeforeSendHeadersHandler = OrderedHandler<OnBeforeSendHeadersListenerDetails, RequestHeadersResult>['run']
export type HeadersReceivedHandler = OrderedHandler<OnHeadersReceivedListenerDetails, ResponseHeadersResult>['run']

/** An observer event's handler: it sees the request and answers nothing. */
export type ObserverHandler<Details> = (details: Details) => void

/** Returned by each registration call, for a caller whose own need to see
 * an event comes and goes (`../extensions/dnr-webrequest.ts`: dNR must see
 * every URL while any loaded extension holds a `declarativeNetRequest*`
 * permission, and nothing once none does). `remove()` takes this one
 * handler back out and re-registers Electron's own listener from whatever
 * remains -- with nothing left for an event, that means unregistering it
 * from Electron entirely (`registerBeforeRequest` and its two siblings,
 * below), not just an empty `{ urls: [] }` filter, which is not the same
 * thing as "match nothing" in Electron's own webRequest filter grammar. A
 * caller that never needs to stop seeing an event (the verifier's partition
 * stamp, the granted-origin CSP) is free to ignore the return value. */
export interface WebRequestHandlerHandle {
  readonly remove: () => void
}

/** The eight events of a session's `webRequest`, by the name Electron gives each. */
export type WebRequestEventName = 'onBeforeRequest' | 'onBeforeSendHeaders' | 'onHeadersReceived' | 'onSendHeaders' | 'onResponseStarted' | 'onBeforeRedirect' | 'onCompleted' | 'onErrorOccurred'

/** The events of a session that one module sets with Electron's own calls (the embed session, the internal-pages session, an isolated web context). */
const reserved = new WeakMap<Session, ReadonlySet<WebRequestEventName>>()

const isReserved = (target: Session, event: WebRequestEventName): boolean => reserved.get(target)?.has(event) === true

/**
 * Says that one module sets Electron's own listeners for `events` of `target`'s `webRequest` directly, because nothing else
 * is meant to touch them. The owner still keeps the handlers registered for those events, but never calls Electron for them
 * again: a handler added or taken away later (a guard that follows a setting) would otherwise replace the listener that module
 * set, and a handler kept this way is never run, so the module makes any test of its own. Every other event of the session is
 * left to the owner. Call it before that module's own registration, naming exactly the events it sets.
 */
export function reserveWebRequest (target: Session, events: readonly WebRequestEventName[]): void {
  reserved.set(target, new Set([...(reserved.get(target) ?? []), ...events]))
}

/** Settles when the request may be offered to the handlers; undefined when it may at once. */
export type BeforeRequestHold = (details: OnBeforeRequestListenerDetails) => Promise<void> | undefined

export interface WebRequestOwner {
  /** Makes requests wait BEFORE any handler is read, so one that registers during the wait still hears them. One per session. */
  readonly holdBeforeRequest: (hold: BeforeRequestHold) => void
  readonly onBeforeRequest: (order: number, filter: WebRequestFilter, matches: (url: string) => boolean, run: BeforeRequestHandler) => WebRequestHandlerHandle
  readonly onBeforeSendHeaders: (order: number, filter: WebRequestFilter, matches: (url: string) => boolean, run: BeforeSendHeadersHandler) => WebRequestHandlerHandle
  readonly onHeadersReceived: (order: number, filter: WebRequestFilter, matches: (url: string) => boolean, run: HeadersReceivedHandler) => WebRequestHandlerHandle
  /** The five events that only report. Every matching handler runs, in no
   * particular order, and none can change the request. */
  readonly onSendHeaders: ObserverRegistration<OnSendHeadersListenerDetails>
  readonly onResponseStarted: ObserverRegistration<OnResponseStartedListenerDetails>
  readonly onBeforeRedirect: ObserverRegistration<OnBeforeRedirectListenerDetails>
  readonly onCompleted: ObserverRegistration<OnCompletedListenerDetails>
  readonly onErrorOccurred: ObserverRegistration<OnErrorOccurredListenerDetails>
}

export type ObserverRegistration<Details> = (filter: WebRequestFilter, matches: (url: string) => boolean, run: ObserverHandler<Details>) => WebRequestHandlerHandle

function logHandlerError (event: string, error: unknown, order: number): void {
  console.error(`[web-request-owner] a ${event} handler (order ${String(order)}) failed; passing the request through as the previous handler left it`, error)
}

const requestCancelledOrRedirected = (result: CallbackResponse): boolean => result.cancel === true || result.redirectURL !== undefined
const cancelled = (result: { cancel?: boolean }): boolean => result.cancel === true

/**
 * The union of every registered handler's own `WebRequestFilter`, the
 * filter Electron's own listener is (re-)registered with -- README.md's
 * Design notes. `urls`: `<all_urls>` in ANY handler's filter dominates,
 * since it is already broader than anything else could add; otherwise the
 * plain union of every pattern, deduplicated. `types`: an ABSENT `types` in
 * any handler's filter means that handler needs every type, which also
 * dominates -- the union then omits `types` entirely (Electron's own
 * meaning for "no restriction"), never a partial list that would silently
 * narrow a handler that asked for everything.
 */
function unionFilter (filters: readonly WebRequestFilter[]): WebRequestFilter {
  const urls = filters.some((f) => f.urls.includes('<all_urls>'))
    ? ['<all_urls>']
    : [...new Set(filters.flatMap((f) => f.urls))]
  if (filters.some((f) => f.types === undefined)) return { urls }
  const types = [...new Set(filters.flatMap((f) => f.types ?? []))] as NonNullable<WebRequestFilter['types']>
  return { urls, types }
}

interface Registered<Details, Result> extends OrderedHandler<Details, Result> {
  readonly filter: WebRequestFilter
}

interface RegisteredObserver<Details> {
  readonly filter: WebRequestFilter
  readonly matches: (url: string) => boolean
  readonly run: ObserverHandler<Details>
}

/** Pushes `entry` onto `list`, re-registers Electron's own listener via
 * `reRegister` (the new union may need a broader filter now), and returns
 * the handle that later takes it back out -- the one add/remove shape every
 * event shares, so there is exactly one place this logic is written. */
function addHandler<Entry extends { readonly filter: WebRequestFilter }> (
  list: Entry[],
  entry: Entry,
  reRegister: () => void
): WebRequestHandlerHandle {
  list.push(entry)
  reRegister()
  return {
    remove () {
      const index = list.indexOf(entry)
      if (index !== -1) {
        list.splice(index, 1)
        reRegister()
      }
    }
  }
}

/** Registers (or, with `null`, unregisters) one observer event's Electron listener. */
type ObserverRegistrar<Details> = (registration: { filter: WebRequestFilter, listener: (details: Details) => void } | null) => void

/** One observer event's list and its Electron listener: registered with the
 * union filter while any handler exists, unregistered when none does. A
 * throwing handler is logged and the rest still run. */
function makeObserverEvent<Details extends { readonly url: string }> (
  event: string,
  register: ObserverRegistrar<Details>
): ObserverRegistration<Details> {
  const list: Array<RegisteredObserver<Details>> = []
  const reRegister = (): void => {
    if (list.length === 0) {
      register(null)
      return
    }
    register({
      filter: unionFilter(list.map((h) => h.filter)),
      listener: (details) => {
        for (const handler of list.slice()) {
          try {
            if (!handler.matches(details.url)) continue
            handler.run(details)
          } catch (error) {
            console.error(`[web-request-owner] an ${event} handler failed`, error)
          }
        }
      }
    })
  }
  return (filter, matches, run) => addHandler(list, { filter, matches, run }, reRegister)
}

function makeOwner (target: Session): WebRequestOwner {
  const beforeRequest: Array<Registered<OnBeforeRequestListenerDetails, CallbackResponse>> = []
  const beforeSendHeaders: Array<Registered<OnBeforeSendHeadersListenerDetails, RequestHeadersResult>> = []
  const headersReceived: Array<Registered<OnHeadersReceivedListenerDetails, ResponseHeadersResult>> = []
  // A handler's address test that throws is asked anyway (`web-request-compose.ts`), on every request the filter lets in: its lines are bounded, and name the failure by a closed word.
  const testFailed = createCancelLog('[web-request-owner] the address test of a handler failed, so the handler was asked anyway')
  const failed = (event: string) => (error: unknown, order: number, part?: FailedPart): void => {
    if (part === 'matches') testFailed(error, `${event}, order ${String(order)}`)
    else logHandlerError(event, error, order)
  }

  let hold: BeforeRequestHold | undefined

  function registerBeforeRequest (): void {
    if (isReserved(target, 'onBeforeRequest')) return
    if (beforeRequest.length === 0 && hold === undefined) {
      target.webRequest.onBeforeRequest(null)
      return
    }
    const filter = hold === undefined ? unionFilter(beforeRequest.map((h) => h.filter)) : { urls: ['<all_urls>'] }
    target.webRequest.onBeforeRequest(filter, (details, callback) => {
      const seed: CallbackResponse = {}
      const compose = async (): Promise<CallbackResponse> => await composeWebRequest(beforeRequest, details, details.url, seed, requestCancelledOrRedirected, failed('onBeforeRequest'))
      const held = hold?.(details)
      ;(held === undefined ? compose() : held.then(compose)).then((result) => { callback(result === seed ? {} : result) }, (error: unknown) => {
        // Composing never rejects; a request the chain could not answer is not let through.
        logHandlerError('onBeforeRequest', error, -1)
        callback({ cancel: true })
      })
    })
  }

  function registerBeforeSendHeaders (): void {
    if (isReserved(target, 'onBeforeSendHeaders')) return
    if (beforeSendHeaders.length === 0) {
      target.webRequest.onBeforeSendHeaders(null)
      return
    }
    target.webRequest.onBeforeSendHeaders(unionFilter(beforeSendHeaders.map((h) => h.filter)), (details, callback) => {
      const seed: RequestHeadersResult = { requestHeaders: details.requestHeaders }
      // A result identical to `seed` (no handler that ran produced a new
      // object) answers with a bare `{}`, never a seeded header set --
      // README.md's Design notes: a `{}` answer leaves Electron's own
      // request untouched, while resending `requestHeaders` as data (even
      // unchanged) is Electron's signal to REPLACE them.
      composeWebRequest(beforeSendHeaders, details, details.url, seed, cancelled, failed('onBeforeSendHeaders')).then((result: RequestHeadersResult) => { callback(result === seed ? {} : result) }, (error: unknown) => {
        logHandlerError('onBeforeSendHeaders', error, -1)
        callback({})
      })
    })
  }

  function registerHeadersReceived (): void {
    if (isReserved(target, 'onHeadersReceived')) return
    if (headersReceived.length === 0) {
      target.webRequest.onHeadersReceived(null)
      return
    }
    target.webRequest.onHeadersReceived(unionFilter(headersReceived.map((h) => h.filter)), (details, callback) => {
      const seed: ResponseHeadersResult = { responseHeaders: details.responseHeaders ?? {} }
      // Same "unchanged -> bare {}" rule as onBeforeSendHeaders above: a
      // response whose `details.responseHeaders` was undefined must not be
      // answered with an explicit empty header set, which Electron reads as
      // "strip everything" rather than "nothing to say."
      composeWebRequest(headersReceived, details, details.url, seed, cancelled, failed('onHeadersReceived')).then((result: ResponseHeadersResult) => { callback(result === seed ? {} : result) }, (error: unknown) => {
        logHandlerError('onHeadersReceived', error, -1)
        callback({})
      })
    })
  }

  const { webRequest } = target
  return {
    onSendHeaders: makeObserverEvent<OnSendHeadersListenerDetails>('onSendHeaders', (r) => {
      if (isReserved(target, 'onSendHeaders')) return
      if (r === null) webRequest.onSendHeaders(null)
      else webRequest.onSendHeaders(r.filter, r.listener)
    }),
    onResponseStarted: makeObserverEvent<OnResponseStartedListenerDetails>('onResponseStarted', (r) => {
      if (isReserved(target, 'onResponseStarted')) return
      if (r === null) webRequest.onResponseStarted(null)
      else webRequest.onResponseStarted(r.filter, r.listener)
    }),
    onBeforeRedirect: makeObserverEvent<OnBeforeRedirectListenerDetails>('onBeforeRedirect', (r) => {
      if (isReserved(target, 'onBeforeRedirect')) return
      if (r === null) webRequest.onBeforeRedirect(null)
      else webRequest.onBeforeRedirect(r.filter, r.listener)
    }),
    onCompleted: makeObserverEvent<OnCompletedListenerDetails>('onCompleted', (r) => {
      if (isReserved(target, 'onCompleted')) return
      if (r === null) webRequest.onCompleted(null)
      else webRequest.onCompleted(r.filter, r.listener)
    }),
    onErrorOccurred: makeObserverEvent<OnErrorOccurredListenerDetails>('onErrorOccurred', (r) => {
      if (isReserved(target, 'onErrorOccurred')) return
      if (r === null) webRequest.onErrorOccurred(null)
      else webRequest.onErrorOccurred(r.filter, r.listener)
    }),
    holdBeforeRequest (next) {
      hold = next
      registerBeforeRequest()
    },
    onBeforeRequest (order, filter, matches, run) {
      return addHandler(beforeRequest, { order, matches, run, filter }, registerBeforeRequest)
    },
    onBeforeSendHeaders (order, filter, matches, run) {
      return addHandler(beforeSendHeaders, { order, matches, run, filter }, registerBeforeSendHeaders)
    },
    onHeadersReceived (order, filter, matches, run) {
      return addHandler(headersReceived, { order, matches, run, filter }, registerHeadersReceived)
    }
  }
}

const owners = new WeakMap<Session, WebRequestOwner>()

/** The one owner for `target` -- the same object on every call, so two
 * callers registering on the same session compose through it instead of
 * one silently replacing the other's Electron listener. Each of the three
 * Electron listeners is (re-)registered every time a handler is added for
 * that event, with the union of every registered handler's own
 * `WebRequestFilter` (`unionFilter` above) -- never left unfiltered, and
 * never narrower than what any one handler already declared it needs. */
export function webRequestOwnerFor (target: Session): WebRequestOwner {
  let owner = owners.get(target)
  if (owner === undefined) {
    owner = makeOwner(target)
    owners.set(target, owner)
  }
  return owner
}
