// How a local node turns a host name into addresses: over DNS-over-HTTPS
// first, so a resolver that hijacks a name cannot steer the node's TLS at a
// server that is not the one named, and through the system resolver when no DoH
// endpoint has answered in time, so a network that blocks DoH still works. What
// the system resolver says then is not taken on trust: an address that is not
// public, or a server whose certificate is for another name, is a filter's
// answer, and the name is asked over DoH again with more patience. A lookup is
// kept short where nothing answers: the node's WebAssembly has one thread, and
// everything else it does waits for it. A node that runs through a tunnel has
// no system resolver (`system` absent): a name DoH could not answer is
// unresolved, never asked of this computer. This file only fetches addresses;
// node-net.ts decides which of them may be dialled, exactly as for the system
// resolver's answers.

import type { LookupAddress } from '../../contracts/index.js'
import { canonicalAddress, isPublicUnicast } from '../../broker/policy/address.js'
import { fail } from '../../broker/errors.js'
import { allowlisted } from '../gateways/allowlisted-fetch.js'
import type { WebFetch } from '../gateways/allowlisted-fetch.js'
import type { NodeDnsReading } from './protocol.js'
import { DnsStatusFailure, dohHostAddresses } from '../gateways/doh-query.js'

/** Shortest and longest time an answer is kept: the DNS TTL, clamped. */
export const MIN_TTL_SECONDS = 10
export const MAX_TTL_SECONDS = 300
/** Names remembered at once; the oldest is dropped first. */
export const MAX_CACHED_NAMES = 256
/** After every endpoint failed, the system resolver answers alone for a while: longer after each failure in a row, up to `DOH_PAUSE_MS`. */
export const DOH_PAUSE_MS = 60_000
export const DOH_PAUSE_STEPS_MS: readonly number[] = [3_000, 10_000, 30_000, DOH_PAUSE_MS]
/** A name both record types say has no address is remembered this long, so a retry storm does not become a query storm. */
export const NEGATIVE_TTL_SECONDS = 30
/** How long an address whose certificate could not be asked for is taken as it is: a peer of the node's says nothing on that port, and the check would hold each lookup of its name for its whole time. */
export const UNTOLD_TTL_SECONDS = 60
/** Past the 5 seconds a resolver with a dead first server takes to find the endpoint itself. */
const QUERY_TIMEOUT_MS = 8_000
/** How long each endpoint gets when the system resolver's answer was found to be wrong. */
export const PATIENT_QUERY_TIMEOUT_MS = 10_000
/** How long DoH has for a name before the system resolver is asked too: past what a new connection takes with round trips of 600 ms. */
export const HEAD_START_MS = 2_500
/** The same while DoH's last try failed: enough for an endpoint that is back, and little for one that is not. */
export const RETRY_HEAD_START_MS = 500
/** After a patient try failed as well, a name the system resolver answers wrongly is given up on at once, and DoH is tried beside that this often. */
export const GIVEN_UP_MS = 30_000

export interface NodeLookupOptions {
  /** The DNS-over-HTTPS endpoints, as main hands them over; none means the system resolver only. */
  readonly endpoints: readonly string[]
  /** The process's own fetch: the only requests it makes are to `endpoints`. */
  readonly fetch: WebFetch
  /** The system resolver, asked when no endpoint answered; absent for a node routed through a tunnel, which then has no other way to look a name up. */
  readonly system?: (hostname: string) => Promise<readonly LookupAddress[]>
  /** Whether the server at a system resolver's address has a certificate for `hostname`; undefined when it cannot be told. */
  readonly certifies?: (address: string, hostname: string) => Promise<boolean | undefined>
  readonly log?: (line: string) => void
  /** Told when an answer's source changes, one of this computer's answers is dropped, or DNS-over-HTTPS starts or stops resting. */
  readonly report?: (reading: NodeDnsReading) => void
  readonly now?: () => number
  readonly queryTimeoutMs?: number
  /** Test seam: how long DoH has before the system resolver is asked too. */
  readonly headStartMs?: number
}

interface Cached {
  readonly answers: readonly LookupAddress[]
  readonly until: number
}

/** What the system resolver said: addresses that can be used, a filter's answer and what shows it, or its error. */
type SystemSaid = { readonly answers?: readonly LookupAddress[], readonly wrong?: 'certificate' | 'address', readonly error?: unknown }

