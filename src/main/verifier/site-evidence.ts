// What the site-info popover shows about a verifier-served origin: where its content came from,
// whether DDOC holds, and how its name led there. The subsystem passes in the host's supervisor,
// the routes and the light client's summary, each as a getter.

import type { PinRecord } from '../../broker/policy/pin.js'
import { servedByVerifier } from '../../loader/fetch/verifier-origin.js'
import type { InstalledRows } from '../../protocols/resolution/load-order.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { integrationLabel } from '../../protocols/scheme-claims.js'
import type { FetchRoute, HostLoadChoice, SiteProvenance, TunnelRoute } from '../../protocols/verifier-host/protocol.js'
import type { RouteService } from '../route/route-service.js'
import { canTunnel } from '../route/site-partition.js'
import type { Profile } from '../route/site-partition.js'
import { allowedTabChoice } from '../route/site-routes.js'
import { profileForTab, tunnelOfChoice } from '../route/tab-tunnel.js'
import type { TabTunnelChoice } from '../route/tab-tunnel.js'
import type { HostSupervisor } from './host-supervisor.js'
import { lastProvenance } from './kept-provenance.js'
import { claimedPageOf } from './claimed-page.js'
import { protocolScopes } from './protocol-scopes-store.js'
import { ethTestSeam } from './test-seam.js'
import type { ServingIntegration } from './document-loads.js'
import { chooseNameEvidence, withoutReadersCheck } from './name-evidence.js'
import type { HeldRowOf, NameEvidence, NodeRowOf, ResolverRowOf } from './name-evidence.js'
import { lentEndpointNames } from './local-nodes.js'
import { protocolNameEvidence, provenanceOfDocument } from './protocol-evidence.js'
import { checkerWordCounts } from './reader-word.js'

/** What the evidence reads from the subsystem. */
export interface SiteEvidenceInputs {
  readonly supervisor: () => HostSupervisor | undefined
  readonly routesOf: () => RouteService | undefined
  /** The choice of a tab that shows, or is loading, the website at `origin` (`tab-tunnel.ts`'s `tabChoiceShowing`): it puts the website in a profile ahead of its own entry, as it does for the page's session. Absent: no tab has one. */
  readonly tabChoiceOf?: (origin: string) => TabTunnelChoice | undefined
  /** The choice of the tab whose page is the web contents `webContentsId` (`tab-tunnel.ts`'s `tabChoiceOfContents`), as its window allows it: a read made for that page follows its own tab, never another tab's. Absent: the lookup by origin alone. */
  readonly tabChoiceOfContents?: (webContentsId: number) => TabTunnelChoice | undefined
  /** What the person chose for the site at `origin` about where it loads from: the mount that is asked about is the one made under it. */
  readonly choiceOf: (origin: string) => HostLoadChoice
  /** The light client's state in words. */
  readonly summary: () => string
  /** What every row an installed integration brought is called, so a page's source can be named when one of them loaded it. */
  readonly installedRows?: () => InstalledRows
  /** The row of the person's name resolvers a mount's handle stands for (`name-resolvers.ts`); without it no handle is a row main holds. */
  readonly nameRowOf?: ResolverRowOf
  /** The registry row of the provider a handle of a resolver's reply stands for (`provider-handles.ts`); without it no handle is a row main holds, and a name read through a provider is held to one nobody rated. */
  readonly nodeRowOf?: NodeRowOf
  /** Whether the name resolver behind a handle of the list (`name-resolvers.ts`) is of a package the build itself carries; without it none is, and a resolver's word is shown as an installed one's. */
  readonly carriedRowOf?: (handle: string) => boolean
  /** The row of the person's name resolvers a pin records as the one that said its name, as they hold it now (`name-resolvers.ts`'s `heldRow`); without it no row is one main holds, and a page kept offline from a resolver's answer is held as one nobody could check. */
  readonly heldRowOf?: HeldRowOf
  /** The integration that served the document the tab `webContentsId` shows at `origin` (`document-loads.ts`), which is not the mount the site holds when the scheme is served by another row by now. Absent: the mount's. */
  readonly documentServedBy?: (webContentsId: number, origin: string) => ServingIntegration | undefined
}

export interface SiteEvidence {
  /** The profile the website at `origin` runs in, as the page's own session has it: its tab's tunnel choice first, else its own entry; undefined for one that follows the default session. */
  readonly profileOf: (origin: string, webContentsId?: number) => Profile | undefined
  /** The route of the profile of `profileOf(origin)`, for the provenance request: the tunnel it is the profile of, none for the direct one. */
  readonly routeOf: (origin: string, webContentsId?: number) => { readonly route?: TunnelRoute }
  /** How the requests of the page at `origin` in the tab `webContentsId` leave, as the host names a route: the tunnel of the profile the page runs in, else `direct`. */
  readonly loadRouteOf: (origin: string, webContentsId: number) => FetchRoute
  /** Whether a tab showing `origin` carries a tunnel choice that cannot carry the page (this computer's own pages): its verifier reads fail, never go direct. */
  readonly barredOf: (origin: string, webContentsId?: number) => boolean
  /**
   * Where a protocol origin's content came from and whether DDOC holds, as a tab showing that origin sees it; null when it is not mounted there or the host is down.
   * `webContentsId` is the tab it is read for, whose scope on a scheme a site serves on the fly is the one the mount is read in; with none, the scheme's live scope.
   */
  readonly siteProvenance: (origin: string, route?: { readonly route?: TunnelRoute }, webContentsId?: number) => Promise<SiteProvenance | null>
  /**
   * How a `.eth` name or an address led to the content this tab shows; undefined for any other origin. `webContentsId` makes the read follow that tab's own tunnel choice;
   * `shownIn` is the tab whose document the evidence is for, read for its scope and for the integration that served its document, and never for a route.
   */
  readonly verifierNameEvidence: (origin: string, pin: PinRecord | null, servedFromCache: boolean, webContentsId?: number, shownIn?: number) => Promise<NameEvidence | undefined>
}

