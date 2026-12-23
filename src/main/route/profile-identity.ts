// The identities the routes are kept under that belong to no app: the shared one, the direct profile's and one for each tunnel's profile. An identity has a front, a
// sign-in and a route of its own. Pure.

import type { TunnelKind } from './route-state.js'
import type { Profile } from './site-partition.js'

/**
 * The key of the shared tunnel identity: the one front and route every session that belongs to no origin of its own
 * shares (the default session, the shell's own, a local file's), on while the browser-wide setting is. Never an origin
 * a page can have, so no website or app can be mistaken for it.
 */
export const SHARED_ORIGIN = 'orivon-shared-tunnel'
/** The identity of the direct profile: never routed, so its session is never pointed at a front. */
export const DIRECT_PROFILE_ORIGIN = 'orivon-direct-profile'

/** The identities whose names are fixed; every other tunnel's profile is `TUNNEL_PROFILE_PREFIX` and its key. Neither is an origin a page can have. */
const FIXED_ORIGINS: ReadonlyMap<TunnelKind, string> = new Map([['socks5', 'orivon-proxy-profile'], ['integration', 'orivon-third-party-tunnel-profile']])
const TUNNEL_PROFILE_PREFIX = 'orivon-tunnel-profile:'

/** The identity a profile's session is prepared under: one front and one set of tunnel credentials for every website whose entry is that tunnel. */
export function profileOrigin (profile: Profile): string {
  return profile === 'direct' ? DIRECT_PROFILE_ORIGIN : FIXED_ORIGINS.get(profile) ?? `${TUNNEL_PROFILE_PREFIX}${profile}`
}

/** The tunnel whose profile `identity` is, or undefined for any other origin (the direct profile's among them). */
export function keyOfProfileOrigin (identity: string): TunnelKind | undefined {
  for (const [key, origin] of FIXED_ORIGINS) if (origin === identity) return key
  return identity.startsWith(TUNNEL_PROFILE_PREFIX) ? identity.slice(TUNNEL_PROFILE_PREFIX.length) : undefined
}

/** The identities of the person's proxy's profile and of the shared installed key's. */
export const PROXY_PROFILE_ORIGIN = profileOrigin('socks5')
export const THIRD_PARTY_PROFILE_ORIGIN = profileOrigin('integration')
