// The key of each tunnel: the one word that `routes.json`, tab snapshots, session names, forget ledgers and file stamps hold for it.
// `socks5` is the person's own address; a tunnel the build's packet list carries over keeps the word the list gives it; an installed
// tunnel's key is `t-` and 16 hex digits of the SHA-256 of its principal, or the key an earlier build stored it under. A key nobody
// answers to is still a key: the routes refuse it, and it is never read as no tunnel.

import { createHash } from 'node:crypto'
import { originFromUrl } from '../../broker/policy/origin.js'
import { integrationPrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import { PREINSTALLED_PACKETS } from '../../packages/preinstalled.js'
import type { PacketListing, TunnelCarry } from '../shipped-bundle/packet.js'
import type { TunnelKind } from './route-state.js'

/** The person's own SOCKS5 address. */
export const SOCKS5_KEY: TunnelKind = 'socks5'
/** The key the one active installed tunnel was stored under before each installed tunnel had its own. */
export const SHARED_INSTALLED_KEY: TunnelKind = 'integration'

interface BuildTunnel {
  readonly key: TunnelKind
  readonly session: string
  readonly principal?: Principal
  readonly active: boolean
}

const isTunnelCarry = (carry: object): carry is TunnelCarry => 'tunnel' in carry && 'session' in carry

function originOfListing (listing: PacketListing): string | null {
  return originFromUrl(listing.address.includes('://') ? listing.address : `https://${listing.address}`)
}

function listed (): readonly BuildTunnel[] {
  return PREINSTALLED_PACKETS.flatMap((listing) => (listing.carries ?? []).filter(isTunnelCarry).map((carry): BuildTunnel => {
    const origin = originOfListing(listing)
    const principal = origin === null ? null : integrationPrincipal(origin, carry.to)
    return { key: carry.tunnel, session: carry.session, active: listing.starts?.[carry.to]?.active === true, ...(principal === null ? {} : { principal }) }
  }))
}

let built: readonly BuildTunnel[] | undefined
/** Read at the first ask, not at import: the list's own modules may reach this one. */
const buildTunnels = (): readonly BuildTunnel[] => (built ??= listed())

const digest = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16)

const earlierKeys = new Map<Principal, TunnelKind>()
let installed: () => readonly Principal[] = () => []
let recorded: () => readonly TunnelKind[] = () => []

/** Gives `principal` the key an earlier build stored it under, so that what was stored still means it. */
export function keepTunnelKey (principal: Principal, key: TunnelKind): void {
  earlierKeys.set(principal, key)
}

/** The installed tunnel integrations, read at each ask. */
export function followInstalledTunnels (source: () => readonly Principal[]): void {
  installed = source
}

/** The tunnels the stored routes name, read at each ask: those of removed tunnels too. */
export function followRecordedTunnels (source: () => readonly TunnelKind[]): void {
  recorded = source
}

export function tunnelKeyOf (principal: Principal): TunnelKind {
  return earlierKeys.get(principal) ?? ownKeyOf(principal)
}

/** The key of `principal` that needs nothing stored to be read back: what a process that holds no record of earlier keys calls it. */
export function ownKeyOf (principal: Principal): TunnelKind {
  return buildTunnels().find((tunnel) => tunnel.principal === principal)?.key ?? `t-${digest(principal)}`
}

/** Whether the build's list carries `principal` over under a key of its own: such a tunnel never stands for the shared installed key, which names one a person added. */
export const isBuildTunnel = (principal: Principal): boolean => buildTunnels().some((tunnel) => tunnel.principal === principal)

/** The tunnel integration `key` stands for, when one is known by it. Undefined for the person's own address and for a key nobody answers to. */
export function principalOfKey (key: TunnelKind): Principal | undefined {
  if (key === SOCKS5_KEY) return undefined
  return buildTunnels().find((tunnel) => tunnel.key === key)?.principal ??
    [...earlierKeys].find(([, earlier]) => earlier === key)?.[0] ??
    installed().find((principal) => tunnelKeyOf(principal) === key)
}

/** The session name, without `persist:`, of the websites on the tunnel `key`: a different one for every key. */
export function sessionNameOf (key: TunnelKind): string {
  const listedName = buildTunnels().find((tunnel) => tunnel.key === key)?.session
  if (listedName !== undefined) return listedName
  if (key === SOCKS5_KEY) return 'proxy-profile'
  if (key === SHARED_INSTALLED_KEY) return 'third-party-tunnel-profile'
  return `tunnel-${/^t-([0-9a-f]{16})$/.exec(key)?.[1] ?? digest(key)}-profile`
}

/** The key whose websites run in the session `name`, or undefined for a name that is no tunnel's. */
export function keyOfSessionName (name: string): TunnelKind | undefined {
  const known = knownTunnels().find((key) => sessionNameOf(key) === name)
  if (known !== undefined) return known
  const hashed = /^tunnel-([0-9a-f]{16})-profile$/.exec(name)?.[1]
  return hashed === undefined ? undefined : `t-${hashed}`
}

/** The tunnel a new profile starts on: the one the build's list adds as active. */
export function defaultTunnelOfBuild (): TunnelKind {
  const tunnels = buildTunnels()
  return (tunnels.find((tunnel) => tunnel.active) ?? tunnels[0])?.key ?? SOCKS5_KEY
}

/** The key of the tunnel whose websites an earlier build kept in `tunnel-profile`, whose storage is told apart from the proxy's. */
export function earlierTunnelKey (): TunnelKind {
  return keyOfSessionName('tunnel-profile') ?? defaultTunnelOfBuild()
}

/** Every tunnel there is or has been: the build's, the person's own address, the installed ones and those the routes name. What a clear must reach. */
export function knownTunnels (): readonly TunnelKind[] {
  return [...new Set([...buildTunnels().map((tunnel) => tunnel.key), SOCKS5_KEY, SHARED_INSTALLED_KEY, ...installed().map(tunnelKeyOf), ...recorded()])]
}

/** Whether `value` is the key of a tunnel there is or has been: what a command that names one must pass. A stored key is kept whether or not it does. */
export function isKnownTunnel (value: unknown): value is TunnelKind {
  return typeof value === 'string' && knownTunnels().includes(value)
}
