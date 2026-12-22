// How a domain is found: a tab that leaves by the person's own proxy or by a tunnel integration opens a name, the site answers, and the top-level domain of that name
// is recorded as one the proxy resolves (`tunnel-domains-service.ts`). Discovery only watches: it never tries a name, retries a load or sends anything anywhere, so a
// tab goes where its own route sends it and nothing else. Electron-free; `found-discovery-subsystem.ts` hands it the answers.
//
// What counts is a site's answer to the main frame of a page that was loaded, as the session saw it. A refusal the front makes itself (the proxy did not know the name, no
// proxy is set) is also an HTTP answer to a plain http page, and says nothing of the name: it carries the front's mark (`FRONT_ANSWER_HEADER`) and is left out, as is
// an answer from the cache, which no proxy gave now. Everything else about the domain (the root zone, the reserved names, a protocol or a name resolver that answers it,
// a record that holds it, a full record) is decided by the record itself, so the two never disagree.

import { namespaceOf } from '../../protocols/found-domains.js'
import type { FoundCarrier } from '../../protocols/found-domains.js'
import { topLevelDomainOf } from '../../protocols/name-router.js'
import { FRONT_ANSWER_HEADER } from './front.js'
import type { FoundDomainsService } from './tunnel-domains-service.js'
import type { TunnelKind } from './route-state.js'

/** A main frame's answer started, as a session reports it. */
export interface StartedLoad {
  readonly url: string
  /** Electron's resource type: only `mainFrame` is a page the person opened. */
  readonly resourceType: string
  readonly fromCache: boolean
  readonly headers: Readonly<Record<string, unknown>> | undefined
}

/** How a session sends (`RouteController.tunnelOf`). */
export type Leaving = TunnelKind | 'held' | undefined

const answeredByFront = (headers: StartedLoad['headers']): boolean =>
  headers !== undefined && Object.keys(headers).some((name) => name.toLowerCase() === FRONT_ANSWER_HEADER)

/**
 * The domain (`.tunnelled`) the page `load` is a name under, when its answer is a site's: a main frame at an http or https address, the answer neither from the cache nor
 * the front's own. An address, a single label and a name that is no domain's give none.
 */
export function domainOfLoad (load: StartedLoad): string | undefined {
  if (load.resourceType !== 'mainFrame' || load.fromCache || answeredByFront(load.headers)) return undefined
  let host: string
  try {
    const url = new URL(load.url)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
    host = url.hostname
  } catch {
    return undefined
  }
  const domain = topLevelDomainOf(host)
  return domain === undefined ? undefined : namespaceOf(domain)
}

/** Who resolved a name a session carried: the person's proxy for a session on it, the integration that supplies its tunnel for one on that, nobody for any other. */
export function carrierOf (via: Leaving, proxy: FoundCarrier | undefined, tunnelPrincipal: string | undefined): FoundCarrier | undefined {
  if (via === 'socks5') return proxy
  return via !== undefined && via !== 'held' && via !== 'nym' && tunnelPrincipal !== undefined ? { kind: 'integration', principal: tunnelPrincipal } : undefined
}

export interface FoundDiscoveryDeps {
  /** The record of found domains, once it has started. */
  readonly service: () => Pick<FoundDomainsService, 'record' | 'proxyCarrier'> | undefined
  readonly tunnelOf: (target: object) => Leaving
  /** The integration that supplies the tunnel `via`, or undefined. */
  readonly tunnelPrincipal: (via: TunnelKind) => string | undefined
  readonly log?: (message: string) => void
}

export interface FoundDiscovery {
  /** A main frame's answer started in `target`. */
  noticed: (target: object, load: StartedLoad) => void
}

export function createFoundDiscovery (deps: FoundDiscoveryDeps): FoundDiscovery {
  const log = deps.log ?? ((message: string) => { console.info(message) })
  /** A record that is full says so once, so a person who wonders why a proxy's domain is not listed can read why. */
  let saidFull = false
  return {
    noticed: (target, load) => {
      const domain = domainOfLoad(load)
      if (domain === undefined) return
      const service = deps.service()
      if (service === undefined) return
      const via = deps.tunnelOf(target)
      const carrier = carrierOf(via, service.proxyCarrier(), via === undefined || via === 'held' ? undefined : deps.tunnelPrincipal(via))
      if (carrier === undefined) return
      const recorded = service.record(domain, carrier)
      if (!recorded.ok && recorded.reason === 'full' && !saidFull) {
        saidFull = true
        log(`[route] a domain ${carrier.kind === 'socks5' ? 'the proxy' : 'a tunnel integration'} resolves was not recorded: the record of found domains is full`)
      }
    }
  }
}
