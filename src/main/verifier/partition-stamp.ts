// The two request handlers every session that can reach the verifier needs: which requests are the verifier's, and the
// stamp that tells it which partition (and which route) a request belongs to. Electron-bound (a session's web request
// owner), and holds no state of its own.

import { webContents } from 'electron'
import type { Session, WebFrameMain, WebRequestFilter } from 'electron'
import { createCancelLog } from '../diagnostics/cancel-log.js'
import { APP_PAGE_READ_HEADER, FETCH_PARTITION_HEADER, FETCH_READ_HEADER, FETCH_SECRET, NAVIGATION_HEADER, NAVIGATION_SECRET, SHELL_ANSWERED_HEADER } from '../../loader/fetch/content-root.js'
import { isAppPageRead } from '../../loader/fetch/own-read.js'
import { ADDRESSES } from '../../protocols/address.js'
import { NAME_ROUTER } from '../../protocols/name-router.js'
import type { NameDecision } from '../../protocols/name-router.js'
import { holdsWorkerScript, refusesWorkerScript } from '../sessions/app-workers.js'
import { noteMainFrameResponse } from '../sessions/shell-answered.js'
import { RUN_LAST, webRequestOwnerFor } from '../sessions/web-request-owner.js'
import type { BeforeSendHeadersHandler } from '../sessions/web-request-owner.js'
import type { LoadChoice } from '../../protocols/verifier-host/protocol.js'
import { pageOriginOf } from '../../protocols/verifier-host/partition-key.js'
import { documentLoads } from './document-loads-store.js'
import { noteDocumentAnswer } from './document-loads.js'
import { protocolScopes } from './protocol-scopes-store.js'
import { settledOrigin } from '../sessions/worker-settle.js'
import { failedFiles } from './failed-files-store.js'
import { noteCompletedFile } from './failed-files.js'
import { originOf, requestPartition, shellReadPartition, stampForVerifier, withHeader, withLoadChoice, withNavigation, withoutHttpCache, withoutVerifierMarks } from './partition.js'
import { canBeDecided } from './decision-gate.js'
import type { DecisionGate } from './decision-gate.js'
import { answerOnSession, decisionOnSession } from './session-decision.js'
import type { AskRouteOf } from './session-decision.js'
import { loadsInFlight } from './loads-in-flight.js'
import { withoutCookieHeader } from './shared-cookies.js'
import { isHandedToShell } from './shell-serves.js'

export { installSharedCookieGuard } from './shared-cookies.js'

/** The sessions the stamp was installed on, counted so a request is noted under its session as well as its id. */
let stampedSessions = 0

let decisionGate: DecisionGate | undefined

/** Called once at start by whoever runs the fronts: the first request of a session for a name waits for its front's decision, so that it is stamped like the rest. */
export function setDecisionGate (gate: DecisionGate | undefined): void {
  decisionGate = gate
}

/**
 * What the front that carries `target` decided for `host`, after the front has had its turn when none stands (the gate of `setDecisionGate`): the decision a request for `host` is
 * stamped under. `gate` is the gate that waited, when one did.
 */
export async function settledDecision (target: Session, askRouteOf: AskRouteOf<Session>, host: string): Promise<{ readonly decision: NameDecision | undefined, readonly gate: DecisionGate | undefined }> {
  const decided = (): NameDecision | undefined => decisionOnSession(NAME_ROUTER, askRouteOf, target, host)
  const gate = decisionGate !== undefined && askRouteOf(target) !== undefined && canBeDecided(host) ? decisionGate : undefined
  return { decision: gate === undefined ? decided() : await gate.settle(target, host, decided), gate }
}

/** Only a request whose host is on the integration path, read when the request is made: the table changes while the browser runs, and Electron fixes a
 * `{ urls }` filter when it is registered, so `verifiedHostFilter` below lets every https request in and this is the check the owner runs on each. One label
 * lookup in the name router, so the cost on the requests of ordinary sites is small. */