/** What `asked` came to within `ms`. It is never left to reject unheard. */
async function within<T extends object> (asked: Promise<T>, ms: number): Promise<T | 'failed' | 'waiting'> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<'waiting'>((resolve) => { timer = setTimeout(() => { resolve('waiting') }, ms) })
  try {
    return await Promise.race([asked.catch(() => 'failed' as const), late])
  } finally {
    clearTimeout(timer)
  }
}

export function createNodeLookup (options: NodeLookupOptions): (hostname: string) => Promise<readonly LookupAddress[]> {
  if (options.endpoints.length === 0) {
    if (options.system === undefined) throw new Error('a node with no system resolver needs DNS-over-HTTPS endpoints')
    return options.system
  }
  const now = options.now ?? Date.now
  const doh = allowlisted(options.endpoints, options.fetch, 'a local node')
  const cache = new Map<string, Cached>()
  const inFlight = new Map<string, Promise<readonly LookupAddress[]>>()
  let pausedUntil = 0
  let failures = 0
  /** When the last rest began. A name asked before it that fails later has met the same outage, and makes the rest no longer. */
  let restingSince = 0
  let trying = false
  /** When a name the system resolver answers wrongly may try DoH again, since a patient try failed; 0 while none has. */
  let givenUpUntil = 0
  /** Names whose DoH query has had its head start and is still silent. */
  let unheard = 0
  const verdicts = new Map<string, { readonly right: boolean, readonly until: number }>()
  const log = options.log ?? (() => {})
  let lastAnswer: NodeDnsReading['lastAnswer'] = null
  let changes = 0
  let notPublic = 0
  let wrongCertificate = 0

  function report (): void {
    options.report?.({ lastAnswer, changes, notPublic, wrongCertificate, restingMs: Math.max(0, pausedUntil - now()) })
  }

  function answeredBy (source: 'secure' | 'system'): void {
    if (lastAnswer === source) return
    if (lastAnswer !== null) changes += 1
    lastAnswer = source
    report()
  }

  async function ask (hostname: string, timeoutMs = options.queryTimeoutMs ?? QUERY_TIMEOUT_MS): Promise<readonly LookupAddress[]> {
    const { addresses: found, complete } = await dohHostAddresses(options.endpoints, doh, hostname, new AbortController().signal, timeoutMs)
    const rested = failures > 0
    failures = 0
    pausedUntil = 0
    givenUpUntil = 0
    if (rested) report()
    answeredBy('secure')
    const seen = new Set<string>()
    const answers: LookupAddress[] = []
    let ttl = found.length === 0 ? NEGATIVE_TTL_SECONDS : MAX_TTL_SECONDS
    for (const { address, family, ttlSeconds } of found) {
      if (seen.has(address)) continue
      seen.add(address)
      answers.push({ address, family })
      if (ttlSeconds !== undefined) ttl = Math.min(ttl, ttlSeconds)
    }
    // A family that could not be asked may hold the address the node needs, so what the other said is used once and not kept.
    if (complete) {
      if (cache.size >= MAX_CACHED_NAMES) cache.delete(cache.keys().next().value as string)
      cache.set(hostname, { answers, until: now() + 1000 * Math.max(MIN_TTL_SECONDS, ttl) })
    }
    return answers
  }

  /** Whether the certificate at `address` is for another name, remembered for a while so that a paused lookup asks no server twice. */
  async function misnamed (address: string, hostname: string): Promise<boolean> {
    const key = `${hostname} ${address}`
    const known = verdicts.get(key)
    if (known !== undefined && known.until > now()) return !known.right
    const right = await options.certifies?.(address, hostname)
    if (verdicts.size >= MAX_CACHED_NAMES) verdicts.delete(verdicts.keys().next().value as string)
    verdicts.set(key, { right: right !== false, until: now() + 1000 * (right === undefined ? UNTOLD_TTL_SECONDS : MAX_TTL_SECONDS) })
    return right === false
  }

  /** What the system resolver says of a name, and whether it can be used. Never rejects. */
  async function askSystem (hostname: string, system: NonNullable<NodeLookupOptions['system']>): Promise<SystemSaid> {
    try {
      const answers = await system(hostname)
      const [first] = answers
      // A name with no dot is this computer's or this network's own.
      if (first === undefined || !hostname.includes('.')) return { answers }
      const open = answers.every(({ address }) => { const canonical = canonicalAddress(address); return canonical !== null && isPublicUnicast(canonical) })
      return open && !await misnamed(first.address, hostname) ? { answers } : { wrong: open ? 'certificate' : 'address' }
    } catch (error) {
      return { error }
    }
  }

  /** DoH's word on a name the system resolver answers wrongly: on the try under way, and on a second, more patient one. Once that has failed too, no name waits for it until DoH has answered something. */
  async function askAgain (hostname: string, wrong: 'certificate' | 'address', asked?: Promise<readonly LookupAddress[]>): Promise<readonly LookupAddress[]> {
    if (wrong === 'certificate') wrongCertificate += 1
    else notPublic += 1
    report()
    log(`this computer's DNS answers ${hostname} with ${wrong === 'certificate' ? "another name's server" : 'an address that is not public'}, so it is asked over DNS-over-HTTPS again`)
    const patient = async (): Promise<readonly LookupAddress[]> => await ask(hostname, PATIENT_QUERY_TIMEOUT_MS)
    try {
      if (asked === undefined && givenUpUntil > 0) {
        if (now() >= givenUpUntil) {
          givenUpUntil = now() + GIVEN_UP_MS
          patient().catch(() => {})
        }
        throw new Error('none has answered for a while')
      }
      return await Promise.any([patient(), ...(asked === undefined ? [] : [asked])])
    } catch (error) {
      const why: unknown = error instanceof AggregateError ? error.errors[0] : error
      if (givenUpUntil === 0 && !(why instanceof DnsStatusFailure)) givenUpUntil = now() + GIVEN_UP_MS
      log(`and DNS-over-HTTPS gave no answer for ${hostname}: ${why instanceof Error ? why.message : String(why)}`)
      throw wrong === 'certificate' ? fail('unreachable', `could not resolve ${hostname}`) : fail('denied', 'the node reaches public addresses only')
    }
  }

  /** `ask`, resting DoH for every name when no endpoint answered. */
  async function secure (hostname: string): Promise<readonly LookupAddress[]> {
    const begun = now()
    try {
      return await ask(hostname)
    } catch (error) {
      // A name the providers cannot answer says nothing about the providers: only they failing pauses DoH for every name.
      if (!(error instanceof DnsStatusFailure) && begun >= restingSince) {
        const pause = DOH_PAUSE_STEPS_MS[Math.min(failures, DOH_PAUSE_STEPS_MS.length - 1)] ?? DOH_PAUSE_MS
        failures += 1
        restingSince = now()
        pausedUntil = restingSince + pause
        report()
        log(`DNS-over-HTTPS does not answer, so this computer's DNS answers for ${String(pause / 1000)} s (${error instanceof Error ? error.message : String(error)})`)
      }
      throw error
    }
  }

  async function resolve (hostname: string): Promise<readonly LookupAddress[]> {
    const { system } = options
    if (system === undefined) return await ask(hostname)
    // After a failure one name at a time tries DoH again, so the others do not wait with it.
    const retrying = failures > 0
    let asked: Promise<readonly LookupAddress[]> | undefined
    if (now() >= pausedUntil && !(retrying && trying)) {
      if (retrying) trying = true
      asked = secure(hostname).finally(() => { if (retrying) trying = false })
      const started = await within(asked, options.headStartMs ?? (retrying || unheard > 0 ? RETRY_HEAD_START_MS : HEAD_START_MS))
      if (started !== 'failed' && started !== 'waiting') return started
      if (started === 'failed') asked = undefined
    }
    const said = askSystem(hostname, system)
    if (asked !== undefined) {
      unheard += 1
      const heard = asked.finally(() => { unheard -= 1 }).then((secured) => ({ secured }), () => undefined)
      // Whichever is first, but for an answer of the system resolver that does not stand.
      const first = await Promise.race([heard, said])
      if (first !== undefined && 'secured' in first) return first.secured
    }
    const { answers, wrong, error } = await said
    if (wrong !== undefined) return await askAgain(hostname, wrong, asked)
    if (answers === undefined || answers.length === 0) {
      const secured = await asked?.catch(() => undefined)
      if (secured !== undefined) return secured
      if (answers === undefined) throw error
    } else answeredBy('system')
    return answers
  }

  return async (hostname) => {
    const key = hostname.toLowerCase()
    const cached = cache.get(key)
    if (cached !== undefined && cached.until > now()) return cached.answers
    let pending = inFlight.get(key)
    if (pending === undefined) {
      pending = resolve(key).finally(() => { inFlight.delete(key) })
      inFlight.set(key, pending)
    }
    return await pending
  }
}
