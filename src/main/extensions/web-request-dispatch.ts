// Serves `chrome.webRequest` to extensions on session.defaultSession.
// Chromium's own extension webRequest is stripped from every loaded copy
// (ADR-0043), so an extension's listeners register HERE, over the router,
// and Orivon sends each matching request to the page or worker that holds
// them -- through the one webRequest owner (../sessions/web-request-owner.ts),
// never a direct session.webRequest call. The decisions are pure and live in
// ./web-request/; this file holds the registry, the wire and the waiting.

import type { CallbackResponse, OnBeforeRequestListenerDetails, OnBeforeSendHeadersListenerDetails, OnHeadersReceivedListenerDetails, ServiceWorkerMain, WebContents, WebRequestFilter } from 'electron'
import type { RequestHeadersResult, ResponseHeadersResult, WebRequestHandlerHandle, WebRequestOwner } from '../sessions/web-request-owner.js'
import { eventChannel } from '../extension-platform/messages.js'
import { baseDetails, detailsFor, type ElectronRequestDetails, type RequestPayload, type WebRequestDetails } from './web-request/details.js'
import {
  BLOCKING_EVENTS, filterMatches, isWebRequestEvent, parseExtraInfoSpec, parseRequestFilter,
  type ExtraInfoSpec, type RequestFilter, type WebRequestEventName
} from './web-request/filter.js'
import { mergeBeforeRequest, mergeRequestHeaders, mergeResponseHeaders, type Reply } from './web-request/merge.js'
import { isShellOwnUrl, requestVisibleTo } from './web-request/visibility.js'
import type { ApiEvent } from './api/api-types.js'

/** After declarativeNetRequest's handlers (1000), so a rule that already
 * cancelled or redirected a request ends the chain before any extension
 * listener is asked; before every `RUN_LAST` handler (the verifier's
 * partition stamp and the granted-origin CSP), which no listener may undo. */
export const WEB_REQUEST_ORDER = 1100

/** How long a blocking request waits for the listeners it asked, and how long
 * a page or worker may answer nothing before no request waits for it. A
 * listener that has not answered by then is taken to have no opinion. */
export const BLOCKING_REPLY_TIMEOUT_MS = 10_000

/** The channel an extension's page or worker hears `webRequest.dispatch` on. */
const DISPATCH_CHANNEL = eventChannel('webRequest.dispatch')

const OWN_PAGES_ONLY = 'webRequest listeners can be added only from the extension\'s own pages'

const BLOCKING_DENIED = 'You do not have permission to use blocking webRequest listeners. Be sure to declare the webRequestBlocking permission in your manifest.'

/** Every URL on the session: what each extension may see is decided per
 * extension, after this. */
const ALL_URLS: WebRequestFilter = { urls: ['<all_urls>'] }

/** The page or worker that registered a listener and gets its requests. */
export type DispatchHost = WebContents | ServiceWorkerMain

/** The events a session reports. `onAuthRequired` is accepted and never fires. */
type OwnerEvent = Exclude<WebRequestEventName, 'onAuthRequired'>

interface Registration {
  readonly extensionId: string
  readonly event: OwnerEvent
  readonly listenerId: number
  readonly host: DispatchHost
  readonly filter: RequestFilter
  readonly spec: ExtraInfoSpec
  readonly installedAt: number
}

interface Pending {
  readonly extensionId: string
  readonly host: DispatchHost
  readonly listenerId: number
  readonly settle: (response: unknown, answered: boolean) => void
}

/** How long a page or worker has answered nothing. */
interface Silence {
  readonly extensionId: string
  /** The requests that wait for it: silence counts only while there are some. */
  waiting: number
  since: number
  /** It lasted the whole wait: each request is still sent, so that an answer shows that the page is back, and none waits. */
  full: boolean
}

export interface WebRequestDispatcherDeps {
  readonly owner: WebRequestOwner
  /** Whether `webContentsId` is a tab the shell shows: any other page reports tab -1. */
  readonly isTab: (webContentsId: number) => boolean
  /** The loaded extension's host permissions, parsed once by the caller; undefined once it is gone. */
  readonly hostPermissionsOf: (extensionId: string) => readonly string[] | undefined
  readonly hostAccess: (extensionId: string, hostPermissions: readonly string[], url: string, tabId: number | undefined) => boolean
  /** A host Orivon's protocols serve: no extension hears the error of a navigation to one. */
  readonly servesHost: (hostname: string) => boolean
  /** The current URL of the page `webContentsId` is; undefined when it is gone. */
  readonly pageUrlOf: (webContentsId: number) => string | undefined
  /** Whether the extension holds a permission the loaded copy had stripped. */
  readonly held: (extensionId: string, permission: string) => boolean
  readonly installedAt: (extensionId: string) => number
  readonly timeoutMs?: number
}