export function targetsVerifiedHost (url: string): boolean {
  if (!url.startsWith('https://')) return false
  let hostname: string
  try {
    hostname = new URL(url).hostname
  } catch {
    return false
  }
  return ADDRESSES.onIntegrationPath(hostname)
}

/**
 * Only a request whose host is a name of the verifier that no front answered with an address or for the engine (`ProtocolAddresses.namesOfTheVerifier` and `servedByVerifier`): the shell serves
 * an app at no other host (`shell-serves.ts`), so these are the only responses whose mark of the shell's answer means anything, and a server the chain answered with an address could write that
 * mark itself. An ordinary domain a resolver was put above the engine for is no such name.
 */
export function targetsShellServedHost (url: string): boolean {
  if (!url.startsWith('https://')) return false
  try {
    const { hostname } = new URL(url)
    return ADDRESSES.namesOfTheVerifier(hostname) && ADDRESSES.servedByVerifier(hostname)
  } catch {
    return false
  }
}

/** Electron's own `{ urls }` filter for every handler that is for the verifier's hosts: all https requests, which `targetsVerifiedHost` above narrows to the integration path. */
export function verifiedHostFilter (): WebRequestFilter {
  return { urls: ['https://*/*'] }
}

/**
 * Stamps every page's request to the verifier with the partition its top-level page
 * owns, and strips whatever a request set itself: a worker's request has no
 * frame, and could otherwise name any partition. Installed on the default
 * session and on each website's session of its own (see README.md's Design notes for why no other), LAST among
 * `onBeforeSendHeaders` handlers there, so nothing that runs before it --
 * including a future extension rule -- can set or remove this header.
 * The navigation mark is kept only when it carries the run's secret, which the shell's own loader alone knows, and then reads `1`.
 * A read the main process makes for a page (`orivon.fetch`) has no frame and names that page's partition in `FETCH_PARTITION_HEADER`, with the run's secret: it is stamped with that
 * partition, as a subresource of the page would be, and is neither a read of the site's own nor a page load, so no choice of the person's is read or stamped for it and it carries no navigation mark. The mark is removed in every case, and
 * one without the secret, or on a request that has a frame, changes nothing (see DESIGN.md for why a secret).
 * A file the shell reads because a page of a live-served app asked for it (`APP_PAGE_READ_HEADER`, beside the run's own-read secret) has no frame either: it is stamped with the site's own partition while a load of
 * that site is in flight on this session's route, so it is read as the page's own files are, and is left a read no page started otherwise (see DESIGN.md).
 * No mark says which route a request travels, tunnel profile or not: the verifier reads it from the listener the request's connection arrived on, since this handler runs before the
 * connection exists and a request to a host nobody has decided yet would carry none.
 * The person's choice of where a site loads from is stamped by the origin of the request's own URL, and only on a request of
 * that site's own page or one no page started (a worker's, the loader's own fetch of the site): the verifier honours a choice in the
 * site's own partition alone, so a frame of another site's page follows the person's order.
 * `choiceOf` may wait, for what a site keeps in this browser to be read, on a page load only: every other request is stamped from the
 * last answer, so the key an open page mounts under does not move when the answer goes stale. The handler is one the owner already awaits.
 * The same handler puts the proof that the browser made the request (`partition.ts`'s `stampForVerifier`), and takes the cookies off it (`shared-cookies.ts`): the verifier
 * reads none. A request to a server the front answered with an address, or for the engine, carries no proof and keeps its cookies, as any other site's does.
 * A request the verifier hands to the shell (`shell-serves.ts`'s `isHandedToShell`) is also kept out of the
 * HTTP cache, read and write: the session's cache may hold bytes from before the site was served that the shell's check never
 * saw (see README.md's Design notes).
 * A stamp that fails (the frame gone mid-request, a read of what a site keeps in this browser that rejects) cancels the request: passed on, it would reach the host
 * with whatever partition and load choice the page named, and without the person's hold on a source nothing can check.
 */
