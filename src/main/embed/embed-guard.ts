// The decisions behind a `<webview>` attaching inside an app tab
// (ADR-0039), with no `electron` import so they run under plain vitest:
// what the guest's webPreferences and attributes become whatever the app
// wrote, which partition its pages live in, and whether a document request
// inside it may proceed. ./embed-host.ts wires these to Electron.

import type { WebPreferences } from 'electron'
import { hashedPartitionName } from '../../broker/grants/origin-hash.js'
import { classifyAddress, isPublicUnicast } from '../../broker/policy/address.js'
import { principalKind } from '../../broker/policy/principal.js'
import { embedAdmissionKind, embedDocumentAllowed } from '../../broker/policy/embed-origin.js'
import type { Pattern } from '../../contracts/index.js'
import type { TunnelKind } from '../route/route-state.js'

/**
 * The one session every page `appOrigin` shows runs in: `persist:`, so a
 * shown site keeps the person signed in across restarts, and hashed like
 * the app's own partition (`origin-hash.ts`'s `partitionFor`) but under a
 * different prefix, so it can never coincide with it.
 *
 * One for each tunnel a website shows pages through, as the website itself
 * has a profile for each: a session leaves by one way, and what a shown
 * site stored on one way would tie it to the other.
 *
 * What an integration shows in its package's page is kept in memory alone, until Orivon quits: Chromium writes a page's
 * storage to the disk as it stands, `sessionStorage` too, and an integration keeps what must last in its own seal.
 */
export function embedPartitionFor (appOrigin: string, tunnel?: TunnelKind): string {
  // Hashed with the origin: a tunnel's key is long, and the folder's name must stay as short as any other's.
  const kept = hashedPartitionName('embed', tunnel === undefined ? appOrigin : `${appOrigin} ${tunnel}`)
  return principalKind(appOrigin) === 'integration' ? kept.slice('persist:'.length) : kept
}

/** The `<webview>` attributes an app may set that the shell overrides or drops. */
const DROPPED_PARAMS = ['nodeintegration', 'nodeintegrationinsubframes', 'disablewebsecurity', 'enableblinkfeatures', 'plugins', 'allowpopups', 'webpreferences'] as const

export interface GuestSettings {
  /** The shell's own guest preload, `out/preload/embed.js`. */
  readonly preloadPath: string
  readonly partition: string
  /** Developer mode only: the guest's DevTools. */
  readonly devTools: boolean
}

/**
 * Rewrites, in place, what a `<webview>` asked for into what it gets. Every
 * field an app could use to widen the guest's power is set or deleted here
 * rather than checked and refused: refusing would destroy the guest with no
 * event the app can act on, while rewriting keeps every attach working with
 * the security properties holding whatever the app wrote (ADR-0039).
 */
export function hardenGuest (webPreferences: WebPreferences, params: Record<string, string>, settings: GuestSettings): void {
  webPreferences.preload = settings.preloadPath
  webPreferences.partition = settings.partition
  webPreferences.contextIsolation = true
  webPreferences.sandbox = true
  webPreferences.nodeIntegration = false
  webPreferences.nodeIntegrationInWorker = false
  webPreferences.nodeIntegrationInSubFrames = false
  webPreferences.webSecurity = true
  webPreferences.allowRunningInsecureContent = false
  webPreferences.webviewTag = false
  webPreferences.plugins = false
  webPreferences.devTools = settings.devTools
  // Chromium never reports a popup while this is true, and the element sets
  // it from its own `allowpopups` attribute, which the app need not have
  // written. The window-open handler ./embed-host.ts installs denies every
  // window, so allowing the report opens nothing; it is how the app hears of it.
  ;(webPreferences as WebPreferences & { disablePopups?: boolean }).disablePopups = false
  delete webPreferences.additionalArguments
  delete webPreferences.enableBlinkFeatures
  delete webPreferences.session
  for (const name of DROPPED_PARAMS) delete params[name]
  params.partition = settings.partition
  params.preload = settings.preloadPath
}

/** Request types that load a document, the ones the grant judges. `object` is what an `<object>` or `<embed>` loads, which may be a page. */
const DOCUMENT_TYPES: ReadonlySet<string> = new Set(['mainFrame', 'subFrame', 'object'])

/** A local pattern reaches only a listener the embedding app itself holds; anything that cannot be answered refuses. */
function localListenerHeld (listenerHeld: (port: number) => boolean, port: number): boolean {
  try {
    return listenerHeld(port)
  } catch {
    return false
  }
}

/** A socket to a host is held to what a page there would be. */
function asPageUrl (url: string): string {
  return url.startsWith('ws:') || url.startsWith('wss:') ? `http${url.slice(2)}` : url
}

/** The host of a `"*"`-admitted name, whose address is judged: not an address literal, which the pure gate already judged. */
function namedByWildcard (admission: ReturnType<typeof embedAdmissionKind>): string | undefined {
  return admission.kind === 'wildcard' && classifyAddress(admission.hostname) === 'unparseable' ? admission.hostname : undefined
}

