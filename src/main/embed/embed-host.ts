// ADR-0039's Electron half: turns a `<webview>` attaching inside an app tab
// into a page the app is allowed to show, and keeps it that way. Every
// decision is ./embed-guard.ts's, and what the app is told of a popup or a
// download (ADR-0047) is ./embed-events.ts's; this file is what Electron calls.
//
// Attached through `app.on('web-contents-created')` rather than in
// tab-view.ts's per-view wiring, for the reason permission-gate.ts gives
// for sessions: the event reaches every WebContents this process ever
// makes, so a popup adopted as a tab, or a view a later stream builds, is
// covered without remembering to wire it.

import { app, session as electronSession } from 'electron'
import type { Session, WebContents, WebFrameMain } from 'electron'
import { join } from 'node:path'
import type { Broker } from '../../broker/broker-contracts.js'
import { originFromSenderFrame } from '../../broker/policy/origin.js'
import { ADDRESSES } from '../../protocols/address.js'
import { refuseIntegrationHost } from '../../protocols/integration-path-host.js'
import { NAME_ROUTER } from '../../protocols/name-router.js'
import type { PageWay, TunnelKind } from '../route/route-state.js'
import { requestPartition, stampForVerifier, withoutVerifierMarks } from '../verifier/partition.js'
import { holdWhileNetworkServiceRestarts } from '../sessions/network-service-hold.js'
import { nameLeadsToOwnNode, nameLeadsToOwnPort, refusesOwnNode, refusesOwnPort } from '../sessions/own-port-question.js'
import { decisionOnSession } from '../verifier/session-decision.js'
import type { AskRouteOf } from '../verifier/session-decision.js'
import { holdForVerifier } from '../verifier/verifier-access.js'
import { installSharedCookieGuard, withoutCookieHeader } from '../verifier/shared-cookies.js'
import { reserveWebRequest } from '../sessions/web-request-owner.js'
import { holdUntilSessionSet } from '../route/session-hold.js'
import { refuseWhenProxySees } from '../route/verifier-name-guard.js'
import { FOUND_NAME_REFUSED, isFoundName } from '../route/found-names.js'
import { relayLookup } from '../route/name-relay/pinned-endpoint.js'
import { EMBED_EVENT_CHANNEL } from '../channels.js'
import type { EmbedDownload, EmbedPopup } from '../../contracts/index.js'
import { embedPartitionFor, committedDocumentAllowed, guestRequestAllowed, hardenGuest, showsLocalPageOn } from './embed-guard.js'
import { createNoticeBudget, downloadDetail, popupDetail } from './embed-events.js'
import { restrictGuest } from './guest-methods.js'
import { TabInteraction } from '../site-settings/tab-interaction.js'
import { devModeEnabled } from '../dev/dev-mode.js'
import { watchPageDialogs } from '../shell/page-dialogs.js'

/** How long a click or key press lets the app paste into a page it shows: as long as Chromium's own user activation lasts. */
const PASTE_AFTER_INPUT_MS = 5000

export interface EmbedHost {
  /** The app origin that shows guest `webContentsId`, or undefined for anything that is not a live guest. */
  ownerOf(webContentsId: number): string | undefined
}

/**
 * Whether a request of the embed session is cancelled before anything is looked up for it, because its name is under a found domain (`../route/found-domain-fence.ts`) that the
 * session does not go through the carrier of. This session sets its own request listener, which the web-request owner's fence never reaches, so main composes it, where the
 * route accessors are. A host handed none refuses every such name.
 */
export type FoundNameFence = (session: Session, request: { readonly url: string, readonly resourceType: string, readonly webContentsId?: number | undefined }) => boolean | Promise<boolean>

/** The browser's own record, with no session a carrier. */
const REFUSES_EVERY_FOUND_NAME: FoundNameFence = (_session, request) => {
  try {
    return isFoundName(new URL(request.url).hostname)
  } catch {
    return false
  }
}

/**
 * The app origin of the tab a `<webview>` is attaching inside, from the tab's own top frame, never from anything the page sent.
 * As for a broker call: a document whose origin is not the one its address names (a sandboxed upload) is no app.
 */
function embedderOrigin (embedder: WebContents): string | null {
  return originFromSenderFrame(embedder.mainFrame)
}

