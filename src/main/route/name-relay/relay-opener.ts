// The opener behind the name relay's listener (`front.ts`'s `open`): for a target it asks the system which proxy applies, looks
// the name up through that proxy, and opens the upstream to an address. A name under a found domain is refused before anything is asked, a
// name on the integration path goes to the integration opener (and is refused where there is none), a lookup never leaves outside the proxy that carries the connection, and a `DIRECT` after a proxy is never taken. It
// returns the stream paused, or rejects with a `RelayRefusal`. `createRelayCarrier` is the road alone, with none of those
// refusals, for a front that has decided already (the name front's dials). Electron-free over the calls it is handed.

import { isIP } from 'node:net'
import type { Socket } from 'node:net'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import type { NameRouter } from '../../../protocols/name-router.js'
import type { RoutePace } from '../../../protocols/route-pace.js'
import { dialledAddresses, urlAboutAddress } from '../front-addresses.js'
import { FOUND_NAME_REFUSED, isFoundName } from '../found-names.js'
import type { IsFoundName } from '../found-names.js'
import { forwardedStream, ROUTED_NAME_NOT_CARRIED } from '../front.js'
import type { ForwardJudge, FrontRefusal, FrontTarget } from '../front.js'
import type { AskLimit } from '../ask-limit.js'
import type { FrontCounts } from '../integration-counts.js'
import { NAME_NO_PUBLIC_ADDRESS } from '../integration-opener.js'
import type { IntegrationOpen } from '../integration-opener.js'
import { keepResolverOrder, MAX_ADDRESSES, orderForProxy } from './addresses.js'
import { answerForConnection, onAnonymityPort } from './proxy-answer.js'
import type { ProxyAnswer } from './proxy-answer.js'
import { LookupRefusal } from './proxied-lookup.js'
import type { LookupAbout, LookupAnswer, NameLookup } from './proxied-lookup.js'
import { RelayRefusal } from './relay-failures.js'
import type { RelayFailures } from './relay-failures.js'
import { abandoned, connectDirect, connectThroughProxy, connectThroughProxyByName, dialProxy, UpstreamFailure } from '../../../broker/route/proxy-upstream.js'
import type { ProxyEntry, UpstreamOptions } from '../../../broker/route/proxy-upstream.js'

/** How many connections the relay carries at once, the opening ones included. */
export const RELAY_MAX_OPEN = 512

/**
 * The addresses this computer gives `host`, for a connection the system sends outside any proxy. An empty answer says there is no such name (what Chromium's resolver says with
 * `ERR_NAME_NOT_RESOLVED`); a rejection says the lookup did not finish. A name the person's order sent to the engine tells the two apart; every other caller counts a rejection as no address.
 */
export type DirectLookup = (host: string, signal: AbortSignal) => Promise<readonly string[]>

/** The addresses of `found`, which this computer's resolver gave `target`'s host, that a connection the system sends outside any proxy may be made to, in the order given. */
export type DirectAddresses = (target: FrontTarget, found: readonly string[]) => Promise<readonly string[]>

/** What the relay needs to carry a host on the integration path as its own front: the opener, the counts and pace of this front, the places it has for connections waiting on the chain, and the table that says which host is on the path. The relay is on no tunnel profile: the chain is asked on the host's own road. */
export interface RelayIntegration {
  readonly open: IntegrationOpen
  readonly counts: FrontCounts
  readonly pace: RoutePace
  readonly asks: AskLimit
  /** How long the relay's client waits for a connection before it gives up itself (`IntegrationRoute.clientWaitMs`). */
  readonly clientWaitMs?: number
  readonly router?: Pick<NameRouter, 'pathOf'>
}