export function createSiteEvidence (inputs: SiteEvidenceInputs): SiteEvidence {
  /** The choice a read for `origin` follows: the tab of the page that asked when a page did, else the first tab with a choice that shows the origin. */
  const choiceFor = (origin: string, webContentsId: number | undefined): TabTunnelChoice | undefined =>
    webContentsId !== undefined && inputs.tabChoiceOfContents !== undefined ? inputs.tabChoiceOfContents(webContentsId) : inputs.tabChoiceOf?.(origin)
  const profileOf = (origin: string, webContentsId?: number): Profile | undefined => profileForTab(choiceFor(origin, webContentsId), origin, inputs.routesOf()?.hub.profileFor(origin))
  /** The tunnel of the profile the website at `origin` lives in, if any: its name is then proved, and its files read, only through that tunnel. */
  const barredOf = (origin: string, webContentsId?: number): boolean => tunnelOfChoice(choiceFor(origin, webContentsId)) !== undefined && !canTunnel(origin)
  const routeOf = (origin: string, webContentsId?: number): { readonly route?: TunnelRoute } => {
    const profile = profileOf(origin, webContentsId) ?? 'direct'
    return profile === 'direct' ? {} : { route: profile }
  }
  /**
   * The scope a site serves the claimed scheme of `host` in on the fly, when the tab is in it: the page is mounted under it, so a read of that mount names it. A tab outside
   * the scope reads no scoped mount; a read for no tab (`tab` undefined) names the scheme's live scope.
   */
  const scopeOf = (host: string, tab: number | undefined): { readonly scope?: string } => {
    const page = claimedPageOf(host)
    if (page?.claim.onlyFrom === undefined) return {}
    const token = tab === undefined ? protocolScopes.claimOf(page.claim.scheme)?.token : protocolScopes.tokenFor({ tab, host, top: undefined, mainFrame: true })
    return token === undefined ? {} : { scope: token }
  }
  const siteProvenance = async (origin: string, route = routeOf(origin), webContentsId?: number): Promise<SiteProvenance | null> => {
    const supervisor = inputs.supervisor()
    if (supervisor === undefined) return null
    try {
      const host = new URL(origin).hostname
      return await supervisor.request({ kind: 'provenance', host, partition: origin, ...route, ...inputs.choiceOf(origin), ...scopeOf(host, webContentsId) })
    } catch {
      return null
    }
  }
  const verifierNameEvidence = async (origin: string, pin: PinRecord | null, servedFromCache: boolean, webContentsId?: number, shownIn?: number): Promise<NameEvidence | undefined> => {
    if (!servedByVerifier(origin)) return undefined
    const route = routeOf(origin, webContentsId)
    const hostname = new URL(origin).hostname
    const tab = shownIn ?? webContentsId
    // What was last proved is kept for the tab's own scope, so a tab outside it is never shown what the scoped tab's mount proved.
    const { provenance: live, kept } = lastProvenance.resolve(`${origin} ${route.route ?? ''} ${scopeOf(hostname, tab).scope ?? ''}`, await siteProvenance(origin, route, tab))
    const page = claimedPageOf(hostname)
    if (page !== undefined && live !== null && pin === null) {
      const document = tab === undefined ? undefined : inputs.documentServedBy?.(tab, origin)
      const mount = provenanceOfDocument(live, document)
      return protocolNameEvidence(mount, { scheme: page.claim.scheme, name: page.name, integration: mount.source?.name ?? integrationLabel(page.claim.by), mountedBy: live.source?.name ?? integrationLabel(page.claim.by) }, Date.now(), kept, await checkerWordCounts(mount, true), inputs.installedRows?.())
    }
    const address = BUILTIN_ADDRESSES.servedName(hostname)?.namespace.endsWith(':') === true
    // An address needs no light client, so its state would explain nothing.
    const unanswered = address ? 'The verifier has not loaded it in this tab yet.' : inputs.summary()
    // The words follow the rating now, asked at each question: a reader whose word does not count checked nothing, for a name's page and for a claimed page that has a pin as for any other, and one rated above Level 1
    // again says it was checked again. A tab's grants are not drawn from this: they are recorded under the word its document loaded under (`loadedUnderOrigin`), which gates nothing on the page shown and only picks which
    // grants a later load nobody checked asks about again, so after a rating moves Site info and a grant can say different things until the tab loads again.
    const counted = live !== null && !await checkerWordCounts(live, true) ? withoutReadersCheck(live) : live
    return chooseNameEvidence(pin?.content, servedFromCache, counted, unanswered, Date.now(), address, lentEndpointNames(ethTestSeam()), kept, inputs.installedRows?.(), inputs.nameRowOf, inputs.nodeRowOf, inputs.carriedRowOf, inputs.heldRowOf)
  }
  const loadRouteOf = (origin: string, webContentsId: number): FetchRoute => routeOf(origin, webContentsId).route ?? 'direct'
  return { profileOf, routeOf, loadRouteOf, barredOf, siteProvenance, verifierNameEvidence }
}
