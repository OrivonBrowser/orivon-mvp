// Where the node the person named listens, when that is this computer or a home network, so the gate can keep every page away from it. A node that
// keeps what it fetched answers a page's request in a time that tells what else was opened, as a local node of Orivon's own does, so a request to it
// from any tab, app or frame is cancelled before it connects. A node on the internet is an ordinary website to a page and is not listed here.
// Pure: the Electron half is own-node-gate.ts.

import { canonicalAddress } from '../../broker/policy/address.js'
import { LOOPBACK_URL_PATTERNS, reachesLocalNode } from './local-node-ports.js'

export interface OwnNodePlace {
  /** The host as a URL spells it: an address literal (an IPv6 one in brackets) or `localhost`. */
  readonly host: string
  readonly port: number
}

const SCHEMES = ['http', 'https', 'ws', 'wss'] as const
const DEFAULT_PORT: Readonly<Record<string, number>> = { 'http:': 80, 'ws:': 80, 'https:': 443, 'wss:': 443 }

let current: OwnNodePlace | undefined
const listeners = new Set<() => void>()

/** Sets where the person's node is, or that there is none on this computer or a home network. */
export function setOwnNodePlace (next: OwnNodePlace | undefined): void {
  current = next
  for (const listener of [...listeners]) listener()
}

export const ownNodePlace = (): OwnNodePlace | undefined => current

/** Calls `listener` whenever the place changes. */
export function onOwnNodePlaceChanged (listener: () => void): void {
  listeners.add(listener)
}

const isLoopback = (place: OwnNodePlace): boolean => reachesLocalNode(`http://${place.host}:${String(place.port)}/`, new Set([place.port]))

/** An address as one spelling: an IPv4-mapped IPv6 literal is the IPv4 address it maps. */
function spelled (host: string): string {
  const bare = host.replace(/^\[|\]$/g, '').toLowerCase()
  const canonical = canonicalAddress(bare)
  return canonical === null ? bare : canonical.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, '')
}

/** The match patterns a request to the node must be looked at under: every loopback spelling for a node on this computer, the host and its IPv4-mapped spelling otherwise. */
export function ownNodePatterns (place: OwnNodePlace): readonly string[] {
  if (isLoopback(place)) return LOOPBACK_URL_PATTERNS
  const hosts = new Set([place.host])
  if (/^\d+\.\d+\.\d+\.\d+$/.test(place.host)) hosts.add(new URL(`http://[::ffff:${place.host}]`).hostname)
  return SCHEMES.flatMap((scheme) => [...hosts].map((host) => `${scheme}://${host}/*`))
}

/** True for a URL that names the node, on any spelling of its address, under any scheme a page can use. */
export function reachesOwnNode (url: string, place: OwnNodePlace): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  const port = parsed.port === '' ? DEFAULT_PORT[parsed.protocol] : Number(parsed.port)
  if (port !== place.port) return false
  return isLoopback(place) ? reachesLocalNode(url, new Set([place.port])) : spelled(parsed.hostname) === spelled(place.host)
}