export interface RelayOpenerDeps {
  /** Which proxy the system names for a URL: T20's `resolveProxy` string. A connection to an address the chain gave is asked about the address's URL, never the name's. */
  readonly systemAnswer: (url: string) => Promise<string>
  /** The same question for a name the person's order sent to the engine, asked about the name itself as Chromium's own path would: `systemAnswer` when left out. */
  readonly engineAnswer?: (url: string) => Promise<string>
  /** Looks a name up through the proxy it will leave by: IPv4 first, and the IPv6 addresses in `more` when the answer did not wait for them. A `LookupRefusal` with `unreachable` says the proxy cannot be passed through, and the next of the list is tried. */
  readonly lookup: NameLookup
  /** Forgets what the lookup knows of `host` through `via`, for a connection whose every address failed. */
  readonly drop: (host: string, via: ProxyEntry) => void
  readonly lookupDirect: DirectLookup
  /** Which of those addresses a connection the system sends direct may be made to, for a host that is neither an address the chain gave nor one sent to the engine (whose addresses are always judged by `dialledAddresses`). Every address when left out, as Chromium's own connection would. */
  readonly directAddresses?: DirectAddresses
  readonly failures: RelayFailures
  readonly maxOpen?: number
  /** Whether a host is a name under a domain found for a proxy or a tunnel integration, which only its carrier looks up: the browser's record unless given. */
  readonly found?: IsFoundName
  /** Where a host on the integration path goes. Left out, such a host is refused. */
  readonly integration?: RelayIntegration
  /** Hands a name to the proxy as a name instead of looking it up, for a host the person's order sent to the engine. `lookup` and `drop` are never called then. */
  readonly byName?: boolean
  /**
   * The carrier is for ordinary hosts, whose connections are Chromium's own, and takes the two roads Chromium takes that a name's connection never does: a SOCKS4 proxy,
   * which has no name to be given, is handed an address from `lookupDirect`; and a `DIRECT` the system's answer names after its proxies is taken when none of them can be
   * reached. Needs `byName`.
   */
  readonly ordinaryRoads?: boolean
  readonly upstream?: UpstreamOptions
  /** Called once for each connection made, with the address it was made to and the road: the proxy's word (`PROXY`, `HTTPS`, `SOCKS5`, `SOCKS`) or `DIRECT`. */
  readonly connected?: (target: FrontTarget, address: string, road: string) => void
}

/** What a road that never looks a name up is given for `lookup` and `drop`: an address is handed to it or the name goes to a proxy as a name, so a lookup asked for is a bug that fails closed. */
export const NO_LOOKUP: Pick<RelayOpenerDeps, 'lookup' | 'drop'> = {
  lookup: async () => { throw new LookupRefusal('refused') },
  drop: () => {}
}

/** The proxy's own word for a road, as the system writes it: all a report of a connection may say of the proxy. */
const ROAD: Readonly<Record<ProxyEntry['scheme'], string>> = { http: 'PROXY', https: 'HTTPS', socks5: 'SOCKS5', socks4: 'SOCKS' }

/** What a failure that ended the attempt is refused with: its word, and for a sign-in whether the proxy's challenge is one only a connection can answer. */
const refusalOf = (failure: UpstreamFailure): RelayRefusal => new RelayRefusal(failure.word, undefined, undefined, failure.connectionBased)

const BUSY = 'Orivon is already carrying as many connections through your proxy as it allows. Try again in a moment.'

/**
 * The target with the host of its URL, bracket-free: the name Chromium dials and the one the system is asked about, not the text
 * written on the request line (`0x7f.1` is 127.0.0.1 and `Shop.Example` is shop.example), so every decision, the lookup and the
 * failure memory included, is made on one spelling. Undefined for a URL that has no host.
 */
export function asChromiumReads (target: FrontTarget): FrontTarget | undefined {
  try {
    const { hostname } = new URL(target.url)
    return hostname === '' ? undefined : { ...target, host: hostname.startsWith('[') ? hostname.slice(1, -1) : hostname }
  } catch {
    return undefined
  }
}

/** This proxy cannot be used, and the next of the list is worth a try. */
class ProxyDown extends Error {}

async function untilAbandoned<T> (work: Promise<T>, signal: AbortSignal): Promise<T> {
  return await new Promise((resolve, reject) => {
    if (signal.aborted) { work.catch(() => {}); reject(abandoned()); return }
    const onAbort = (): void => { reject(abandoned()) }
    signal.addEventListener('abort', onAbort, { once: true })
    work.then(resolve, reject).finally(() => { signal.removeEventListener('abort', onAbort) })
  })
}

/** The addresses of a round of the answer; a round that fails to arrive has none. */
async function addressesOf (round: Promise<readonly string[]>, signal: AbortSignal): Promise<readonly string[]> {
  try {
    return await untilAbandoned(round, signal)
  } catch {
    if (signal.aborted) throw abandoned()
    return []
  }
}

/**
 * How one carried connection differs from an ordinary name's: `pinned` addresses stand in for the lookup (an address the chain gave), and
 * `engine` says the person's order sent the name to the engine: its lookup is made though the verifier claims the domain, and a direct
 * lookup's answers are kept to the addresses a front may dial, since Chromium's protection of the local network cannot see behind a front.
 */