export function installPartitionStamp (target: Session, choiceOf: (origin: string, pageLoad: boolean) => LoadChoice | Promise<LoadChoice>, askRouteOf: AskRouteOf<Session>): void {
  const session = ++stampedSessions
  const requestOf = (id: number): string => `${String(session)}:${String(id)}`
  const stampFailed = createCancelLog('[verifier] a request to a name of the integration path could not be stamped, so it was cancelled')
  // A page's request is a load in flight from the stamp to its end, and only for an origin a mount may name: the verifier host asks main for a space only for such a page (`mount-check.ts`).
  const ended = (details: { readonly id: number }): void => { loadsInFlight.end(requestOf(details.id)) }
  webRequestOwnerFor(target).onCompleted(verifiedHostFilter(), targetsVerifiedHost, ended)
  webRequestOwnerFor(target).onErrorOccurred(verifiedHostFilter(), targetsVerifiedHost, ended)
  // A redirect ends the load it was noted for: one off the integration path never reports a completion the filters above match (they read the final address), and one onto another page of it is a request the next stamp below notes again under the partition
  // that stamp names: the page's own for a main-frame request, so a mount for the page the request left is denied, and the top page's for a frame's or a subresource's.
  webRequestOwnerFor(target).onBeforeRedirect(verifiedHostFilter(), targetsVerifiedHost, ended)
  const stamp: BeforeSendHeadersHandler = async (details, current) => {
    const host = new URL(details.url).hostname
    // A host on the integration path that the front answered with an address or for the engine is a third party's server, and one nobody has decided may yet be:
    // every mark is stripped there, the page's and the loader's own, and none is set.
    const { decision, gate } = await settledDecision(target, askRouteOf, host)
    const carries = ADDRESSES.mayCarryVerifierMarks(host, decision)
    // A wait that ended with no decision, for a site the person holds back from a source nothing can check, cancels the request: the connection Chromium makes next asks the name again,
    // which may answer this time, and the verifier would load the site from that source. Every other request that ends so goes out stripped.
    const unanswered = !carries && gate !== undefined && decision === undefined
    if (!carries && !unanswered) return { ...current, requestHeaders: withoutVerifierMarks(current.requestHeaders) }
    let frame: WebFrameMain | null | undefined
    try {
      frame = details.frame
    } catch {
      frame = undefined
    }
    const frameless = frame === undefined || frame === null
    const forPage = frameless ? shellReadPartition(current.requestHeaders, FETCH_PARTITION_HEADER, FETCH_SECRET) : undefined
    const headers = withHeader(withHeader(current.requestHeaders, FETCH_PARTITION_HEADER, undefined), APP_PAGE_READ_HEADER, undefined)
    const origin = originOf(details.url)
    const route = askRouteOf(target)?.route ?? 'direct'
    const forApp = frameless && origin !== undefined && isAppPageRead(current.requestHeaders) && loadsInFlight.has(origin, route) ? origin : undefined
    const partition = forPage ?? forApp ?? requestPartition({ url: details.url, resourceType: details.resourceType, topUrl: frame?.top?.url })
    const own = forPage === undefined && origin !== undefined && (partition === undefined || partition === origin)
    const chosen = own ? await choiceOf(origin, details.resourceType === 'mainFrame' || details.resourceType === 'subFrame') : { crossCheck: false }
    if (!carries) return (chosen.holdUnchecked ?? []).length > 0 ? { ...current, cancel: true } : { ...current, requestHeaders: withoutVerifierMarks(headers) }
    const partitioned = stampForVerifier(withoutCookieHeader(headers), details.url, partition)
    // A read made for a page is marked as one, which is how the server knows it may tell the read which reader checked the bytes; any other request has the mark removed, whatever a page set.
    const marked = withHeader(partitioned, FETCH_READ_HEADER, forPage === undefined ? undefined : '1')
    const stamped = forPage === undefined ? withNavigation(marked, NAVIGATION_HEADER, NAVIGATION_SECRET) : withHeader(marked, NAVIGATION_HEADER, undefined)
    // The route is the front's of this session, which is the listener its requests reach the host on.
    if (partition !== undefined && pageOriginOf(partition) !== undefined) loadsInFlight.begin(requestOf(details.id), partition, route)
    // The scope is the tab's, not the site's: it is read from the tab and the host the request is for, and never from what the person chose for a site.
    const scope = protocolScopes.tokenFor({ tab: details.webContentsId, host, top: frame?.top?.url, mainFrame: details.resourceType === 'mainFrame' })
    const choice = withLoadChoice(stamped, scope === undefined ? chosen : { ...chosen, scope })
    // The stamped headers: the host decides on what it receives, and the stamp is part of its rule.
    return { ...current, requestHeaders: isHandedToShell(details.url, choice) ? withoutHttpCache(choice) : choice }
  }
  webRequestOwnerFor(target).onBeforeSendHeaders(RUN_LAST, verifiedHostFilter(), targetsVerifiedHost, async (details, current) => {
    try {
      return await stamp(details, current)
    } catch (error) {
      // The composer takes a failing handler for "no opinion", which is a pass: the request would reach the verifier carrying whatever partition and load choice the page named, and a
      // choice the person made to hold a site back from a source nothing can check would not be stamped. A stamp that cannot tell cancels, and the host sees no request of it.
      stampFailed(error)
      return { ...current, cancel: true }
    }
  })
}