export interface WebRequestDispatcher {
  readonly addListener: (event: ApiEvent, name: unknown, listenerId: unknown, filter: unknown, extraInfoSpec: unknown) => void
  readonly removeListener: (event: ApiEvent, name: unknown, listenerId: unknown) => void
  readonly reply: (event: ApiEvent, dispatchId: unknown, response: unknown) => void
  readonly dropExtension: (extensionId: string) => void
  readonly registrationCount: (event: WebRequestEventName) => number
}

/** The preload's answer for a listener it does not hold: exactly `{ gone: true }`. */
function isGone (response: unknown): boolean {
  if (typeof response !== 'object' || response === null || Array.isArray(response)) return false
  const keys = Object.keys(response)
  return keys.length === 1 && keys[0] === 'gone' && (response as { gone: unknown }).gone === true
}

function hostOf (event: ApiEvent): DispatchHost {
  if (event.sender === undefined) throw new Error('webRequest listeners need a page or a worker to answer')
  return event.sender
}

export function createWebRequestDispatcher (deps: WebRequestDispatcherDeps): WebRequestDispatcher {
  const timeoutMs = deps.timeoutMs ?? BLOCKING_REPLY_TIMEOUT_MS
  let registrations: Registration[] = []
  const handles = new Map<OwnerEvent, WebRequestHandlerHandle>()
  const pending = new Map<number, Pending>()
  const watchedHosts = new WeakSet<object>()
  const silences = new WeakMap<DispatchHost, Silence>()
  const warned = new Set<string>()
  let nextDispatchId = 1

  function warnOnce (extensionId: string, what: string): void {
    const key = `${extensionId}:${what}`
    if (warned.has(key)) return
    warned.add(key)
    console.error(`[webRequest] ${extensionId}: ${what}; the request goes on without its opinion`)
  }

  function settleWhere (match: (entry: Pending) => boolean): void {
    for (const [id, entry] of [...pending]) {
      if (match(entry)) {
        pending.delete(id)
        entry.settle(undefined, false)
      }
    }
  }

  /** Forgets `host`'s registrations that `drops` picks (all of them by default), the answers still awaited from them, and its silence. */
  function dropHost (host: DispatchHost, drops: (entry: Registration) => boolean = () => true): void {
    silences.delete(host)
    const dropped = registrations.filter((entry) => entry.host === host && drops(entry))
    if (dropped.length === 0) return
    registrations = registrations.filter((entry) => !dropped.includes(entry))
    settleWhere((entry) => entry.host === host && dropped.some((gone) => gone.listenerId === entry.listenerId))
    syncOwner()
  }

  /** A page keeps a registration only while it shows the extension that made it: a page that is gone or
   * crashed loses all of them, and one that navigates loses those of every extension it no longer shows.
   * Judged per registration, since a tab can go from one extension's page to another's. */
  function watch (host: DispatchHost): void {
    if (watchedHosts.has(host)) return
    watchedHosts.add(host)
    if (!('on' in host)) return
    host.once('destroyed', () => { dropHost(host) })
    host.on('render-process-gone', () => { dropHost(host) })
    host.on('did-navigate', (_event, url) => { dropHost(host, (entry) => !url.startsWith(`chrome-extension://${entry.extensionId}/`)) })
  }

  /** The registrations that may hear `url`'s `event`, in registration order. */
  function targetsFor (event: WebRequestEventName, base: WebRequestDetails, fromPage: boolean, pageUrl: string | undefined): Registration[] {
    const visibleTo = new Map<string, boolean>()
    const tabId = base.tabId === -1 ? undefined : base.tabId
    const out: Registration[] = []
    for (const entry of registrations) {
      if (entry.event !== event) continue
      if (isHostGone(entry.host)) continue
      if (!filterMatches(entry.filter, base)) continue
      let visible = visibleTo.get(entry.extensionId)
      if (visible === undefined) {
        // The permission is read per request: a grant taken back stops the events at once.
        const hostPermissions = deps.held(entry.extensionId, 'webRequest') ? deps.hostPermissionsOf(entry.extensionId) : undefined
        visible = hostPermissions !== undefined && requestVisibleTo(
          entry.extensionId,
          { event, url: base.url, fromPage, type: base.type, initiator: base.initiator, pageUrl },
          (url) => deps.hostAccess(entry.extensionId, hostPermissions, url, tabId),
          deps.servesHost
        )
        visibleTo.set(entry.extensionId, visible)
      }
      if (visible) out.push(entry)
    }
    return out
  }

  function isHostGone (host: DispatchHost): boolean {
    if (!host.isDestroyed()) return false
    dropHost(host)
    return true
  }

  function send (entry: Registration, dispatchId: number, details: unknown): boolean {
    try {
      entry.host.send(DISPATCH_CHANNEL, entry.listenerId, dispatchId, entry.event, details)
      return true
    } catch (error) {
      warnOnce(entry.extensionId, `could not reach a listener (${String(error)})`)
      return false
    }
  }

  function silenceOf ({ host, extensionId }: Registration): Silence {
    const known = silences.get(host)
    if (known !== undefined) return known
    const silence: Silence = { extensionId, waiting: 0, since: 0, full: false }
    silences.set(host, silence)
    return silence
  }

  function ask (entry: Registration, details: unknown): Promise<Reply | undefined> {
    const { extensionId, host, listenerId, installedAt } = entry
    return new Promise((resolve) => {
      const dispatchId = nextDispatchId++
      const silence = silenceOf(entry)
      if (!send(entry, dispatchId, details) || silence.full) {
        resolve(undefined)
        return
      }
      const askedAt = performance.now()
      if (silence.waiting++ === 0) silence.since = askedAt
      let timer: ReturnType<typeof setTimeout>
      const end = (reply: Reply | undefined): void => {
        clearTimeout(timer)
        silence.waiting--
        resolve(reply)
      }
      // An answer given meanwhile moved `since`, so a timer that fires looks again at what is left.
      const waitOn = (): void => {
        const now = performance.now()
        const silentMs = now - silence.since
        const leftMs = timeoutMs - Math.max(now - askedAt, silentMs)
        if (leftMs > 0) {
          timer = setTimeout(waitOn, leftMs)
          return
        }
        silence.full = silentMs >= timeoutMs
        pending.delete(dispatchId)
        warnOnce(extensionId, `a blocking listener did not answer within ${String(timeoutMs / 1000)} s`)
        end(undefined)
      }
      pending.set(dispatchId, {
        extensionId,
        host,
        listenerId,
        settle: (response, answered) => { end(answered ? { extensionId, installedAt, response } : undefined) }
      })
      waitOn()
    })
  }

  /** Sends one request's `event` to every listener that may see it and, for
   * a blocking event, gathers what they answer. */
  async function dispatch (event: OwnerEvent, raw: ElectronRequestDetails, payload: RequestPayload, blocking: boolean): Promise<Reply[]> {
    const base = baseDetails(event, raw, deps.isTab)
    const targets = targetsFor(event, base, raw.webContentsId !== undefined, raw.webContentsId === undefined ? undefined : deps.pageUrlOf(raw.webContentsId))
    if (targets.length === 0) return []
    const replies: Array<Promise<Reply | undefined>> = []
    for (const entry of targets) {
      const details = detailsFor(event, base, payload, entry.spec)
      // A listener that has since lost webRequestBlocking is told about the request and not waited for.
      if (blocking && entry.spec.blocking && deps.held(entry.extensionId, 'webRequestBlocking')) replies.push(ask(entry, details))
      else send(entry, 0, details)
    }
    return (await Promise.all(replies)).filter((reply): reply is Reply => reply !== undefined)
  }

  const beforeRequest = async (details: OnBeforeRequestListenerDetails, soFar: CallbackResponse): Promise<CallbackResponse> => {
    const merged = mergeBeforeRequest(await dispatch('onBeforeRequest', details, details, true))
    if (merged === undefined) return soFar
    return 'cancel' in merged ? { ...soFar, cancel: true } : { ...soFar, redirectURL: merged.redirectUrl }
  }

  const beforeSendHeaders = async (details: OnBeforeSendHeadersListenerDetails, soFar: RequestHeadersResult): Promise<RequestHeadersResult> => {
    const merged = mergeRequestHeaders(soFar.requestHeaders, await dispatch('onBeforeSendHeaders', details, { requestHeaders: soFar.requestHeaders }, true))
    if (merged === undefined) return soFar
    return 'cancel' in merged ? { cancel: true, requestHeaders: soFar.requestHeaders } : { requestHeaders: merged.requestHeaders }
  }

  const headersReceived = async (details: OnHeadersReceivedListenerDetails, soFar: ResponseHeadersResult): Promise<ResponseHeadersResult> => {
    const merged = mergeResponseHeaders(soFar.responseHeaders, await dispatch('onHeadersReceived', details, { responseHeaders: soFar.responseHeaders }, true))
    if (merged === undefined) return soFar
    return 'cancel' in merged ? { cancel: true, responseHeaders: soFar.responseHeaders } : { ...soFar, responseHeaders: merged.responseHeaders }
  }

  /** The owner's observer events share one shape: send and forget. */
  const observe = (event: OwnerEvent) => (details: ElectronRequestDetails): void => {
    dispatch(event, details, details, false).catch((error: unknown) => { console.error(`[webRequest] ${event} could not be dispatched`, error) })
  }

  /** Everything but the shell's own pages is offered; each extension's visibility rules do the rest. */
  const offered = (url: string): boolean => !isShellOwnUrl(url)

  function register (event: OwnerEvent): WebRequestHandlerHandle {
    const { owner } = deps
    switch (event) {
      case 'onBeforeRequest': return owner.onBeforeRequest(WEB_REQUEST_ORDER, ALL_URLS, offered, beforeRequest)
      case 'onBeforeSendHeaders': return owner.onBeforeSendHeaders(WEB_REQUEST_ORDER, ALL_URLS, offered, beforeSendHeaders)
      case 'onHeadersReceived': return owner.onHeadersReceived(WEB_REQUEST_ORDER, ALL_URLS, offered, headersReceived)
      case 'onSendHeaders': return owner.onSendHeaders(ALL_URLS, offered, observe(event))
      case 'onResponseStarted': return owner.onResponseStarted(ALL_URLS, offered, observe(event))
      case 'onBeforeRedirect': return owner.onBeforeRedirect(ALL_URLS, offered, observe(event))
      case 'onCompleted': return owner.onCompleted(ALL_URLS, offered, observe(event))
      case 'onErrorOccurred': return owner.onErrorOccurred(ALL_URLS, offered, observe(event))
    }
  }

  /** An owner handler exists for an event exactly while a listener does. */
  function syncOwner (): void {
    const wanted = new Set(registrations.map((entry) => entry.event))
    for (const [event, handle] of [...handles]) {
      if (!wanted.has(event)) {
        handle.remove()
        handles.delete(event)
      }
    }
    for (const event of wanted) {
      if (!handles.has(event)) handles.set(event, register(event))
    }
  }

  return {
    addListener (event, name, listenerId, filter, extraInfoSpec) {
      if (!isWebRequestEvent(name)) throw new Error(`webRequest.${String(name)} is not an event`)
      if (typeof listenerId !== 'number' || !Number.isInteger(listenerId)) throw new Error('webRequest.addListener needs a listener id')
      const parsedFilter = parseRequestFilter(filter)
      if (!parsedFilter.ok) throw new Error(parsedFilter.error)
      const parsedSpec = parseExtraInfoSpec(name, extraInfoSpec)
      if (!parsedSpec.ok) throw new Error(parsedSpec.error)
      // Orivon never asks for credentials through an extension: the call is valid and the listener never fires.
      if (name === 'onAuthRequired') return
      const extensionId = event.extension.id
      if (parsedSpec.value.blocking && !(BLOCKING_EVENTS.has(name) && deps.held(extensionId, 'webRequestBlocking') && event.extension.manifest.manifest_version === 2)) {
        throw new Error(BLOCKING_DENIED)
      }
      const host = hostOf(event)
      // `send` reaches a page's main frame only, so a listener added from a frame inside some other page would be answered by that page.
      if ('getURL' in host && !host.getURL().startsWith(`chrome-extension://${extensionId}/`)) throw new Error(OWN_PAGES_ONLY)
      watch(host)
      registrations = registrations.filter((entry) => !(entry.host === host && entry.listenerId === listenerId))
      registrations.push({ extensionId, event: name, listenerId, host, filter: parsedFilter.value, spec: parsedSpec.value, installedAt: deps.installedAt(extensionId) })
      syncOwner()
    },

    removeListener (event, name, listenerId) {
      const host = event.sender
      if (host === undefined || !isWebRequestEvent(name)) return
      registrations = registrations.filter((entry) => !(entry.host === host && entry.listenerId === listenerId && entry.event === name && entry.extensionId === event.extension.id))
      syncOwner()
    },

    reply (event, dispatchId, response) {
      if (typeof dispatchId !== 'number' || event.sender === undefined) return
      // The answer to a request that went on without it counts too: it shows that the page is back.
      const silence = silences.get(event.sender)
      if (silence?.extensionId === event.extension.id) {
        silence.since = performance.now()
        silence.full = false
      }
      const entry = pending.get(dispatchId)
      if (entry === undefined || entry.extensionId !== event.extension.id || entry.host !== event.sender) return
      pending.delete(dispatchId)
      if (isGone(response)) {
        // The page no longer holds this listener: forget it and go on without its opinion.
        registrations = registrations.filter((held) => !(held.host === entry.host && held.listenerId === entry.listenerId))
        syncOwner()
        entry.settle(undefined, false)
        return
      }
      entry.settle(response, true)
    },

    dropExtension (extensionId) {
      registrations = registrations.filter((entry) => entry.extensionId !== extensionId)
      settleWhere((entry) => entry.extensionId === extensionId)
      syncOwner()
    },

    registrationCount: (event) => registrations.filter((entry) => entry.event === event).length
  }
}
