// Where an integration that reaches the network may connect: the public internet, on any port. Never this machine, the
// local network, a link-local address (the cloud metadata endpoint included) or a multicast group. An integration holds a
// grant for its type, not a list of hosts, so the address class is the whole rule (security-model.md, egress identity).
// Pure like the rest of this directory: the resolver and the proxy probe are injected.

import type { OrivonErrorCode } from '../../contracts/index.js'
import { canonicalAddress, classifyAddress } from './address.js'
import { MAX_HOST_LENGTH, isAsciiHost, isValidPort, normalizeHost } from './canonical-host.js'
import type { Resolver } from './connect.js'
import { isLocalhostName } from './origin.js'
import { proxyProbeUrl } from './proxy-guard.js'

/** More answers than this refuse the name whole, as `checkConnect` does. */
export const MAX_EGRESS_ANSWERS = 64

export interface EgressReachOptions {
  /** Test builds only: this machine is reachable too. It widens loopback and nothing else, never the local network. */
  readonly allowLoopback?: boolean
}

/** LOCAL LOG ONLY, like every denial reason in this directory: an integration is told the code alone, `unreachable` for a refusal its name's answers cause and `denied` for any other. */
export type EgressDenialReason =
  | 'bad-port'
  | 'bad-host'
  | 'non-canonical-host'
  | 'local-name'
  | 'non-public-address'
  | 'proxy-configured'
  | 'empty-resolution'
  | 'too-many-answers'
  | 'bad-answer'

export interface EgressTarget {
  readonly ok: true
  /** The host as normalised: lowercased, trailing dot removed, an IPv6 literal in its canonical spelling. Hand on THIS, never the caller's string. */
  readonly host: string
  /** True when `host` is an address literal, which was checked here; a name is checked after it is resolved, or is the route's to resolve. */
  readonly isLiteral: boolean
}

export interface EgressRefused {
  readonly ok: false
  readonly code: Extract<OrivonErrorCode, 'denied'>
  readonly reason: EgressDenialReason
}

export type EgressRequest = EgressTarget | EgressRefused

export interface EgressReached {
  readonly allowed: true
  /** Canonical, every one checked. Dial THESE: the name is not resolved again, so a second answer cannot differ from the checked one. */
  readonly addresses: readonly string[]
}

export interface EgressNotReached {
  readonly allowed: false
  /**
   * `unreachable` for every refusal the answers of a name cause (nothing, or an address outside the reach), the code a name that does not exist
   * gets, so an integration cannot list the names of the person's own network; `denied` for the refusals that do not depend on the answers.
   */
  readonly code: Extract<OrivonErrorCode, 'denied' | 'unreachable'>
  readonly reason: EgressDenialReason
}

export type EgressResolution = EgressReached | EgressNotReached

/** What a direct dial needs from the broker: the resolver, and the system-proxy probe (T20) unless the caller is routed. */
export interface EgressDirectIo {
  readonly resolve: Resolver
  /** Null for a routed caller that reaches only this machine here: the route is its proxy, and a loopback target needs no probe. */
  readonly proxyConfigured: ((url: string) => Promise<boolean>) | null
}

function refuse (reason: EgressDenialReason): EgressRefused {
  return { ok: false, code: 'denied', reason }
}

/** Whether the last label reads as a number: an IPv4 address in a spelling `canonicalAddress` rejects (`2130706433`, `0x7f.1`), which a resolver may still take for one. */
function endsInNumber (host: string): boolean {
  const labels = host.split('.')
  const last = labels[labels.length - 1] ?? ''
  return /^(?:[0-9]+|0x[0-9a-f]*)$/i.test(last)
}

/**
 * Whether an integration may reach `address`: a public unicast address, or loopback when the test seam allows it. Anything
 * that does not parse is out. `::ffff:192.168.1.1` and the other spellings of a private address are classed as the address
 * they carry.
 */
export function egressReaches (address: string, options: EgressReachOptions = {}): boolean {
  const canonical = canonicalAddress(address)
  if (canonical === null) return false
  const kind = classifyAddress(canonical)
  return kind === 'public' || (options.allowLoopback === true && kind === 'loopback')
}

/**
 * The request as the broker may act on it, or why not. `port` is left out for a name lookup. Nothing is resolved here.
 * An address literal must already be one `egressReaches` allows and spelled canonically; a name must be plain DNS
 * characters and outside the `.localhost` namespace unless the seam allows this machine.
 */
export function egressTarget (hostArg: string, port: number | undefined, options: EgressReachOptions = {}): EgressRequest {
  if (port !== undefined && !isValidPort(port)) return refuse('bad-port')
  if (typeof hostArg !== 'string') return refuse('bad-host')
  const requested = normalizeHost(hostArg)
  if (requested.length === 0 || requested.length > MAX_HOST_LENGTH || !isAsciiHost(requested)) return refuse('bad-host')

  if (classifyAddress(requested) !== 'unparseable') {
    const canonical = canonicalAddress(requested)
    if (canonical === null || (canonical !== requested && !requested.includes(':'))) return refuse('non-canonical-host')
    return egressReaches(canonical, options) ? { ok: true, host: canonical, isLiteral: true } : refuse('non-public-address')
  }
  if (requested.includes(':')) return refuse('bad-host')
  if (!/^[a-z0-9._-]+$/.test(requested) || requested.split('.').some((label) => label.length === 0)) return refuse('bad-host')
  if (endsInNumber(requested)) return refuse('non-canonical-host')
  if (isLocalhostName(requested) && options.allowLoopback !== true) return refuse('local-name')
  return { ok: true, host: requested, isLiteral: false }
}

/**
 * The resolver's answers for a name, all of them checked: the name is refused whole when any one is not reachable, and
 * only the checked list is ever dialled (a name that answers public and then private is dialled at the public ones it was
 * checked on, never resolved again).
 */
export function checkEgressAnswers (answers: readonly string[], options: EgressReachOptions = {}): EgressResolution {
  if (answers.length === 0) return { allowed: false, code: 'unreachable', reason: 'empty-resolution' }
  if (answers.length > MAX_EGRESS_ANSWERS) return { allowed: false, code: 'unreachable', reason: 'too-many-answers' }
  const checked: string[] = []
  for (const answer of answers) {
    const canonical = canonicalAddress(answer)
    if (canonical === null) return { allowed: false, code: 'unreachable', reason: 'bad-answer' }
    if (!egressReaches(canonical, options)) return { allowed: false, code: 'unreachable', reason: 'non-public-address' }
    if (!checked.includes(canonical)) checked.push(canonical)
  }
  return { allowed: true, addresses: checked }
}

/**
 * The addresses a direct dial of `target` may use. The system-proxy probe comes first, before any lookup a proxy would
 * not see (T20), unless `io.proxyConfigured` is null. A literal needs no resolver. A resolver failure rejects as the
 * resolver threw it, for the caller to map.
 */
export async function directEgress (target: EgressTarget, port: number, io: EgressDirectIo, options: EgressReachOptions = {}): Promise<EgressResolution> {
  if (io.proxyConfigured !== null) {
    const probeUrl = proxyProbeUrl(target.host, port)
    if (probeUrl === null) return { allowed: false, code: 'denied', reason: 'bad-host' }
    if (await io.proxyConfigured(probeUrl)) return { allowed: false, code: 'denied', reason: 'proxy-configured' }
  }
  if (target.isLiteral) return { allowed: true, addresses: [target.host] }
  return checkEgressAnswers(await io.resolve(target.host), options)
}
