// What the verifier host is told about the network when it starts: which gateways and which CCIP-Read hosts have no proxy
// in front of them (the only ones its direct routes may dial around a proxy), and, while the whole browser is on the tunnel,
// the front it fetches through. Read once per start, so the host restarts when any of it changes.
import { app } from 'electron'
import { proxySignIns } from '../auth/proxy-sign-in-state.js'
import { ownRequestsTunnelled } from '../route/own-requests.js'
import type { RouteService } from '../route/route-service.js'
import { NYM_PROFILE_ORIGIN, PROXY_PROFILE_ORIGIN, SHARED_ORIGIN } from '../route/route-hub.js'
import type { HostConfig, TunnelRoute } from '../../protocols/verifier-host/protocol.js'
import { answersFront, unproxiedGateways } from './proxy-check.js'
import { RefusedToStart } from './process-supervisor.js'

/** Empty under the test seam: a hermetic run has no real gateways to check
 * a proxy against, and the fallback would only ever add noise there. */
export async function unproxiedGatewaysFor (gateways: readonly string[], seamActive: boolean): Promise<string[]> {
  if (seamActive) return []
  return await unproxiedGateways(gateways, async (url) => await app.resolveProxy(url))
}

/**
 * Whether the default session may dial a CCIP-Read gateway directly at all, asked of a generic https URL: the gateway is a
 * name's own resolver contract's choice, not known when the host starts. Each host is asked about again before it is dialled
 * (`proxyApplies`, through `address-lookup`). `false` (treated as proxied) when the check cannot answer, and under the test
 * seam, as `unproxiedGatewaysFor`.
 */
export async function ccipDirectFor (seamActive: boolean): Promise<boolean> {
  if (seamActive) return false
  const unproxied = await unproxiedGateways(['https://example.com/'], async (url) => await app.resolveProxy(url))
  return unproxied.length > 0
}

/** Whether a proxy applies to `url`; a check that does not answer counts as one. */
export async function proxyApplies (url: string): Promise<boolean> {
  return (await unproxiedGateways([url], async (asked) => await app.resolveProxy(asked))).length === 0
}

/** Whether a proxy applies to any of the light client's servers: a rule can answer for one and not for the address `ccipDirectFor` asks about. */
export async function serversProxied (lightClient: HostConfig['lightClient']): Promise<boolean> {
  if (lightClient === undefined) return false
  const local = new Set(lightClient.localEndpoints ?? [])
  const servers = [...lightClient.executionRpcs, ...(lightClient.logRpcs ?? []), lightClient.consensusRpc, ...(lightClient.consensusFallbackRpcs ?? [])].filter((server) => !local.has(server))
  return (await Promise.all(servers.map(proxyApplies))).includes(true)
}

/** What the host may dial around the proxy setting; nothing through the tunnel or under the test seam (`never`). */
export async function directDials (never: boolean, lightClient: HostConfig['lightClient']): Promise<Pick<HostConfig, 'ccipDirect' | 'serversProxied'>> {
  return { ccipDirect: await ccipDirectFor(never), ...(!never && await serversProxied(lightClient) && { serversProxied: true as const }) }
}

/**
 * The tunnel's front the host fetches through while the whole browser is on the tunnel, once the requests made with no session
 * have been pointed at it (`app.setProxy`, which the host's checks of whether a proxy applies read); undefined otherwise.
 */
export async function tunnelFront (routes: RouteService | undefined): Promise<NonNullable<HostConfig['front']> | undefined> {
  if (routes === undefined) return undefined
  // In either direction: the sessions and the requests made with no session follow the setting before the host reads what applies.
  await routes.controller.settled()
  if (!routes.hub.isRouted(SHARED_ORIGIN)) return undefined
  const front = await routes.hub.front(SHARED_ORIGIN)
  // `app.setProxy` reaches a utility process's requests, which cannot be seen from here but through this answer: a host that would fetch around the tunnel is not started.
  const answer = await app.resolveProxy('https://example.com/')
  if (!answersFront(answer, front.port)) throw new RefusedToStart('the tunnel is on for the whole browser, but the requests the verifier makes were not pointed at it, so the verifier stays off')
  return { port: front.port, username: front.username, password: front.secret }
}

/**
 * The front of each tunnel's profile, which every fetch for a website in that profile goes through (the host's routed fetch), whatever
 * the whole-browser setting says. A tunnel whose front cannot be had is left out: the fetches for its websites then fail, and are never
 * made another way.
 */
export async function tunnelProfileFronts (routes: RouteService | undefined): Promise<NonNullable<HostConfig['profileFronts']>> {
  const fronts: Partial<Record<TunnelRoute, { port: number, username: string, password: string }>> = {}
  if (routes === undefined) return fronts
  for (const [tunnel, origin] of [['nym', NYM_PROFILE_ORIGIN], ['socks5', PROXY_PROFILE_ORIGIN]] as const) {
    try {
      const front = await routes.hub.front(origin)
      fronts[tunnel] = { port: front.port, username: front.username, password: front.secret }
    } catch (error) {
      console.error(`[verifier] the ${tunnel} profile has no front, so its websites' names cannot be read:`, error)
    }
  }
  return fronts
}

/** Whether main answers a proxy that asks the host's own requests for a sign-in: not while the tunnel's front, which the host signs in to itself, carries them. */
export const signInThroughMain = (): boolean => !ownRequestsTunnelled()

/** What a starting host is told of a sign-in the system's proxy still waits for. */
export const proxyAsksNow = (): Pick<HostConfig, 'proxyAsks'> => proxySignIns.asks() ? { proxyAsks: true } : {}
