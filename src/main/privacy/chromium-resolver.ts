// The broker's name resolution through Chromium's own resolver, so an app's direct connections see the same DNS
// answers as a page's: the "Secure DNS" setting (`secure-dns.ts`) is applied to Chromium's resolver alone, and the
// system resolver the broker's node adapters ask never hears of it. Only the answers are translated here; which of
// them an app may reach is still the broker's policy, applied to what these return. The caller passes the default
// session's `net.resolveHost`: the resolver's configuration (Secure DNS, host-resolver rules) is process-wide, and a
// direct dial has no session of its own. Tied to Electron only through the `resolveHost` it is given.
import { isIP } from 'node:net'
import { fail } from '../../broker/errors.js'
import type { Resolver } from '../../broker/policy/connect.js'
import type { LookupAddress, OrivonError } from '../../contracts/index.js'
import { ADDRESSES } from '../../protocols/address.js'
import { MinuteCap } from '../diagnostics/minute-cap.js'
import type { MinuteCapOptions } from '../diagnostics/minute-cap.js'
import { isFoundName } from '../route/found-names.js'
import type { IsFoundName } from '../route/found-names.js'
import { pathAnswer } from '../route/path-answer.js'

/** What Chromium says of a name it cannot resolve: an app reads it as the platform code of the refusal, so a name refused unasked says it too. */
const NOT_RESOLVED = 'net::ERR_NAME_NOT_RESOLVED'

/** What an app reads of a lookup that did not finish (no network, a timeout, a failing server), as Node says it: the name may well exist. */
const NOT_FINISHED = 'EAI_AGAIN'

/** The refusals written down in a minute: a loop of calls cannot push the rest of the log's lines out. */
export const REFUSED_NAMES_LOGGED_PER_MINUTE = 5

export interface ChromiumResolversOptions {
  /** Where the line for a refused name goes; main's log by default, which `orivon://report` reads. */
  readonly log?: (line: string) => void
  /** Whether a name is under a domain found for a proxy or a tunnel integration, which only its carrier looks up; the browser's record unless given. */
  readonly found?: IsFoundName
  /** Testing only. */
  readonly clock?: Pick<MinuteCapOptions, 'now' | 'setTimer'>
}

/** Electron's `net.resolveHost`, in the one shape used here. */
export type ChromiumResolveHost = (host: string) => Promise<{ readonly endpoints: ReadonlyArray<{ readonly address: string, readonly family: 'ipv4' | 'ipv6' | 'unspec' }> }>

export interface ChromiumResolvers {
  /** `CreateBrokerOptions.resolve`: the addresses a connect will dial and the policy judges. */
  readonly resolveHost: Resolver
  /** `CreateBrokerOptions.resolveLookup`: `orivon.net.lookup`'s answers. */
  readonly resolveLookup: (hostname: string, asker?: string) => Promise<readonly LookupAddress[]>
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
 * A failure to resolve is 'unreachable' (handle-contracts.md), never a broker fault, whether Chromium failed or found nothing. A name on the integration path and a name under a found domain are not put to Chromium at all.
 * Each name refused for being the verifier's, or for being under a found domain, leaves a line in the log, never the name, at most `REFUSED_NAMES_LOGGED_PER_MINUTE` a minute of each.
 */
export function chromiumResolvers (resolveHost: ChromiumResolveHost, options: ChromiumResolversOptions = {}): ChromiumResolvers {
  const log = options.log ?? ((line: string) => { console.warn(line) })
  const found = options.found ?? isFoundName
  /** Refuses a name the browser decides elsewhere, with a line in the log that says what was refused and never which name, in the words and with the platform code of a name Chromium cannot resolve: an app learns nothing of which domains the person has installed resolvers or proxies for. */
  const refusing = (what: string, many: string): ((host: string) => OrivonError) => {
    const cap = new MinuteCap({ ...options.clock, limit: REFUSED_NAMES_LOGGED_PER_MINUTE, leftOut: (count) => { log(`[net] ${String(count)} more ${many} were refused to calls of apps in the last minute`) } })
    return (host) => {
      if (cap.admit()) log(`[net] refused to look up ${what}, for a call of an app, and answered it as a name that does not resolve`)
      return fail('unreachable', `could not resolve ${host}`, undefined, NOT_RESOLVED)
    }
  }
  const refuseServed = refusing('a name the verifier serves', 'names the verifier serves')
  const refuseFound = refusing('a name under a found domain', 'names under found domains')
  const resolve = async (host: string, asker?: string): Promise<LookupAddress[]> => {
    // Asking Chromium would tell its resolver which name the person's proxy or tunnel integration was found to resolve the app means.
    if (found(host)) throw refuseFound(host)
    // A name of the verifier's own is dialled by a front, never by an app's own connection from here. An internet name a resolver above the engine answers is what the name chain
    // says: the addresses it gives are judged by the policy as any other, and one it leaves to the engine is asked of Chromium below.
    if (ADDRESSES.onIntegrationPath(host)) {
      const answered = await pathAnswer(host, asker).catch(() => { throw refuseServed(host) })
      if (answered !== undefined) return answersOf(answered.map((address) => ({ address, family: 'unspec' as const })))
    }
    let answers: LookupAddress[]
    try {
      answers = answersOf((await resolveHost(host)).endpoints)
    } catch (error) {
      const said = error instanceof Error ? error.message : ''
      throw fail('unreachable', `could not resolve ${host}`, undefined, said.includes(NOT_RESOLVED) ? said : NOT_FINISHED)
    }
    if (answers.length === 0) throw fail('unreachable', `could not resolve ${host}`, undefined, NOT_RESOLVED)
    return answers
  }
  return {
    resolveHost: async (host, asker) => (await resolve(host, asker)).map((answer) => answer.address),
    resolveLookup: resolve
  }
}
