// The mounts of every route: a direct set of sites and one for each tunnel, each name proved and read through its own route.

import type { FetchRoute, LoadChoice, TunnelRoute } from '../protocol.js'
import type { LoadProgress } from '../../resolution/progress.js'
import { NO_CHOICE } from './load-choice-of.js'
import type { FixedLoad, FixedSites, ServedSites, SiteLane, SiteRecord, Sites } from './sites.js'

/**
 * One `Sites` for each route, so a name a website in a tunnel's profile mounted is proved and read through that tunnel and is
 * never the record a direct website is served from, nor one the other tunnel's websites are served from. A tunnel's `Sites` is
 * made at the first request that names it.
 */
export class RoutedSites implements ServedSites, FixedSites {
  private readonly tunnels = new Map<TunnelRoute, Sites>()

  constructor (private readonly direct: Sites, private readonly tunnel: (route: TunnelRoute) => Sites) {}

  private for (route: FetchRoute | undefined): Sites {
    if (route === undefined || route === 'direct') return this.direct
    let sites = this.tunnels.get(route)
    if (sites === undefined) {
      sites = this.tunnel(route)
      this.tunnels.set(route, sites)
    }
    return sites
  }

  async get (host: string, partition: string | undefined, route?: FetchRoute, retry = false, fresh: boolean | 'app' = false, choice: LoadChoice = NO_CHOICE, lane?: SiteLane, signal?: AbortSignal, unspaced = false): Promise<SiteRecord> {
    return await this.for(route).get(host, partition, retry, fresh, choice, undefined, lane, signal, unspaced)
  }

  async latest (host: string, partition: string | undefined, route?: FetchRoute, retry = false, choice: LoadChoice = NO_CHOICE, lane?: SiteLane, unspaced = false): Promise<SiteRecord> {
    return await this.for(route).latest(host, partition, retry, choice, lane, unspaced)
  }

  async proveNow (host: string, partition: string, route?: FetchRoute, choice: LoadChoice = NO_CHOICE): Promise<SiteRecord> {
    return await this.for(route).proveNow(host, partition, choice)
  }

  async getRecords (label: string, load: FixedLoad, partition: string, route?: FetchRoute, signal?: AbortSignal): Promise<SiteRecord> {
    return await this.for(route).getRecords(label, load, partition, signal)
  }

  async current (host: string, partition: string, route?: FetchRoute, choice: LoadChoice = NO_CHOICE): Promise<SiteRecord | undefined> {
    return await this.for(route).current(host, partition, choice)
  }

  documentLoad (host: string, partition: string, route?: FetchRoute): LoadProgress | undefined {
    return this.for(route).documentLoad(host, partition)
  }

  async held (host: string, partition: string, route: FetchRoute | undefined, root: string, version?: string): Promise<SiteRecord | undefined> {
    return await this.for(route).held(host, partition, root, version)
  }
}
