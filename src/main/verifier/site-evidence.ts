// What the site-info popover shows about a verifier-served origin: where its content came from,
// whether DDOC holds, and how its name led there. The subsystem passes in the host's supervisor,
// the routes and the light client's summary, each as a getter.

import type { PinRecord } from '../../broker/policy/pin.js'
import { servedByVerifier } from '../../loader/fetch/verifier-origin.js'
import type { InstalledRows } from '../../protocols/resolution/load-order.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import type { HostLoadChoice, SiteProvenance, TunnelRoute } from '../../protocols/verifier-host/protocol.js'
import type { RouteService } from '../route/route-service.js'
import type { HostSupervisor } from './host-supervisor.js'
import { ipfsNodeEndpoint } from './ipfs-node-subsystem.js'
import { lastProvenance } from './kept-provenance.js'
import { chooseNameEvidence } from './name-evidence.js'
import type { NameEvidence } from './name-evidence.js'
import { swarmNodeEndpoint } from './swarm-node-subsystem.js'
import { ethTestSeam } from './test-seam.js'

/** What the evidence reads from the subsystem. */
export interface SiteEvidenceInputs {
  readonly supervisor: () => HostSupervisor | undefined
  readonly routesOf: () => RouteService | undefined
  /** What the person chose for the site at `origin` about where it loads from: the mount that is asked about is the one made under it. */
  readonly choiceOf: (origin: string) => HostLoadChoice
  /** The light client's state in words. */
  readonly summary: () => string
  /** What every row an installed integration brought is called, so a page's source can be named when one of them loaded it. */
  readonly installedRows?: () => InstalledRows
}

export interface SiteEvidence {
  readonly routeOf: (origin: string) => { readonly route?: TunnelRoute }
  /** Where a protocol origin's content came from and whether DDOC holds, as a tab showing that origin sees it; null when it is not mounted there or the host is down. */
  readonly siteProvenance: (origin: string, route?: { readonly route?: TunnelRoute }) => Promise<SiteProvenance | null>
  /** How a `.eth` name or an address led to the content this tab shows; undefined for any other origin. */
  readonly verifierNameEvidence: (origin: string, pin: PinRecord | null, servedFromCache: boolean) => Promise<NameEvidence | undefined>
}

/** The nodes' own endpoints, by the name the popover gives them: only an ordinary build runs them (a test build's endpoints are fixtures and keep their own address). */
function nodeEndpointNames (): Readonly<Record<string, string>> {
  if (ethTestSeam() !== undefined) return {}
  return { [ipfsNodeEndpoint()]: "Orivon's IPFS node", [swarmNodeEndpoint()]: "Orivon's Swarm node" }
}

export function createSiteEvidence (inputs: SiteEvidenceInputs): SiteEvidence {
  /** The tunnel of the profile the website at `origin` lives in, if any: its name is then proved, and its files read, only through that tunnel. */
  const routeOf = (origin: string): { readonly route?: TunnelRoute } => {
    const profile = inputs.routesOf()?.hub.profileFor(origin) ?? 'direct'
    return profile === 'direct' ? {} : { route: profile }
  }
  const siteProvenance = async (origin: string, route = routeOf(origin)): Promise<SiteProvenance | null> => {
    const supervisor = inputs.supervisor()
    if (supervisor === undefined) return null
    try {
      return await supervisor.request({ kind: 'provenance', host: new URL(origin).hostname, partition: origin, ...route, ...inputs.choiceOf(origin) })
    } catch {
      return null
    }
  }
  const verifierNameEvidence = async (origin: string, pin: PinRecord | null, servedFromCache: boolean): Promise<NameEvidence | undefined> => {
    if (!servedByVerifier(origin)) return undefined
    const route = routeOf(origin)
    const { provenance: live, kept } = lastProvenance.resolve(`${origin} ${route.route ?? ''}`, await siteProvenance(origin, route))
    const address = BUILTIN_ADDRESSES.servedName(new URL(origin).hostname)?.namespace.endsWith(':') === true
    // An address needs no light client, so its state would explain nothing.
    const unanswered = address ? 'The verifier has not loaded it in this tab yet.' : inputs.summary()
    return chooseNameEvidence(pin?.content, servedFromCache, live, unanswered, Date.now(), address, nodeEndpointNames(), kept, inputs.installedRows?.())
  }
  return { routeOf, siteProvenance, verifierNameEvidence }
}
