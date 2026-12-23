// What the verifier host is told about the network when it starts: whether no proxy applies to the hosts its direct routes dial (CCIP-Read hosts and a record's web server, the only ones
// they may dial around a proxy), and, while the whole browser is on the tunnel, the front it fetches through. Read once per start, so the host restarts when any of it changes.
import { app } from 'electron'
import { proxySignIns } from '../auth/proxy-sign-in-state.js'
import { ownRequestsTunnelled } from '../route/own-requests.js'
import type { RouteService } from '../route/route-service.js'
import { NYM_PROFILE_ORIGIN, PROXY_PROFILE_ORIGIN, SHARED_ORIGIN, THIRD_PARTY_PROFILE_ORIGIN } from '../route/route-hub.js'
import type { HostConfig, TunnelRoute } from '../../protocols/verifier-host/protocol.js'
import { answersFront, unproxiedGateways } from './proxy-check.js'
import { RefusedToStart } from './process-supervisor.js'

/**
 * Whether the default session has no proxy in front of it at all, checked
 * against a generic https URL rather than a real gateway: a CCIP-Read
 * destination is a name's own resolver contract's choice, not known until
 * long after the host has already started, so nothing narrower exists to
 * check yet. Reuses `unproxiedGateways`'s own timeout and fail-closed
 * (proxied) direction -- a check that cannot answer must never make
 * `guardedCcipRequest` go around a proxy that is actually there. `false`
 * (treated as proxied) under the test seam: a hermetic run has no real
 * host to check a proxy against.
 */
export async function ccipDirectFor (seamActive: boolean): Promise<boolean> {
  if (seamActive) return false
  const unproxied = await unproxiedGateways(['https://example.com/'], async (url) => await app.resolveProxy(url))
  return unproxied.length > 0
}

/**
 * Whether no proxy applies to plain `http://` either, which the check above does not say: a system can proxy `http:` alone (macOS's
 * Web Proxy (HTTP), a PAC file), and the `http` record row must then go through it. Fails closed and is `false` under the test seam,
 * as `ccipDirectFor` is.
 */
export async function recordHttpDirectFor (seamActive: boolean): Promise<boolean> {
  if (seamActive) return false
  const unproxied = await unproxiedGateways(['http://example.com/'], async (url) => await app.resolveProxy(url))
  return unproxied.length > 0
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
  return { port: front.port }
}

/**
 * The front of each tunnel's profile, which every fetch for a website in that profile goes through (the host's routed fetch), whatever
 * the whole-browser setting says. A tunnel whose front cannot be had is left out: the fetches for its websites then fail, and are never
 * made another way.
 */
export async function tunnelProfileFronts (routes: RouteService | undefined): Promise<NonNullable<HostConfig['profileFronts']>> {
  const fronts: Partial<Record<TunnelRoute, { port: number, username: string, password: string }>> = {}
  if (routes === undefined) return fronts
  for (const [tunnel, origin] of [['nym', NYM_PROFILE_ORIGIN], ['socks5', PROXY_PROFILE_ORIGIN], ['integration', THIRD_PARTY_PROFILE_ORIGIN]] as const) {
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