/** How the pages an app or website shows leave the network. */
export interface GuestRoutes {
  /** Whether the traffic of `appOrigin` itself is routed: an app's own route, or the browser's. */
  readonly isRouted: (appOrigin: string) => boolean
  /**
   * The way of the page that shows (`../sessions/page-way.ts`), which its shown pages take; `unknown` when nothing may be shown:
   * its way cannot be told, or it is about to be moved to another. `../route/route-state.ts` has the words.
   */
  readonly wayOf: (embedder: WebContents, appOrigin: string) => PageWay
  /** Resolves once `embedSession` leaves through the profile of `tunnel` (`../route/profile-guests.ts`); until then, and when it rejects, nothing is loaded in it. */
  readonly join: (tunnel: TunnelKind, embedSession: Session) => Promise<void>
  /** The route the front that carries an embed session files its decisions under (`RouteController.askRouteOf`). */
  readonly askRouteOf: AskRouteOf<Session>
}

/** An origin on no route, whose embed session follows the system. */
const NO_ROUTES: GuestRoutes = { isRouted: () => false, wayOf: () => 'own', join: async () => {}, askRouteOf: () => ({ route: undefined }) }

/**
 * The app origin behind an embed partition's session, recorded once in
 * `partitionReady` when the session is first configured. `did-attach-webview`
 * reads it back from the attached guest's OWN `webContents.session` -- never
 * from the embedder's top frame at that later instant, which may have
 * navigated since `will-attach-webview` admitted it -- so a guest is
 * attributed to the app whose grant hardened the partition it actually ended
 * up in, order-independent of every other attach in flight on the same or
 * another tab. See README.md's Design notes for why this holds.
 */
const embedSessionOrigins = new WeakMap<Session, string>()

/** The names each embed session has shown a page at under `"*"` (./embed-guard.ts). */
const shownNames = new WeakMap<Session, Set<string>>()

function shownNamesOf (embedSession: Session): Set<string> {
  let names = shownNames.get(embedSession)
  if (names === undefined) {
    names = new Set()
    shownNames.set(embedSession, names)
  }
  return names
}

/** The embed sessions that leave through a tunnel's profile, where a name is the tunnel's to look up. */
const tunnelled = new WeakSet<Session>()

/**
 * The resolver `guestRequestAllowed` asks, the whole point of A286's check:
 * what the document's host resolves to, judged before the load. Resolving
 * through THIS SPECIFIC session, not `net.resolveHost`/`dns`, is what shares
 * Chromium's host cache with the load `onBeforeRequest` is about to admit
 * or refuse: the same name, asked again moments later to actually connect,
 * answers from that same cache rather than re-querying DNS a second time.
 *
 * While the name relay runs, the guest's connection is made by the relay's
 * listener, which looks the name up through the proxy and not on this
 * computer: the check asks the relay's lookup (a lookup of this computer's
 * own would show the name to its DNS) and judges the addresses the relay
 * dials, answered from the same cache.
 */
function resolveViaSession (embedSession: Session): (host: string, url: string) => Promise<readonly string[]> {
  return async (host, url) => {
    // A name on the integration path is dialled by a front, which judges its addresses: no lookup is made for it here, so the guest is refused.
    refuseIntegrationHost(host)
    // A name under a found domain is looked up by its carrier alone, which the check of a "*" grant is not: no lookup is made for it here either.
    if (isFoundName(host)) throw new Error(FOUND_NAME_REFUSED)
    const relay = relayLookup()
    if (relay !== undefined) return await relay(host, url)
    const resolved = await embedSession.resolveHost(host)
    return resolved.endpoints.map((endpoint) => endpoint.address)
  }
}

/** Whether what `embedSession` loads is resolved and carried by a tunnel. */
function sessionRouted (embedSession: Session, appOrigin: string, routes: GuestRoutes): boolean {
  return tunnelled.has(embedSession) || routes.isRouted(appOrigin)
}

/** Tells the app showing guest `guestId` of a window its page asked for or a download it started. */
interface AppNotifier {
  popup: (guestId: number, detail: EmbedPopup) => void
  download: (guestId: number, detail: EmbedDownload) => void
}

/**
 * Wires one embed partition's session, once per process: every download
 * cancelled (the app is told, and no byte is kept), and every document
 * request judged against the app's LIVE grant, read fresh per request so a
 * revoke or a narrowed re-consent reaches the next load. The permission
 * gate already covers this session through its own `session-created`
 * listener, except for devices: its device handler answers from the origin
 * alone, so a shown page at the app's origin would be given a device a tab was.
 */