export interface CarryOptions {
  readonly pinned?: readonly string[]
  readonly engine?: boolean
  /**
   * With a carrier that gives the proxy names (`byName`): a plain http request (`FrontTarget.plain`) whose road is an HTTP or HTTPS proxy is not tunnelled
   * with `CONNECT host:80`, which a proxy that filters or caches plain http refuses and Chromium never sends. The stream is a connection to the proxy, marked
   * as one the request is written to as it is (`forwardedStream`). `forwarded` is what a sign-in the proxy asks for comes to: a 407 in answer to such a request may
   * be the site's own, passed on, so it counts only once the same proxy answers a `CONNECT` with one, which only the proxy can.
   */
  readonly forwarded?: ProxySignIn
}

export type ProxySignIn = (connectionBased: boolean) => FrontRefusal

/** The port the `CONNECT` that asks a proxy whether it wants a sign-in is made to: the one proxies commonly let a `CONNECT` reach. */
const SIGN_IN_CHECK_PORT = 443

export type RelayCarrier = (target: FrontTarget, options?: CarryOptions) => Promise<Socket>

/** The road alone: the system's answer, then through the proxy it names (or straight, for a first `DIRECT`). `target`'s host is the one its URL names. */
function roadOf (deps: RelayOpenerDeps): (target: FrontTarget, options: CarryOptions) => Promise<Socket> {
  /** Nothing a listener does with the report ends the connection it reports. */
  function report (target: FrontTarget, address: string, road: string): void {
    try {
      deps.connected?.(target, address, road)
    } catch {
      // The connection is made; a listener that fails is its own.
    }
  }

  /** What the lookup found for `host` through `entry`, or why it found nothing. */
  async function lookUp (host: string, entry: ProxyEntry, signal: AbortSignal, about: LookupAbout): Promise<LookupAnswer> {
    try {
      return await untilAbandoned((async () => await deps.lookup(host, entry, about))(), signal)
    } catch (error) {
      if (signal.aborted) throw abandoned()
      const word = error instanceof LookupRefusal ? error.word : 'no-answer'
      if (word === 'unreachable') throw new ProxyDown()
      throw new RelayRefusal(word)
    }
  }

  /** The name goes to the proxy as a name, which looks it up as it would for Chromium; there is no address to report and none to try after it. */
  async function byName (target: FrontTarget, entry: ProxyEntry): Promise<Socket> {
    try {
      return await connectThroughProxyByName(entry, target.host, target.port, target.signal, deps.upstream)
    } catch (error) {
      if (target.signal.aborted) throw abandoned()
      if (!(error instanceof UpstreamFailure)) throw new RelayRefusal('unreachable')
      if (error.effect === 'proxy') throw new ProxyDown()
      throw error.effect === 'final' ? refusalOf(error) : new RelayRefusal('unreachable')
    }
  }

  /** A plain http request goes to an HTTP or HTTPS proxy as it is, so the stream is the connection to the proxy and nothing has been said on it. */
  async function toProxy (target: FrontTarget, entry: ProxyEntry, signIn: ProxySignIn): Promise<Socket> {
    const judge: ForwardJudge = async (status) => {
      if (status !== 407) return undefined
      try {
        const socket = await connectThroughProxyByName(entry, target.host, SIGN_IN_CHECK_PORT, target.signal, deps.upstream)
        socket.destroy()
        return undefined
      } catch (error) {
        return error instanceof UpstreamFailure && error.word === 'sign-in' ? signIn(error.connectionBased) : undefined
      }
    }
    try {
      return forwardedStream(await dialProxy(entry, target.signal, deps.upstream), judge)
    } catch (error) {
      if (target.signal.aborted) throw abandoned()
      throw error instanceof UpstreamFailure && error.effect !== 'proxy' ? new RelayRefusal('unreachable') : new ProxyDown()
    }
  }

  /**
   * What Chromium's own resolver gives `host`: a lookup that fails is no address, unless `strict` says it is told apart from a name that is not there, in which case it is an `unreachable`
   * refusal.
   */
  async function resolvedHere (host: string, signal: AbortSignal, strict = false): Promise<readonly string[]> {
    const lookup = (async () => await deps.lookupDirect(host, signal))()
    if (!strict) return await untilAbandoned(lookup.catch(() => []), signal)
    try {
      return await untilAbandoned(lookup, signal)
    } catch {
      if (signal.aborted) throw abandoned()
      throw new RelayRefusal('unreachable')
    }
  }

  async function throughProxy (target: FrontTarget, entry: ProxyEntry, options: CarryOptions): Promise<Socket> {
    const { host, port, signal } = target
    const named = isIP(host) === 0
    const given = deps.byName === true && options.pinned === undefined
    if (given && target.plain === true && options.forwarded !== undefined && (entry.scheme === 'http' || entry.scheme === 'https')) return await toProxy(target, entry, options.forwarded)
    // SOCKS4 has no name to give: Chromium looks it up itself and sends the proxy an address.
    const here = named && given && deps.ordinaryRoads === true && entry.scheme === 'socks4'
    if (named && given && !here) return await byName(target, entry)
    const looked = named && options.pinned === undefined && !here
    const found: LookupAnswer = options.pinned !== undefined ? { addresses: options.pinned } : here ? { addresses: await resolvedHere(host, signal) } : named ? await lookUp(host, entry, signal, { engine: options.engine === true }) : { addresses: [host] }
    const rounds = [Promise.resolve(found.addresses), ...(found.more === undefined ? [] : [found.more])]
    let tried = 0
    let inside = 0
    let unsupported = 0
    // The IPv6 addresses are awaited only once the IPv4 ones have failed, so the first answer to arrive starts the connecting.
    for (const round of rounds) {
      const answered = await addressesOf(round, signal)
      // SOCKS4 carries IPv4 only.
      const carried = entry.scheme === 'socks4' ? answered.filter((address) => isIP(address) === 4) : answered
      unsupported += answered.length - carried.length
      const ordered = orderForProxy(carried, MAX_ADDRESSES - tried)
      inside += ordered.inside
      for (const address of ordered.usable) {
        tried += 1
        let socket: Socket
        try {
          socket = await connectThroughProxy(entry, address, port, signal, deps.upstream)
        } catch (error) {
          if (signal.aborted) throw abandoned()
          if (!(error instanceof UpstreamFailure)) throw new RelayRefusal('unreachable')
          if (error.effect === 'proxy') throw new ProxyDown()
          if (error.effect === 'final') throw refusalOf(error)
          continue
        }
        report(target, address, ROAD[entry.scheme])
        return socket
      }
    }
    if (tried > 0) {
      if (looked) deps.drop(host, entry)
      throw new RelayRefusal('unreachable')
    }
    if (inside > 0) throw new RelayRefusal('inside')
    throw new RelayRefusal(unsupported > 0 ? 'unreachable' : 'not-found')
  }

  /** What `rule` keeps of `found`; a rule that fails keeps nothing. */
  async function judgedBy (rule: DirectAddresses | undefined, target: FrontTarget, found: readonly string[], signal: AbortSignal): Promise<readonly string[]> {
    try {
      return rule === undefined ? found : await untilAbandoned((async () => await rule(target, found))(), signal)
    } catch {
      if (signal.aborted) throw abandoned()
      return []
    }
  }

  async function openDirect (target: FrontTarget, options: CarryOptions): Promise<Socket> {
    const { host, port, signal } = target
    const found = options.pinned !== undefined ? [...options.pinned] : isIP(host) !== 0 ? [host] : await resolvedHere(host, signal, options.engine === true)
    const judged = options.pinned === undefined && options.engine !== true && deps.directAddresses !== undefined
    const addresses = keepResolverOrder(options.engine === true ? dialledAddresses(found) : judged ? await judgedBy(deps.directAddresses, target, found, signal) : found)
    // An address the rule (or, for a name of the engine, the check every dial passes) left out is no address of the name the person can use: say so, not that the name was not found.
    if (addresses.length === 0) throw (judged || options.engine === true) && found.length > 0 ? new RelayRefusal('inside', 403, NAME_NO_PUBLIC_ADDRESS) : new RelayRefusal('not-found')
    for (const address of addresses) {
      let socket: Socket
      try {
        socket = await connectDirect(address, port, signal, deps.upstream)
      } catch {
        if (signal.aborted) throw abandoned()
        continue
      }
      report(target, address, 'DIRECT')
      return socket
    }
    throw new RelayRefusal('unreachable')
  }

  /** What the system is asked about, the connection's own URL first: a pinned address is asked about as an address, so a script of the system never sees the name. */
  async function systemSays (target: FrontTarget, options: CarryOptions): Promise<ProxyAnswer> {
    const urls = [target.url, ...(target.alsoAsk ?? [])]
    if (options.pinned !== undefined) return await answerForConnection(options.pinned.flatMap((address) => urls.map((url) => urlAboutAddress(url, address))), deps.systemAnswer)
    return await answerForConnection(urls, options.engine === true ? deps.engineAnswer ?? deps.systemAnswer : deps.systemAnswer)
  }

  return async (target, options) => {
    let answer: ProxyAnswer
    try {
      answer = await systemSays(target, options)
    } catch {
      throw new RelayRefusal('unsure')
    }
    switch (answer.kind) {
      case 'junk': throw new RelayRefusal('unsure')
      case 'refused': throw new RelayRefusal('refused')
      case 'direct': return await openDirect(target, options)
      case 'proxies':
        // The risk the check guards against is one DNS provider seeing every name through one connection: nothing is looked up here when the name is given to the proxy or the address is known.
        if (options.pinned === undefined && deps.byName !== true && answer.entries.some(onAnonymityPort)) throw new RelayRefusal('anonymity')
        for (const entry of answer.entries) {
          try {
            return await throughProxy(target, entry, options)
          } catch (error) {
            if (!(error instanceof ProxyDown)) throw error
          }
        }
        // Chromium goes on to the `DIRECT` at the end of a list once none of its proxies can be reached.
        if (answer.thenDirect === true && deps.byName === true && deps.ordinaryRoads === true && options.pinned === undefined) return await openDirect(target, options)
        throw new RelayRefusal('unreachable')
    }
  }
}