/** Whether every address `host` answers with is public; a lookup that fails says no. */
async function answersPublicly (host: string, url: string, resolve: (host: string, url: string) => Promise<readonly string[]>): Promise<boolean> {
  try {
    const addresses = await resolve(host, url)
    return addresses.length > 0 && addresses.every(isPublicUnicast)
  } catch {
    return false
  }
}

/**
 * Whether a request inside a shown page may proceed under `patterns`. A
 * subresource may: the grant names which sites the app shows, and what those
 * sites load is their own business. The exception is a local pattern's host
 * and port, which every request reaches only while the app holds the listener:
 * a page can be shown with no request of its own (a service worker's answer),
 * and whatever binds the port next would answer it as its own origin. A
 * document load (top frame, subframe, `<object>` or `<embed>`) must pass the grant, and with no live
 * grant nothing loads. `shown` holds the names a page was shown at under `"*"`:
 * every later request to one is held to a public address as its document was,
 * or an answer changed after the load would hand the page a private server as
 * its own origin.
 *
 * No cancellable Electron webRequest event carries the address a document
 * load actually connects to, so a `"*"`-admitted NAME is checked first,
 * through `resolve`, which ./embed-host.ts injects: the guest session's own
 * `Session.resolveHost`, sharing Chromium's host cache with the load that
 * follows, or, while the name relay runs, the relay's lookup, whose answers
 * the relay's listener dials.
 *
 * `embedAdmissionKind`'s pure hostname gate (`reachableByWildcard`) stays
 * the FIRST gate: a `localhost` name or a non-public address literal named
 * IN THE URL is refused with no lookup, exactly as before. What this adds
 * is for the case that gate cannot see -- a name that only resolves to a
 * private/loopback address once asked: an EXACT origin match never
 * resolves at all (ADR-0039 lets a named origin be private); a `"*"` match
 * whose host is already an address literal (`classifyAddress` parses it)
 * needs no lookup either, since `reachableByWildcard` already proved it
 * public; only a `"*"` match whose host is a genuine NAME is resolved, and
 * refused unless `resolve` returns at least one address and every one of
 * them is public unicast. `resolve` throwing refuses, same as everything
 * else here: fail closed. For a routed app (`routed`) a NAME is not resolved here at all: its proxy resolves it,
 * and what a name that points into the local network reaches is the proxy's decision. A local pattern's document (ADR-0047) proceeds
 * only while `listenerHeld` says the embedding app holds that port, with no
 * name resolved: a `localhost` name never leaves this computer. The residual this cannot close -- a TTL-0 name
 * that answers differently between this check and the connection -- is
 * A286, the same class A196 already accepts for `connectSecure`.
 */
export async function guestRequestAllowed (
  url: string,
  resourceType: string,
  patterns: readonly Pattern[] | undefined,
  resolve: (host: string, url: string) => Promise<readonly string[]>,
  listenerHeld: (port: number) => boolean = () => false,
  routed = false,
  shown?: Set<string>
): Promise<boolean> {
  if (patterns === undefined) return false
  const admission = embedAdmissionKind(asPageUrl(url), patterns)
  if (admission.kind === 'local') return localListenerHeld(listenerHeld, admission.port)
  const name = namedByWildcard(admission)
  // A routed app's names are resolved by its proxy: looking one up here would be a lookup from this machine.
  if (!DOCUMENT_TYPES.has(resourceType)) return routed || name === undefined || shown?.has(name) !== true || await answersPublicly(name, url, resolve)
  if (admission.kind === 'refused') return false
  if (name === undefined) return true
  shown?.add(name)
  return routed || await answersPublicly(name, url, resolve)
}

/**
 * Whether a document a shown page's frame committed, from a server or a
 * service worker, is one the gate would have let load. No name is looked up.
 */
export function committedDocumentAllowed (url: string, patterns: readonly Pattern[] | undefined, listenerHeld: (port: number) => boolean, shown?: Set<string>): boolean {
  if (patterns === undefined) return false
  const admission = embedAdmissionKind(url, patterns)
  if (admission.kind === 'local') return localListenerHeld(listenerHeld, admission.port)
  const name = namedByWildcard(admission)
  if (name !== undefined) shown?.add(name)
  return admission.kind !== 'refused'
}

/**
 * Whether any of `frameUrls` (the address and the origin of a shown page's top
 * frame and of every frame inside it) is a document under one of `patterns`' local patterns on `port`: a
 * page whose server was the listener the app held there. An exact origin the
 * manifest names is not one, since the person granted it by address.
 */
export function showsLocalPageOn (frameUrls: readonly string[], patterns: readonly Pattern[], port: number): boolean {
  return frameUrls.some((url) => {
    const admission = embedAdmissionKind(url, patterns)
    return admission.kind === 'local' && admission.port === port
  })
}