function configureEmbedSession (embedSession: Session, appOrigin: string, tunnel: TunnelKind | undefined, broker: Broker, notify: AppNotifier, routes: GuestRoutes, foundNameFence: FoundNameFence): void {
  const { askRouteOf } = routes
  // Joined now, so that the first page's web contents already has the profile's policy; tried again by each request while it fails.
  let joined = tunnel === undefined ? undefined : routes.join(tunnel, embedSession)
  joined?.catch((error: unknown) => { console.error('[embed] a session for shown pages could not take its tunnel:', error) })
  const onItsWay = async (): Promise<void> => {
    if (tunnel === undefined) return
    joined = joined?.catch(async () => { await routes.join(tunnel, embedSession) })
    await joined
  }
  if (tunnel !== undefined) tunnelled.add(embedSession)
  const isRouted = (): boolean => sessionRouted(embedSession, appOrigin, routes)
  embedSession.setDevicePermissionHandler(() => false)
  embedSession.on('will-download', (event, item, guest) => {
    // The item is gone from the next tick once cancelled: read it first.
    const detail = downloadDetail({ urlChain: item.getURLChain(), filename: item.getFilename(), mimeType: item.getMimeType(), totalBytes: item.getTotalBytes() })
    event.preventDefault()
    // A download that names no page has no app to tell.
    if (guest !== undefined && guest !== null) notify.download(guest.id, detail)
  })
  installSharedCookieGuard(embedSession)
  const resolve = resolveViaSession(embedSession)
  // This session's listeners are set here and nowhere else: the web-request owner must not replace them (sessions/README.md).
  reserveWebRequest(embedSession, ['onBeforeRequest', 'onBeforeSendHeaders'])
  embedSession.webRequest.onBeforeRequest((details, callback) => {
    // The gates for Orivon's ports and for the person's own node never run in a session that sets its own listener, so a shown page's request to either is refused here, before anything waits or looks a host up.
    if (refusesOwnPort(details.url) || refusesOwnNode(details.url)) { callback({ cancel: true }); return }
    // This session registers its own listener, which a second one would replace, so it waits here for the network service's
    // settings after a restart (sessions/README.md) and for its own first proxy setting (route/session-hold.ts): before the guard, which looks a named host up.
    // Then until the session leaves through the tunnel of the page that shows it, when it has one.
    // A name under a found domain this session does not carry is cancelled once the session is pointed and before the guard, whatever the grant says.
    holdWhileNetworkServiceRestarts().then(async () => { await holdUntilSessionSet(embedSession) }).then(onItsWay).then(async () => !(await foundNameFence(embedSession, details)) && await guestRequestAllowed(
      details.url,
      details.resourceType,
      broker.embed.originsSync(appOrigin),
      resolve,
      (port) => broker.embed.holdsListenerSync(appOrigin, port),
      isRouted(),
      shownNamesOf(embedSession)
    ))
      // A callback Electron waits on is called exactly once: a rejection
      // refuses, the way every refusal here fails closed.
      .then((allowed) => !allowed, () => true)
      // The same two refusals for a host that is a name, which only a lookup places: after everything that says whether the name may be looked up here.
      .then(async (cancel) => cancel || await nameLeadsToOwnPort(embedSession, details.url) || await nameLeadsToOwnNode(embedSession, details.url))
      // A session that follows the system's proxy would send a name the verifier serves to that proxy; a routed app's session is on a tunnel instead.
      .then(async (cancel) => cancel || (!isRouted() && await refuseWhenProxySees(embedSession, details.url).then(() => false, () => true)))
      .catch(() => true)
      .then(async (cancel) => {
        // The verifier host sleeps when unused: a shown page that names one of its hosts waits for it to listen.
        if (!cancel) await holdForVerifier(details.url).catch(() => {})
        callback({ cancel })
      }).catch((error: unknown) => { console.error('[embed] answering a guest request failed:', error) })
  })
  // A shown page reaches the verifier (a `.eth` name, an `ipfs://` address)
  // the same ordinary way any tab does -- unlike an installed app's own
  // partition, nothing here intercepts `https` with a `protocol.handle`,
  // so no redirect-status quirk rules this out (main/verifier/README.md).
  // Stamped with the SAME rule `installPartitionStamp` applies to the
  // default session (main/verifier/verifier-subsystem.ts): whatever a page
  // set on its own request is stripped, then replaced with its top-level
  // page's own origin, never trusted from the request itself.
  // Every https request comes here and the integration path is asked for each: it changes while the browser runs, and Electron fixes a filter when it is registered.
  embedSession.webRequest.onBeforeSendHeaders({ urls: ['https://*/*'] }, (details, callback) => {
    const host = new URL(details.url).hostname
    if (!ADDRESSES.onIntegrationPath(host)) { callback({ requestHeaders: details.requestHeaders }); return }
    // The decision is the one this session's own front filed: the name front's or the shared one's on the host's own road, a tunnel profile's on its tunnel, and none for a routed app's front:
    // a host the front answered with an address or for the engine is a third party's server, and carries none of the verifier's marks.
    if (!ADDRESSES.mayCarryVerifierMarks(host, decisionOnSession(NAME_ROUTER, askRouteOf, embedSession, host))) { callback({ requestHeaders: withoutVerifierMarks(details.requestHeaders) }); return }
    let frame: WebFrameMain | null | undefined
    try {
      frame = details.frame
    } catch {
      frame = undefined
    }
    const partition = requestPartition({ url: details.url, resourceType: details.resourceType, topUrl: frame?.top?.url })
    // Every mark a shown page set is dropped before the stamp, so none reaches the verifier unless this stamp set it: the verifier trusts the fetch-read mark, the navigation mark and the
    // fetch partition alone, and a page's own `fetch()` could otherwise forge them. An embed does not follow the person's choice of where a site loads from, whose marks go with the rest.
    callback({ requestHeaders: stampForVerifier(withoutVerifierMarks(withoutCookieHeader(details.requestHeaders)), details.url, partition) })
  })
}

