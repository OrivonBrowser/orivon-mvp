// Where the node the person named listens, when that is this computer or a home network, so the gate can keep every page away from it. A node that
// keeps what it fetched answers a page's request in a time that tells what else was opened, as a local node of Orivon's own does, so a request to it
// from any tab, app or frame is cancelled before it connects. A node on the internet is an ordinary website to a page and is not listed here.
// A node the person runs may listen on every interface, unlike Orivon's own, which bind 127.0.0.1 alone: then every address of this computer
// reaches the same listener, so for a node on this computer the whole class is refused on its port, not the spellings of one address.
// Pure: the Electron half is own-node-gate.ts, which reads this computer's interfaces and hands them in.

import { canonicalAddress, classifyAddress } from '../../broker/policy/address.js'

export interface OwnNodePlace {
  /** The host as a URL spells it: an address literal (an IPv6 one in brackets) or `localhost`. */
  readonly host: string
  readonly port: number
}

const NETWORK_SCHEMES: ReadonlySet<string> = new Set(['http:', 'https:', 'ws:', 'wss:'])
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

/** An address as one spelling: an IPv4-mapped IPv6 literal is the IPv4 address it maps. */
export function spelledAddress (host: string): string {
  const bare = host.replace(/^\[|\]$/g, '').toLowerCase()
  const canonical = canonicalAddress(bare)
  return canonical === null ? bare : canonical.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, '')
}

/** The address of every interface of this computer, from `os.networkInterfaces()`, with no zone: a URL cannot carry one. */
export function interfaceAddresses (interfaces: Readonly<Record<string, ReadonlyArray<{ readonly address: string }> | undefined>>): readonly string[] {
  return Object.values(interfaces).flatMap((each) => (each ?? []).map(({ address }) => address.replace(/%.*$/, '')))
}

const LOCALHOST_NAME = /(?:^|\.)localhost\.*$/i

/** True for `localhost` and the names under it, with or without a trailing dot, and for loopback and the unspecified address on any spelling (all of 127.0.0.0/8, `::1`, `::`, the IPv4-mapped forms). */
function namesLoopbackClass (host: string): boolean {
  if (LOCALHOST_NAME.test(host)) return true
  const kind = classifyAddress(host)
  return kind === 'loopback' || kind === 'unspecified'
}

function parse (url: string): URL | undefined {
  try {
    return new URL(url)
  } catch {
    return undefined
  }
}

/** The port a request asks for under a scheme a page can reach a node by: the one the address names, or the scheme's own. */
function networkPort (parsed: URL): number | undefined {
  if (!NETWORK_SCHEMES.has(parsed.protocol)) return undefined
  return parsed.port === '' ? DEFAULT_PORT[parsed.protocol] : Number(parsed.port)
}

/** True for a request to the node's port under a network scheme, on any host: the test that runs before the host is looked at or the interfaces are read. */
export function requestsNodePort (url: string, place: OwnNodePlace): boolean {
  const parsed = parse(url)
  return parsed !== undefined && networkPort(parsed) === place.port
}

/** The host of `url` when it is a name a resolver is asked for: not an address, and not a `localhost` name, which `reachesOwnNode` judges as written. */
export function nameAsked (url: string): string | undefined {
  const host = parse(url)?.hostname
  if (host === undefined || host === '' || host.startsWith('[') || LOCALHOST_NAME.test(host) || classifyAddress(host) !== 'unparseable') return undefined
  return host
}

/** True when `address`, which a name resolved to, is the node's on `place`'s port, judged as `reachesOwnNode` judges an address written out. */
export function answerReachesOwnNode (address: string, place: OwnNodePlace, here: readonly string[] | undefined): boolean {
  const bare = address.replace(/%.*$/, '')
  return reachesOwnNode(`http://${bare.includes(':') ? `[${bare}]` : bare}:${String(place.port)}/`, place, here)
}

/**
 * True for a request that names the node. The node's own address, on any spelling, always does. When the node is on this computer (named by a loopback
 * address, or by one of `here`'s) it listens, for all this can tell, on every interface, so every address of the loopback class and of `here` does too.
 * `here` is this computer's interface addresses, or undefined when they could not be read: then a node named by a network address is taken to be on this
 * computer, since refusing one port of a few extra addresses costs less than a page timing the node.
 */
export function reachesOwnNode (url: string, place: OwnNodePlace, here: readonly string[] | undefined): boolean {
  const parsed = parse(url)
  if (parsed === undefined || networkPort(parsed) !== place.port) return false
  if (spelledAddress(parsed.hostname) === spelledAddress(place.host)) return true
  const known = here === undefined ? undefined : new Set(here.map(spelledAddress))
  if (!namesLoopbackClass(place.host) && known !== undefined && !known.has(spelledAddress(place.host))) return false
  return namesLoopbackClass(parsed.hostname) || known?.has(spelledAddress(parsed.hostname)) === true
}
