// What the site-info popover shows about a verifier-served origin: where its content came from,
// whether DDOC holds, and how its name led there. The subsystem passes in the host's supervisor,
// the routes and the light client's summary, each as a getter.

import type { PinRecord } from '../../broker/policy/pin.js'
import { servedByVerifier } from '../../loader/fetch/verifier-origin.js'
import type { InstalledRows } from '../../protocols/resolution/load-order.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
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
import { chooseNameEvidence } from './name-evidence.js'
import type { NameEvidence } from './name-evidence.js'
import { nodeEndpointNames } from './node-endpoints.js'
import { protocolNameEvidence } from './protocol-evidence.js'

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
  /** Where a protocol origin's content came from and whether DDOC holds, as a tab showing that origin sees it; null when it is not mounted there or the host is down. */
  readonly siteProvenance: (origin: string, route?: { readonly route?: TunnelRoute }) => Promise<SiteProvenance | null>
  /** How a `.eth` name or an address led to the content this tab shows; undefined for any other origin. */
  readonly verifierNameEvidence: (origin: string, pin: PinRecord | null, servedFromCache: boolean, webContentsId?: number) => Promise<NameEvidence | undefined>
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
  /** The scope a site serves the claimed scheme of `host` in on the fly, when one does: the page is mounted under it, so a read of that mount names it. */
  const scopeOf = (host: string): { readonly scope?: string } => {
    const page = claimedPageOf(host)
    const token = page?.claim.onlyFrom === undefined ? undefined : protocolScopes.claimOf(page.claim.scheme)?.token
    return token === undefined ? {} : { scope: token }
  }
  const siteProvenance = async (origin: string, route = routeOf(origin)): Promise<SiteProvenance | null> => {
    const supervisor = inputs.supervisor()
    if (supervisor === undefined) return null
    try {
      const host = new URL(origin).hostname
      return await supervisor.request({ kind: 'provenance', host, partition: origin, ...route, ...inputs.choiceOf(origin), ...scopeOf(host) })
    } catch {
      return null
    }
  }
  const verifierNameEvidence = async (origin: string, pin: PinRecord | null, servedFromCache: boolean, webContentsId?: number): Promise<NameEvidence | undefined> => {
    if (!servedByVerifier(origin)) return undefined
    const route = routeOf(origin, webContentsId)
    const { provenance: live, kept } = lastProvenance.resolve(`${origin} ${route.route ?? ''}`, await siteProvenance(origin, route))
    const hostname = new URL(origin).hostname
    const page = claimedPageOf(hostname)
    if (page !== undefined && live !== null && pin === null) return protocolNameEvidence(live, { scheme: page.claim.scheme, name: page.name, integration: live.source?.name ?? page.claim.by.name }, Date.now(), kept)
    const address = BUILTIN_ADDRESSES.servedName(hostname)?.namespace.endsWith(':') === true
    // An address needs no light client, so its state would explain nothing.
    const unanswered = address ? 'The verifier has not loaded it in this tab yet.' : inputs.summary()
    return chooseNameEvidence(pin?.content, servedFromCache, live, unanswered, Date.now(), address, nodeEndpointNames(), kept, inputs.installedRows?.())
  }
  const loadRouteOf = (origin: string, webContentsId: number): FetchRoute => routeOf(origin, webContentsId).route ?? 'direct'
  return { profileOf, routeOf, loadRouteOf, barredOf, siteProvenance, verifierNameEvidence }
}