/** Installs the host: `will-attach-webview` and `did-attach-webview` on every WebContents from now on. */
export function installEmbedHost (broker: Broker, preloadPath = join(import.meta.dirname, '../preload/embed.js'), routes: GuestRoutes = NO_ROUTES, foundNameFence: FoundNameFence = REFUSES_EVERY_FOUND_NAME): EmbedHost {
  const owners = new Map<number, string>()
  const guests = new Map<number, WebContents>()
  /** Guest id -> the page that holds its `<webview>`, where a notice for the guest is sent, and how many more this second. */
  const embedders = new Map<number, { readonly page: WebContents, readonly allow: () => boolean }>()
  const configured = new Set<string>()
  /** The person's input in each app tab, which an app cannot make up: it sends input only to the pages it shows. */
  const input = new TabInteraction<WebContents>()

  function mayPaste (guestId: number): boolean {
    const page = embedders.get(guestId)?.page
    if (page === undefined) return false
    const { at, consumed } = input.read(page)
    if (at === null || consumed || Date.now() - at > PASTE_AFTER_INPUT_MS) return false
    input.consume(page)
    return true
  }

  function sendToApp (guestId: number, name: 'orivon-popup' | 'orivon-download', detail: EmbedPopup | EmbedDownload): void {
    const embedder = embedders.get(guestId)
    if (embedder === undefined || embedder.page.isDestroyed()) return
    // Only the app's own document is told: the page holding the element may have committed another origin since.
    if (embedderOrigin(embedder.page) !== owners.get(guestId) || !embedder.allow()) return
    try {
      embedder.page.mainFrame.send(EMBED_EVENT_CHANNEL, guestId, name, detail)
    } catch {
      // The page's main frame went away between the check and the send: nobody is left to tell.
    }
  }
  const notify: AppNotifier = {
    popup: (guestId, detail) => { sendToApp(guestId, 'orivon-popup', detail) },
    download: (guestId, detail) => { sendToApp(guestId, 'orivon-download', detail) }
  }

  function partitionReady (appOrigin: string, tunnel: TunnelKind | undefined): string {
    const partition = embedPartitionFor(appOrigin, tunnel)
    if (!configured.has(partition)) {
      configured.add(partition)
      const embedSession = electronSession.fromPartition(partition)
      embedSessionOrigins.set(embedSession, appOrigin)
      configureEmbedSession(embedSession, appOrigin, tunnel, broker, notify, routes, foundNameFence)
    }
    return partition
  }

  function adoptGuest (appOrigin: string, guest: WebContents, embedder: WebContents): void {
    let registered: { readonly release: () => void }
    try {
      registered = broker.embed.attach(appOrigin, () => { if (!guest.isDestroyed()) guest.close() })
    } catch (error) {
      console.error(`[orivon][embed ${appOrigin}] a page it tried to show was refused:`, error)
      if (!guest.isDestroyed()) guest.close()
      return
    }
    owners.set(guest.id, appOrigin)
    guests.set(guest.id, guest)
    embedders.set(guest.id, { page: embedder, allow: createNoticeBudget() })
    // A shown page opens no windows: what it asked for reaches the app as an
    // event on the element, and the app decides.
    guest.setWindowOpenHandler((details) => {
      notify.popup(guest.id, popupDetail(details))
      return { action: 'deny' }
    })
    // The shown page's alert, confirm and prompt are asked in the app's own tab, headed with the shown page's origin.
    watchPageDialogs(guest, () => !guest.isDestroyed(), undefined, () => embedder)
    // A service worker answers a navigation with no request the session sees, so what committed is judged again. A response
    // code means a document from a server or a worker, never an error page or one that reaches nowhere.
    guest.on('did-frame-navigate', (_navigation, url, httpResponseCode) => {
      if (httpResponseCode <= 0 || guest.isDestroyed()) return
      const held = (port: number): boolean => broker.embed.holdsListenerSync(appOrigin, port)
      if (!committedDocumentAllowed(url, broker.embed.originsSync(appOrigin), held, shownNamesOf(guest.session))) guest.close()
    })
    guest.once('destroyed', () => {
      owners.delete(guest.id)
      guests.delete(guest.id)
      embedders.delete(guest.id)
      registered.release()
    })
  }

  // A page shown from a listener the app has since closed would keep same-origin
  // access to whatever binds the port next, so it is closed the way a revoked grant
  // closes it (ADR-0047). Every frame is judged: a local page may sit in a subframe.
  broker.embed.onListenerClosed((appOrigin, port) => {
    const patterns = broker.embed.originsSync(appOrigin)
    if (patterns === undefined) return
    for (const [id, guest] of [...guests]) {
      if (owners.get(id) !== appOrigin || guest.isDestroyed()) continue
      try {
        // Each frame's origin too: a page that moved to about:blank keeps the origin of the page that sent it there.
        if (showsLocalPageOn(guest.mainFrame.framesInSubtree.flatMap((frame) => [frame.url, frame.origin ?? '']), patterns, port)) guest.close()
      } catch {
        // A frame went away while it was read: it is on its way out anyway.
      }
    }
  })

  /** The gate a document load passes, asked for the base a `data:` load would take. */
  async function baseAllowed (guest: WebContents, baseUrl: string): Promise<boolean> {
    const appOrigin = owners.get(guest.id)
    if (appOrigin === undefined) return false
    return await guestRequestAllowed(baseUrl, 'mainFrame', broker.embed.originsSync(appOrigin), resolveViaSession(guest.session),
      (port) => broker.embed.holdsListenerSync(appOrigin, port), sessionRouted(guest.session, appOrigin, routes), shownNamesOf(guest.session))
  }

  app.on('web-contents-created', (_event, contents) => {
    // Denies from the moment a guest exists: `disablePopups` is off (embed-guard.ts), so a
    // window asked for before `did-attach-webview` would otherwise open under Electron's default.
    if (contents.getType() === 'webview') {
      contents.setWindowOpenHandler(() => ({ action: 'deny' }))
      // Before the element can call one.
      restrictGuest(contents, { baseAllowed: async (baseUrl) => await baseAllowed(contents, baseUrl), mayPaste: () => mayPaste(contents.id) })
    }
    contents.on('will-attach-webview', (event, webPreferences, params) => {
      const appOrigin = embedderOrigin(contents)
      const way = appOrigin === null || broker.embed.originsSync(appOrigin) === undefined ? 'unknown' : routes.wayOf(contents, appOrigin)
      if (appOrigin === null || way === 'unknown') {
        event.preventDefault()
        return
      }
      input.watch(contents)
      hardenGuest(webPreferences, params, { preloadPath, partition: partitionReady(appOrigin, way === 'own' ? undefined : way), devTools: devModeEnabled() })
    })
    contents.on('did-attach-webview', (_attachEvent, guest) => {
      const appOrigin = embedSessionOrigins.get(guest.session)
      if (appOrigin === undefined) {
        if (!guest.isDestroyed()) guest.close()
        return
      }
      adoptGuest(appOrigin, guest, contents)
    })
  })

  return { ownerOf: (webContentsId) => owners.get(webContentsId) }
}