/** `run` bounded to the connections the relay may carry at once, on the target as Chromium reads it, with a refusal noted for the sheet. */
function bounded<Options> (deps: RelayOpenerDeps, run: (target: FrontTarget, options: Options) => Promise<Socket>): (asked: FrontTarget, options: Options) => Promise<Socket> {
  const maxOpen = deps.maxOpen ?? RELAY_MAX_OPEN
  let active = 0

  function note (target: FrontTarget, error: unknown): void {
    if (error instanceof RelayRefusal && !target.signal.aborted) deps.failures.note(target.host, target.port, error.word)
  }

  return async (asked, options) => {
    const target = asChromiumReads(asked)
    if (target === undefined) throw new RelayRefusal('refused')
    if (active >= maxOpen) {
      const refusal = new RelayRefusal('refused', 503, BUSY)
      note(target, refusal)
      throw refusal
    }
    active += 1
    let counted = true
    const release = (): void => { if (counted) { counted = false; active -= 1 } }
    try {
      const socket = await run(target, options)
      if (socket.destroyed) release()
      else socket.once('close', release)
      return socket
    } catch (error) {
      release()
      note(target, error)
      throw error
    }
  }
}

/** The relay's road for a host the caller decided already, with no check of the name: the name front's dials. */
export function createRelayCarrier (deps: RelayOpenerDeps): RelayCarrier {
  const carry = bounded(deps, roadOf(deps))
  return async (target, options = {}) => await carry(target, options)
}

export function createRelayOpener (deps: RelayOpenerDeps): (target: FrontTarget) => Promise<Socket> {
  const carry = roadOf(deps)
  const found = deps.found ?? isFoundName
  const router = deps.integration?.router ?? NAME_ROUTER
  const open = bounded(deps, async (target: FrontTarget, _options: undefined) => {
    if (found(target.host)) throw new RelayRefusal('refused', 403, FOUND_NAME_REFUSED)
    const { integration } = deps
    // A host on the integration path goes where the chain says, and nowhere else: the relay's own road carries only what the chain gives it.
    if (router.pathOf(target.host) === 'integration') {
      if (integration === undefined) throw new RelayRefusal('refused', 403, ROUTED_NAME_NOT_CARRIED)
      return await integration.open(target, {
        counts: integration.counts,
        pace: integration.pace,
        tunnel: undefined,
        asks: integration.asks,
        ...(integration.clientWaitMs === undefined ? {} : { clientWaitMs: integration.clientWaitMs }),
        dialAddress: async (dialled, address) => await carry(dialled, { pinned: [address] }),
        dialEngine: async (dialled) => await carry(dialled, { engine: true })
      })
    }
    return await carry(target, {})
  })
  return async (asked) => await open(asked, undefined)
}
