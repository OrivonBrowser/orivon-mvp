import type { Broker, CreateBrokerOptions } from '../broker-contracts.js'
import { isolationKeyFromUrl } from '../policy/origin.js'
import { proxyProbeUrl } from '../policy/proxy-guard.js'

/** `Broker.app.reachBypassesProxy`: the question `orivon.net` asks before an unrouted dial, put to the loader's reach path. */
export function createReachProxyCheck (deps: Pick<CreateBrokerOptions, 'routeFor' | 'proxyConfigured'>): Broker['app']['reachBypassesProxy'] {
  return async (origin, host, port, way) => {
    const key = isolationKeyFromUrl(origin) ?? origin
    if (deps.routeFor?.(key, way) !== undefined) return false
    const url = proxyProbeUrl(host, port)
    // A host no URL can honestly name is not reached; the caller refuses it as it does a proxied one.
    if (url === null) return true
    return await deps.proxyConfigured(url)
  }
}
