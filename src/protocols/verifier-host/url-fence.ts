// The fence a URL chosen by someone else passes before the host dials it: a CCIP-Read
// URL a resolver contract picked, or a record that names a web server.

import { classifyAddress, isPublicUnicast } from '../../broker/policy/address.js'
import { BUILTIN_ADDRESSES } from '../builtin.js'

/** What the fence needs of the route a request travels. */
export interface FenceHost {
  /** Every address the host resolves to, from the same resolver the request will use. Never asked when the name is resolved at the far end of the tunnel (`farEnd`). */
  readonly resolveHost: (host: string) => Promise<readonly string[]>
  /** The request goes through the tunnel, whose far end resolves the name: no name is resolved on this computer. */
  readonly farEnd?: boolean
}

export interface FencePolicy {
  readonly scheme: 'https' | 'http'
  /** The ports the URL may name explicitly, as digits; the scheme's default port is always allowed. */
  readonly ports: readonly string[]
  /** Test builds only: a host on this computer (loopback, `localhost`) is allowed, on any port. A private or link-local address is refused all the same. */
  readonly allowLoopback?: boolean
}

export type UrlCheck = { readonly ok: true, readonly addresses: readonly string[] } | { readonly ok: false, readonly refusal: string }

/** Names that only mean something on a local network: a tunnel's far end would resolve them on its own side. */
const LOCAL_NAME = /\.(?:local|lan|internal|home\.arpa|corp|home|intranet|private)$/i

const isLocalhostName = (host: string): boolean => host === 'localhost' || host.endsWith('.localhost')

/** The host of a URL as the checks below read it: no brackets round an IPv6 address, and a trailing dot, which names the same host and would slip past the suffix checks, dropped. */
const hostNameOf = (url: URL): string => url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')

/**
 * Whether a URL the fence accepted names the address a request goes to itself, so no resolver can answer with another: an IP literal (the fence let only a public
 * one through), or a host on this computer where the policy allows one. Any other name is resolved, by this computer or by whatever carries the request.
 */
export function namesItsAddress (raw: string, policy: Pick<FencePolicy, 'allowLoopback'>): boolean {
  try {
    const name = hostNameOf(new URL(raw))
    return classifyAddress(name) !== 'unparseable' || (policy.allowLoopback === true && isLocalhostName(name))
  } catch {
    return false
  }
}

/**
 * Whether a server's host, address literal or name, could be on the internet: no loopback, private, link-local or reserved literal, and no name that is this
 * computer's, a local network's, a single label or a spelling with a trailing dot (which `hostNameOf` would read as the name without it, so a server list must not).
 */
export function isInternetHost (host: string): boolean {
  const bare = host.replace(/^\[|\]$/g, '')
  if (classifyAddress(bare) !== 'unparseable') return isPublicUnicast(bare)
  return !isLocalhostName(bare) && !BUILTIN_ADDRESSES.routesToVerifier(bare) && !LOCAL_NAME.test(bare) && bare.includes('.') && !bare.endsWith('.')
}

const portsText = (ports: readonly string[]): string => ports.length === 1 ? `port ${ports[0] ?? ''} is` : `ports ${ports.join(', ')} are`

/** Whether a URL may be requested at all, and if so, the address(es) it must be dialled at -- resolved here, and nowhere else, so nothing later re-resolves the name at connect time. */
export async function checkUrl (raw: string, host: FenceHost, policy: FencePolicy): Promise<UrlCheck> {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return { ok: false, refusal: `not a URL: ${raw}` }
  }
  if (url.protocol !== `${policy.scheme}:`) return { ok: false, refusal: `only ${policy.scheme} is allowed, not ${url.protocol}` }
  if (url.username !== '' || url.password !== '') return { ok: false, refusal: 'credentials in the URL' }
  const name = hostNameOf(url)
  const literal = classifyAddress(name) !== 'unparseable'
  const onThisComputer = policy.allowLoopback === true && (literal ? classifyAddress(name) === 'loopback' : isLocalhostName(name))
  if (url.port !== '' && !policy.ports.includes(url.port) && !onThisComputer) return { ok: false, refusal: `only ${portsText(policy.ports)} allowed, not ${url.port}` }
  if (literal) {
    if (onThisComputer || isPublicUnicast(name)) return { ok: true, addresses: [name] }
    return { ok: false, refusal: `${name} is not a public address` }
  }
  // A protocol host resolves to the verifier itself, never to a public server.
  if (BUILTIN_ADDRESSES.routesToVerifier(name)) return { ok: false, refusal: `${name} is not a public name` }
  if (onThisComputer) return { ok: true, addresses: ['127.0.0.1'] }
  if (isLocalhostName(name)) return { ok: false, refusal: `${name} is not a public name` }
  // Through the tunnel the far end resolves the name: resolving it here as well would be a lookup from this computer that the tunnel was set to hide, and its answer is not the address that gets dialled. Any other proxy keeps the check on what this computer resolves.
  if (host.farEnd === true) return LOCAL_NAME.test(name) || !name.includes('.') ? { ok: false, refusal: `${name} is not a public name` } : { ok: true, addresses: [] }
  const addresses = await host.resolveHost(name)
  if (addresses.length === 0) return { ok: false, refusal: `${name} resolved to no address` }
  const private_ = addresses.find((a) => !isPublicUnicast(a))
  if (private_ !== undefined) return { ok: false, refusal: `${name} resolves to ${private_}, which is not a public address` }
  return { ok: true, addresses }
}