/** Whether `headers` (as Electron gives them: a list for each name) carry the mark of an answer the shell gave, once and as `1`. */
function carriesShellMark (headers: Record<string, string[]> | undefined): boolean {
  if (headers === undefined) return false
  for (const [name, values] of Object.entries(headers)) {
    if (name.toLowerCase() === SHELL_ANSWERED_HEADER) return values.length === 1 && values[0] === '1'
  }
  return false
}

/**
 * Whether the front on `target`'s own route answered the host of `url` with an address or for the engine. A third party's server is what a request reaches there, and it can write any mark, so none of
 * its responses is the shell's, whatever the host's own road decided for the name (`targetsShellServedHost` reads that road alone).
 */
export function answeredElsewhere (target: Session, askRouteOf: AskRouteOf<Session>, url: string): boolean {
  const decision = answerOnSession(NAME_ROUTER, askRouteOf, target, new URL(url).hostname)?.decision
  return decision === 'address' || decision === 'engine'
}

/**
 * Notes, for each page of the session, whether the shell answered the main-frame response of its document
 * (`../sessions/shell-answered.ts`): the verifier's server puts the mark on every answer it relays and on none it gives
 * itself, and a response read from the HTTP cache is none of the shell's.
 */
export function installShellAnswerWatch (target: Session, askRouteOf: AskRouteOf<Session>): void {
  // The mark is read where the network's headers arrive, before any extension's rule or listener can change them: an extension
  // may rewrite a response, but what the host said stays what decides whether the shell answered it.
  const given = new Map<number, boolean>()
  webRequestOwnerFor(target).onHeadersReceived(0, verifiedHostFilter(), targetsShellServedHost, (details, current) => {
    if (details.resourceType === 'mainFrame' && details.webContents !== undefined && details.webContents !== null) {
      given.set(details.id, carriesShellMark(details.responseHeaders) && !answeredElsewhere(target, askRouteOf, details.url))
      // A request that never reaches a response started leaves its entry; the oldest go first.
      if (given.size > MAIN_FRAME_MARKS_KEPT) given.delete(given.keys().next().value as number)
    }
    return current
  })
  webRequestOwnerFor(target).onResponseStarted(verifiedHostFilter(), targetsShellServedHost, (details) => {
    if (details.resourceType !== 'mainFrame' || details.webContents === undefined || details.webContents === null) return
    const marked = given.get(details.id) === true
    given.delete(details.id)
    noteMainFrameResponse(details.webContents, details.url, !details.fromCache && marked)
  })
}

