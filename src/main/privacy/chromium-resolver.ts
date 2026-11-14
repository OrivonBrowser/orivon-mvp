// The broker's name resolution through Chromium's own resolver, so an app's direct connections see the same DNS
// answers as a page's: the "Secure DNS" setting (`secure-dns.ts`) is applied to Chromium's resolver alone, and the
// system resolver the broker's node adapters ask never hears of it. Only the answers are translated here; which of
// them an app may reach is still the broker's policy, applied to what these return. The caller passes the default
// session's `net.resolveHost`: the resolver's configuration (Secure DNS, host-resolver rules) is process-wide, and a
// direct dial has no session of its own. Tied to Electron only through the `resolveHost` it is given.
import { isIP } from 'node:net'
import { fail } from '../../broker/errors.js'
import { isOnionHost, ONION_NEEDS_TOR } from '../../broker/route/onion.js'
import type { Resolver } from '../../broker/policy/connect.js'
import type { LookupAddress, OrivonError } from '../../contracts/index.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { isIntegrationHost } from '../../protocols/integration-path-host.js'
import { MinuteCap } from '../diagnostics/minute-cap.js'
import type { MinuteCapOptions } from '../diagnostics/minute-cap.js'

/** What Chromium says of a name it cannot resolve: an app reads it as the platform code of the refusal, so a name refused unasked says it too. */
const NOT_RESOLVED = 'net::ERR_NAME_NOT_RESOLVED'

/** The refusals written down in a minute: a loop of calls cannot push the rest of the log's lines out. */
export const REFUSED_NAMES_LOGGED_PER_MINUTE = 5

export interface ChromiumResolversOptions {
  /** Where the line for a refused name goes; main's log by default, which `orivon://report` reads. */
  readonly log?: (line: string) => void
  /** Testing only. */
  readonly clock?: Pick<MinuteCapOptions, 'now' | 'setTimer'>
}

/** Electron's `net.resolveHost`, in the one shape used here. */
export type ChromiumResolveHost = (host: string) => Promise<{ readonly endpoints: ReadonlyArray<{ readonly address: string, readonly family: 'ipv4' | 'ipv6' | 'unspec' }> }>

export interface ChromiumResolvers {
  /** `CreateBrokerOptions.resolve`: the addresses a connect will dial and the policy judges. */
  readonly resolveHost: Resolver
  /** `CreateBrokerOptions.resolveLookup`: `orivon.net.lookup`'s answers. */
  readonly resolveLookup: (hostname: string) => Promise<readonly LookupAddress[]>
}

/** Chromium's answers in its order, each with the family its address has; an entry that is not an address is dropped. */
function answersOf (endpoints: Awaited<ReturnType<ChromiumResolveHost>>['endpoints']): LookupAddress[] {
  const answers: LookupAddress[] = []
  for (const endpoint of endpoints) {
    // "unspec" carries no family, so the address says which it is.
    const version = endpoint.family === 'ipv4' ? 4 : endpoint.family === 'ipv6' ? 6 : isIP(endpoint.address)
    if (version === 4) answers.push({ address: endpoint.address, family: 'IPv4' })
    else if (version === 6) answers.push({ address: endpoint.address, family: 'IPv6' })
  }
  return answers
}

/**
 * A failure to resolve is 'unreachable' (handle-contracts.md), never a broker fault, whether Chromium failed or found nothing. A name the verifier serves or is to serve, a name on the integration path, and an onion name, are not put to Chromium at all.
 * Each name refused for being the verifier's leaves a line in the log, naming the namespace when it is one not yet mapped and never the name, at most `REFUSED_NAMES_LOGGED_PER_MINUTE` a minute.
 */
export function chromiumResolvers (resolveHost: ChromiumResolveHost, options: ChromiumResolversOptions = {}): ChromiumResolvers {
  const log = options.log ?? ((line: string) => { console.warn(line) })
  const cap = new MinuteCap({ ...options.clock, limit: REFUSED_NAMES_LOGGED_PER_MINUTE, leftOut: (count) => { log(`[net] ${String(count)} more names the verifier serves or is to serve were refused to calls of apps in the last minute`) } })
  const refuseServed = (host: string): OrivonError => {
    const pending = BUILTIN_ADDRESSES.pendingSuffixOf(host)
    const which = pending === undefined ? 'a name the verifier serves' : `a name under .${pending}, which opens after the next start`
    if (cap.admit()) log(`[net] refused to look up ${which}, for a call of an app, and answered it as a name that does not resolve`)
    // The words and the platform code of a name Chromium cannot resolve, so the refusal tells an app nothing about which namespaces are installed.
    return fail('unreachable', `could not resolve ${host}`, undefined, NOT_RESOLVED)
  }
  const resolve = async (host: string): Promise<LookupAddress[]> => {
    // Asking Chromium would tell its resolver which hidden service the app means.
    if (isOnionHost(host)) throw fail('unreachable', ONION_NEEDS_TOR)
    // A name the verifier serves is mapped to it by the launch's resolver rules, and one an installed resolver claims in the run
    // is mapped at the next start: until then Chromium would look it up in DNS.
    // A name on the integration path is dialled by a front, which judges its addresses, never by an app's own connection from here.
    if (BUILTIN_ADDRESSES.namesClaimedHost(host) || isIntegrationHost(host)) throw refuseServed(host)
    let answers: LookupAddress[]
    try {
      answers = answersOf((await resolveHost(host)).endpoints)
    } catch (error) {
      throw fail('unreachable', `could not resolve ${host}`, undefined, error instanceof Error ? error.message : undefined)
    }
    if (answers.length === 0) throw fail('unreachable', `could not resolve ${host}`)
    return answers
  }
  return {
    resolveHost: async (host) => (await resolve(host)).map((answer) => answer.address),
    resolveLookup: resolve
  }
}