/** How long a shell-served worker script waits for its origin to settle before it is cancelled: a registration that waits longer is one the next load makes again. */
const SCRIPT_HOLD_MS = 20_000

/** How many main-frame responses' marks are held between the headers arriving and the response starting. */
const MAIN_FRAME_MARKS_KEPT = 256

/**
 * Refuses a service worker script (or one it imports) of an origin the shell serves where websites run, unless the shell
 * answered it (`../sessions/app-workers.ts`). A worker registered in the moment the host has not yet learned the app is served
 * would otherwise be one the check never saw, and would answer the app's navigations with the grants of its document. A script
 * the shell did answer waits until the origin has settled (`../sessions/worker-settle.ts`), so the registration it starts
 * comes after the removal of what a website left; one that settles never is cancelled.
 */
export function installWorkerScriptGuard (target: Session, askRouteOf: AskRouteOf<Session>, holdMs: number = SCRIPT_HOLD_MS): void {
  const guardFailed = createCancelLog('[verifier] a service worker script could not be judged, so it was cancelled')
  webRequestOwnerFor(target).onHeadersReceived(RUN_LAST, verifiedHostFilter(), targetsShellServedHost, async (details, current) => {
    try {
      const response = { url: details.url, resourceType: details.resourceType, hasPage: details.webContents !== undefined && details.webContents !== null, answeredByShell: carriesShellMark(details.responseHeaders) && !answeredElsewhere(target, askRouteOf, details.url), ...(details.initiatorOrigin === undefined ? {} : { initiatorOrigin: details.initiatorOrigin }) }
      if (refusesWorkerScript(response)) {
        console.warn('[verifier] refused a service worker script the shell did not serve:', details.url)
        return { ...current, cancel: true }
      }
      if (holdsWorkerScript(response) && !(await settledOrigin(new URL(details.url).origin, holdMs))) {
        console.warn('[verifier] refused a service worker script of an origin that had not settled:', details.url)
        return { ...current, cancel: true }
      }
      return current
    } catch (error) {
      // The composer takes a failing handler for "no opinion", which is a pass: a script registered unchecked would answer the app's navigations with the grants of its document. A guard that cannot tell cancels, as one that never settles does.
      guardFailed(error)
      return { ...current, cancel: true }
    }
  })
}

export function installFileFailureWatch (target: Session): void {
  webRequestOwnerFor(target).onCompleted(verifiedHostFilter(), targetsVerifiedHost, (details) => {
    noteCompletedFile(failedFiles, details, (id) => { const found = webContents.fromId(id); return found === undefined || found.isDestroyed() ? undefined : found })
  })
}

/**
 * Notes, for each tab, how the verifier said the files of its page were served (`document-loads.ts`): from the answer to the tab's main frame, and from any
 * later answer of an unprotected mount for the same origin, so no `types` narrows the filter. First among the handlers of a session and read from the answer
 * as the network delivered it, so no handler after it can say it for the verifier. The main frame's answer also notes what the session's front decided for its host,
 * which the router forgets after a while and the page does not.
 */
export function installDocumentLoadWatch (target: Session, askRouteOf: AskRouteOf<Session>): void {
  webRequestOwnerFor(target).onHeadersReceived(0, verifiedHostFilter(), targetsVerifiedHost, (details, current) => {
    noteDocumentAnswer(documentLoads, details, (id) => { const found = webContents.fromId(id); return found === undefined || found.isDestroyed() ? undefined : found }, (url) => answerOnSession(NAME_ROUTER, askRouteOf, target, new URL(url).hostname))
    return current
  })
}
