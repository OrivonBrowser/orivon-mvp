// Asks the Web3 Score provider the person chose for a page's judged level, by hash bucket
// (docs/architecture/web3-score-provider.md). The address is resolved by the address bar's own
// parser, so every protocol Orivon opens is a protocol a provider can live on.
import { createHash } from 'node:crypto'
import { MAX_SCORE_FILE_BYTES, SCORE_STANDARD, findEvaluation, parseDescriptor } from '../../trust/score-provider.js'
import { isSettled, verdictToShow } from '../../trust/score-provider.js'
import { integrationIdOf } from '../../trust/integration-subject.js'
import type { IntegrationIdentity } from '../../trust/integration-subject.js'
import { isCaip10, isEvmcode } from '../../trust/operation-subject.js'
import type { Evaluation, ProviderDescriptor, ProviderName, ProviderVerdict, ScoreSubject } from '../../trust/score-provider.js'
import { DIRECT_ROUTE } from '../../protocols/route-pace.js'
import type { RoutePace } from '../../protocols/route-pace.js'
import { StallClock } from '../../protocols/gateways/stall.js'
import { directLookupSession, lookupSessionFor } from '../route/lookup-session.js'
import { mainRoutePace } from '../route/main-pace.js'
import { servedByVerifier } from '../../loader/fetch/verifier-origin.js'
import { asOwnRead } from '../../loader/fetch/own-read.js'
import { decideBeforeOwnRead } from '../route/own-read-decision.js'
import { fetchSigningInToNames, ownFetch, ownRequestsTunnelled } from '../route/own-requests.js'
import { fetchThroughRoute } from '../route/routed-fetch.js'
import { namesVerifierHost, refuseWhenProxySees } from '../route/verifier-name-guard.js'
import { readCapped } from './favicon-fetch.js'
import { parseOmniboxInput } from './omnibox.js'

export type FetchedJson =
  | { readonly kind: 'ok', readonly body: unknown }
  | { readonly kind: 'missing' }
  /** `transient`: the fetch did not get an answer (nothing arrived in time, the connection broke, the server was unwell), so asking again may. */
  | { readonly kind: 'failed', readonly reason: string, readonly transient?: true, readonly route?: RoutePace }

export interface ScoreProviderDeps {
  /** The address of the provider this client asks, read on every lookup so a change applies at once. */
  readonly providerAddress: () => string
  readonly isDevEthName: (host: string) => boolean
  /** `origin` is the app the lookup is made for, when it is one: a routed app's lookup goes through its route. */
  readonly fetchJson: (url: string, origin?: string) => Promise<FetchedJson>
  readonly now?: () => number
  /** How long a fetched file is kept before it is asked for again; ten minutes unless a test build says otherwise. */
  readonly answerKeptMs?: number | undefined
  /** Waits `ms`; a test supplies its own. */
  readonly sleep?: (ms: number) => Promise<void>
  /** Where a line for the log (and so for `orivon://report`) goes: the console unless a test says otherwise. */
  readonly log?: (line: string) => void
}

export interface ScoreProviderClient {
  /** The verdict on a website identifier (`sha256:…`, `cid:…`, `arw:…`, `btmh:…`, `btih:…` or `ethfs:…`), `undefined` for a page with none.
   * Past `waitMs` it answers `pending` and the lookup carries on, kept for the next ask. `origin` is the app asked
   * about, so a routed app's lookup leaves through its route. Never throws. */
  readonly verdictFor: (id: string | undefined, waitMs?: number, origin?: string) => Promise<ProviderVerdict>
  /** The verdict on the connection of an installed integration, by the identifier of the content it was pinned from (`connectionIdOf`). Asked, kept and answered as `verdictFor` is, from the provider's `connection/` buckets. */
  readonly connectionVerdictFor: (id: string | undefined, waitMs?: number, origin?: string) => Promise<ProviderVerdict>
  /** What the provider last settled for that connection, without asking; undefined before it did, and after `forget`. */
  readonly connectionSettled: (id: string, origin?: string) => ProviderVerdict | undefined
  /** The provider has yet to answer for the connection of `id`: its first lookup has not ended and nothing was settled before. False once it answered, with a rating, no score or no answer. Asks no one. */
  readonly connectionPending: (id: string, origin?: string) => boolean
  /** The verdict on one integration, by what identifies it (`integrationIdOf`; an identity none of whose forms is well formed is `not-assessable`, never asked about), from the provider's `integration/` buckets. Asked, kept and answered as `verdictFor` is. */
  readonly integrationVerdictFor: (identity: IntegrationIdentity | undefined, waitMs?: number, origin?: string) => Promise<ProviderVerdict>
  /** What the provider last settled for that integration, without asking; undefined before it did, and after `forget`. */
  readonly integrationSettled: (identity: IntegrationIdentity, origin?: string) => ProviderVerdict | undefined
  /** Whether the provider has yet to answer for that integration for the first time: its first lookup is under way and has settled nothing, so a later provider's word may be overturned by what it is about to say. False once it answered, settled or not, and after `forget`; a settled verdict asked for again, or a failure asked for again, is not pending. */
  readonly integrationPending: (identity: IntegrationIdentity, origin?: string) => boolean
  /** The verdict on the contract an operation calls, by its CAIP-10 account (`caip10For`) or by the `evmcode` identifier of a copy of its code (`evmcodeFor`), from the provider's `operation/` buckets; a value that is neither is `not-assessable`, never asked about. Asked and kept as `verdictFor` is, except that no earlier rating is carried over an ask that does not answer. */
  readonly operationVerdictFor: (id: string | undefined, waitMs?: number, origin?: string) => Promise<ProviderVerdict>
  /** The chosen provider's own name; its address when its description cannot be read; undefined with none chosen. Never throws. */
  readonly providerName: (origin?: string) => Promise<string | undefined>
  /** Forgets the verdicts kept for pages, so none is shown when the provider cannot be asked. */
  readonly forget: () => void
}

const ANSWER_KEPT_MS = 10 * 60_000
const FAILURE_KEPT_MS = 60_000
/** What a failure that came for want of an answer on a slow route is kept for: long enough that the shield's asks, which come every few seconds while it waits, get the answer the lookup ended with. */
const SLOW_FAILURE_KEPT_MS = 10_000
/**
 * How many of each subject's last settled verdicts are remembered, each kept apart from the others' so that browsing never evicts a rating.
 * A list of integrations asks for every row on each redraw, so its map must hold more than the rows a profile stores (1024) and the
 * built-ins together: one with fewer places evicts a row the list is about to ask for again.
 */
export const SETTLED_KEPT: Readonly<Record<ScoreSubject, number>> = { website: 256, operation: 256, connection: 64, integration: 2048 }
/**
 * The waits below are written for a direct connection and stretched by the route the lookup travels (../../protocols/route-pace.ts).
 * A fetch of a provider's file waits this long for a first byte.
 */
const FETCH_FIRST_BYTE_MS = 30_000
/** The same for a provider the verifier serves: its answer waits on the verifier's proof of the name and then on reading the file, which together take the better part of a minute even directly. */
const VERIFIED_FIRST_BYTE_MS = 90_000
/** A file that failed for want of an answer is asked again after this, and again after twice that, while the route's patience lasts. */
const RETRY_PAUSE_MS = 2_000
/** The most times one file is asked for, and the longest all the asking may take, before the lookup says it could not be reached. */
const MAX_ASKS = 4
const PATIENCE_MS = 90_000
/** How soon a shield whose provider could not be reached asks again. */
const UNREACHABLE_RETRY_MS = 30_000
/** How many provider-and-reason pairs of skipped functions are remembered, so a provider that sends many kinds of fault cannot grow the map. */
const SKIPS_KEPT = 64
/** The folder a web3-score-manager build puts the provider's files in, under the site that publishes them. */
const PUBLISHED_FOLDER = 'score'

/** The provider's base address with any trailing `/`, query and fragment removed, or undefined
 * when the text names nothing the address bar would open over http(s). */
export function providerBase (address: string, isDevEthName: (host: string) => boolean): string | undefined {
  const parsed = parseOmniboxInput(address, isDevEthName)
  if (parsed.kind !== 'url') return undefined
  const url = new URL(parsed.url)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}

/** Puts `value` last in `map`, the newest, and drops the oldest past `cap`. */
function keepNewest<V> (map: Map<string, V>, key: string, value: V, cap: number): void {
  map.delete(key)
  map.set(key, value)
  if (map.size > cap) map.delete(map.keys().next().value as string)
}

export function bucketOf (id: string, hexChars: number): string {
  return createHash('sha256').update(id, 'utf8').digest('hex').slice(0, hexChars)
}

/** Could not be reached; `retryMs` says when asking again is worth it, only if the fetch did not get an answer, and later on a slower route. */
function unreachable (address: string, failed: Extract<FetchedJson, { kind: 'failed' }>): ProviderVerdict {
  return { status: 'unreachable', address, reason: failed.reason, ...(failed.transient === true && { retryMs: (failed.route ?? DIRECT_ROUTE).wait(UNREACHABLE_RETRY_MS) }) }
}

export type Described =
  | { readonly kind: 'unreachable', readonly verdict: ProviderVerdict }
  | { readonly kind: 'described', readonly base: string, readonly descriptor: ProviderDescriptor }

/**
 * Reads the description of the provider at `address` through `get`, and finds the base its files are under: the address, or its
 * `score/` folder. Every file a provider publishes, a bucket or its block list, is a path under that base.
 */
export async function describeProvider (address: string, isDevEthName: (host: string) => boolean, get: (url: string) => Promise<FetchedJson>): Promise<Described> {
  const typed = providerBase(address, isDevEthName)
  if (typed === undefined) return { kind: 'unreachable', verdict: { status: 'unreachable', address, reason: 'It is not an address Orivon can open.' } }
  const descriptorUrl = `${typed}/provider.json`
  let base = typed
  let fetched = await get(descriptorUrl)
  // A person types the name a provider is known by; web3-score-manager publishes its files in `score/` under it.
  if (fetched.kind === 'missing' && !typed.endsWith(`/${PUBLISHED_FOLDER}`)) {
    const inFolder = await get(`${typed}/${PUBLISHED_FOLDER}/provider.json`)
    if (inFolder.kind !== 'missing') {
      base = `${typed}/${PUBLISHED_FOLDER}`
      fetched = inFolder
    }
  }
  if (fetched.kind === 'missing') return { kind: 'unreachable', verdict: { status: 'unreachable', address, reason: `${descriptorUrl} does not exist.` } }
  if (fetched.kind === 'failed') return { kind: 'unreachable', verdict: unreachable(address, fetched) }
  const descriptor = parseDescriptor(fetched.body)
  if (descriptor === undefined) return { kind: 'unreachable', verdict: { status: 'unreachable', address, reason: `${descriptorUrl} is not an ${SCORE_STANDARD} provider description.` } }
  return { kind: 'described', base, descriptor }
}

export function createScoreProviderClient (deps: ScoreProviderDeps): ScoreProviderClient {
  const now = deps.now ?? Date.now
  const answerKeptMs = deps.answerKeptMs ?? ANSWER_KEPT_MS
  const sleep = deps.sleep ?? (async (ms: number): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, ms) }) })
  const log = deps.log ?? ((line: string) => { console.warn(line) })
  const kept = new Map<string, { readonly at: number, readonly answer: Promise<FetchedJson>, settledAt?: number }>()
  // The last verdict the provider settled per page, which an ask it cannot answer does not withdraw (verdictToShow).
  // Unlike `kept` it does not expire: it is replaced by the next answer the provider does give.
  const settled = new Map<string, ProviderVerdict>()
  const connectionSettled = new Map<string, ProviderVerdict>()
  const integrationSettled = new Map<string, ProviderVerdict>()
  const settledOf = (subject: ScoreSubject): Map<string, ProviderVerdict> => subject === 'connection' ? connectionSettled : subject === 'integration' ? integrationSettled : settled
  // Whether the provider has answered for an integration at all: `asking` from its first lookup until that ends, whatever it came to, `answered` after.
  const integrationAsked = new Map<string, 'asking' | 'answered'>()
  // The same for the connection of an installed integration, which is rated by the content it was pinned from.
  const connectionAsked = new Map<string, 'asking' | 'answered'>()
  const askedOf = (subject: ScoreSubject): Map<string, 'asking' | 'answered'> | undefined => subject === 'connection' ? connectionAsked : subject === 'integration' ? integrationAsked : undefined
  // A lookup begun before `forget` must not write its verdict back afterwards.
  let generation = 0
  // When each provider's skipped functions and name calls were last said, by list and reason: every ask parses the file again, and one line per kept answer is enough.
  const skipsSaid = new Map<string, number>()

  /** One log line for each reason a provider's functions, or its name calls, were skipped, naming the provider and the reason and nothing the provider sent. */
  function saySkips (provider: ProviderName, evaluation: Evaluation): void {
    const lists: ReadonlyArray<readonly [string, readonly string[]]> = [['score-functions', evaluation.skippedFunctions ?? []], ['score-name-calls', evaluation.skippedNameCalls ?? []]]
    const time = now()
    for (const [tag, reasons] of lists) {
      const counts = new Map<string, number>()
      for (const reason of reasons) counts.set(reason, (counts.get(reason) ?? 0) + 1)
      for (const [reason, count] of counts) {
        const key = `${tag} ${provider.address} ${reason}`
        const said = skipsSaid.get(key)
        if (said !== undefined && time - said < answerKeptMs) continue
        keepNewest(skipsSaid, key, time, SKIPS_KEPT)
        log(`[${tag}] ${provider.name}: skipped ${String(count)} (${reason})`)
      }
    }
  }

  function remember (subject: ScoreSubject, key: string, verdict: ProviderVerdict, askedIn: number): ProviderVerdict {
    if (!isSettled(verdict) || askedIn !== generation) return verdict
    keepNewest(settledOf(subject), key, verdict, SETTLED_KEPT[subject])
    return verdict
  }

  /**
   * `deps.fetchJson`, asked again while it fails for want of an answer and the route it travelled has patience left: a
   * slow route (a tunnel still coming up, a name still being proved) answers late, not never. The route is the one the
   * failed answer names, since only the fetch knows which way it left.
   */
  async function patientFetch (url: string, origin: string | undefined): Promise<FetchedJson> {
    const began = now()
    for (let asked = 1; ; asked++) {
      const answer = await deps.fetchJson(url, origin)
      if (answer.kind !== 'failed' || answer.transient !== true || asked >= MAX_ASKS) return answer
      const route = answer.route ?? DIRECT_ROUTE
      const pause = route.wait(RETRY_PAUSE_MS) * asked
      if (now() - began + pause > route.firstWait(PATIENCE_MS)) return answer
      await sleep(pause)
    }
  }

  // One fetch per URL while it is in flight or kept: the shield asks several times a second while a page loads.
  async function cachedFetch (url: string, origin: string | undefined): Promise<FetchedJson> {
    const time = now()
    for (const [key, entry] of kept) if (time - (entry.settledAt ?? entry.at) >= answerKeptMs) kept.delete(key)
    // A routed app's answer is its own: what its route could reach says nothing about a direct fetch, nor the reverse.
    const key = `${origin ?? ''} ${url}`
    let entry = kept.get(key)
    if (entry === undefined) {
      // An answer is kept from when it arrived, not from when it was asked: a fetch that waited a minute for a tunnel is not stale on arrival.
      const made: { at: number, answer: Promise<FetchedJson>, settledAt?: number } = { at: time, answer: patientFetch(url, origin).then((answered) => { made.settledAt = now(); return answered }) }
      entry = made
      kept.set(key, entry)
    }
    const answer = await entry.answer
    // A failure on a slow route says little about the next ask, since the route may have come up: it is kept only long enough
    // for the asks that are waiting on this one to be answered with it, never for a minute.
    const keptFor = answer.kind === 'failed' && answer.transient === true && answer.route?.slow() === true ? SLOW_FAILURE_KEPT_MS : FAILURE_KEPT_MS
    if (answer.kind === 'failed' && now() - (entry.settledAt ?? entry.at) >= keptFor && kept.get(key) === entry) {
      kept.delete(key)
      return await cachedFetch(url, origin)
    }
    return answer
  }

  const describe = async (address: string, origin?: string): Promise<Described> => await describeProvider(address, deps.isDevEthName, async (url) => await cachedFetch(url, origin))

  async function lookup (subject: ScoreSubject, address: string, id: string, origin: string | undefined): Promise<ProviderVerdict> {
    const described = await describe(address, origin)
    if (described.kind === 'unreachable') return described.verdict
    const { base, descriptor } = described
    const provider = { name: descriptor.name, address }
    const bucket = bucketOf(id, descriptor.bucketHexChars)
    const bucketUrl = `${base}/${subject}/${bucket}.json`
    const file = await cachedFetch(bucketUrl, origin)
    if (file.kind === 'missing') return { status: 'no-score', provider }
    if (file.kind === 'failed') return unreachable(address, file)
    const found = findEvaluation(file.body, subject, bucket, id)
    if (found.kind === 'malformed') return { status: 'unreachable', address, reason: `${bucketUrl}: ${found.reason}.` }
    if (found.kind === 'found') saySkips(provider, found.evaluation)
    return found.kind === 'none' ? { status: 'no-score', provider } : { status: 'judged', provider, evaluation: found.evaluation }
  }

  // The settled verdicts of a page, of an integration's connection and of the integration itself are told apart by subject: one identifier names the content of the first two.
  const keyOf = (subject: ScoreSubject, origin: string | undefined, address: string, id: string): string => `${subject} ${origin ?? ''} ${address} ${id}`

  async function verdictOf (subject: ScoreSubject, id: string | undefined, waitMs: number | undefined, origin: string | undefined): Promise<ProviderVerdict> {
    const address = deps.providerAddress().trim()
    if (address === '') return { status: 'off' }
    if (id === undefined) return { status: 'not-assessable', address }
    const key = keyOf(subject, origin, address, id)
    const askedIn = generation
    const asked = askedOf(subject)
    const firstAsk = asked !== undefined && !asked.has(key)
    if (firstAsk) keepNewest(asked, key, 'asking', SETTLED_KEPT[subject])
    // An operation is shown as the provider rates it now or as not rated: a level the provider has since lowered must not be read from memory over a signature.
    const carriesLast = subject !== 'operation'
    const answer = lookup(subject, address, id, origin).then((verdict) => carriesLast ? remember(subject, key, verdict, askedIn) : verdict).finally(() => { if (firstAsk && askedIn === generation) keepNewest(asked, key, 'answered', SETTLED_KEPT[subject]) })
    const toShow = (verdict: ProviderVerdict): ProviderVerdict => carriesLast ? verdictToShow(verdict, settledOf(subject).get(key)) : verdict
    if (waitMs === undefined) return toShow(await answer)
    let timer: ReturnType<typeof setTimeout> | undefined
    const pending = new Promise<ProviderVerdict>((resolve) => { timer = setTimeout(() => { resolve({ status: 'pending', address }) }, waitMs) })
    try {
      return toShow(await Promise.race([answer, pending]))
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    forget: () => { generation += 1; settled.clear(); connectionSettled.clear(); integrationSettled.clear(); integrationAsked.clear(); connectionAsked.clear() },
    async providerName (origin) {
      const address = deps.providerAddress().trim()
      if (address === '') return undefined
      try {
        const described = await describe(address, origin)
        return described.kind === 'described' ? described.descriptor.name : address
      } catch {
        return address
      }
    },
    verdictFor: async (id, waitMs, origin) => await verdictOf('website', id, waitMs, origin),
    connectionVerdictFor: async (id, waitMs, origin) => await verdictOf('connection', id, waitMs, origin),
    operationVerdictFor: async (id, waitMs, origin) => await verdictOf('operation', id !== undefined && (isCaip10(id) || isEvmcode(id)) ? id : undefined, waitMs, origin),
    connectionSettled: (id, origin) => connectionSettled.get(keyOf('connection', origin, deps.providerAddress().trim(), id)),
    connectionPending: (id, origin) => {
      const key = keyOf('connection', origin, deps.providerAddress().trim(), id)
      return !connectionSettled.has(key) && connectionAsked.get(key) !== 'answered'
    },
    integrationVerdictFor: async (identity, waitMs, origin) => await verdictOf('integration', identity === undefined ? undefined : integrationIdOf(identity), waitMs, origin),
    integrationSettled: (identity, origin) => {
      const id = integrationIdOf(identity)
      return id === undefined ? undefined : integrationSettled.get(keyOf('integration', origin, deps.providerAddress().trim(), id))
    },
    integrationPending: (identity, origin) => {
      const id = integrationIdOf(identity)
      if (id === undefined) return false
      const key = keyOf('integration', origin, deps.providerAddress().trim(), id)
      return !integrationSettled.has(key) && integrationAsked.get(key) !== 'answered'
    }
  }
}

// net.fetch, not Node's fetch: only Chromium's stack honours the resolver rules that send `.eth`
// and `*.orivon` to the verifier. Imported dynamically, as favicon-fetch.ts's header explains. Redirects
// are followed because an `ipfs://` address is first served at a path that redirects to its own origin.
export async function netFetchJson (url: string, origin?: string): Promise<FetchedJson> {
  const { net } = await import('electron')
  // A routed app's lookup leaves through its route's session; when that cannot be had, it does not leave at all.
  let routed: Awaited<ReturnType<typeof lookupSessionFor>>
  try {
    routed = origin === undefined ? undefined : await lookupSessionFor(origin)
  } catch {
    return { kind: 'failed', reason: `${url} could not be reached through this app's route.` }
  }
  // A lookup through the tunnel is given the tunnel's time, and may wait for it to come up; one that leaves the ordinary way is not.
  // A provider the verifier serves (a .eth name, an ipfs:// address) is read by the verifier host, which leaves by the tunnel too while the whole browser is on it.
  const pace = mainRoutePace(routed !== undefined || (ownRequestsTunnelled() && (origin === undefined || servedByVerifier(url))))
  const firstByte = servedByVerifier(url) ? VERIFIED_FIRST_BYTE_MS : FETCH_FIRST_BYTE_MS
  const clock = new StallClock({ firstByteMs: pace.firstWait(firstByte), stallMs: pace.stallMs(), capMs: pace.firstWait(firstByte) + pace.transferMs(MAX_SCORE_FILE_BYTES) })
  const began = Date.now()
  try {
    const init = { credentials: 'omit', redirect: 'follow', cache: 'no-store', signal: clock.signal } as const
    // With no route and the whole browser on the tunnel, the default session is the tunnel's: a site set to off is asked about on the system's proxy.
    // A lookup about no origin (an install, an update check) follows the default, as Orivon's own requests do: through the tunnel while it is on.
    const direct = routed === undefined && origin !== undefined ? directLookupSession() : undefined
    // A provider the verifier serves is read on this computer; a proxy that would carry the request is never asked about it.
    const ordinary = async (target: string, options?: RequestInit): Promise<Response> => {
      if (namesVerifierHost(target)) {
        await refuseWhenProxySees(direct ?? (await import('electron')).session.defaultSession, target)
        // The front of the session decides a name nobody has decided before the mark is given, so that the verifier does not hand the read to the shell's copy of it.
        await decideBeforeOwnRead(direct, target)
      }
      // Read from the verifier, as the provider's name is, never answered by the handler of an app that happens to be served at that name.
      const sent = { ...options, headers: asOwnRead(target, Object.fromEntries(new Headers(options?.headers))) }
      return direct !== undefined ? await direct.fetch(target, sent) : await fetchSigningInToNames(async (url, init) => await net.fetch(url, init))(target, sent)
    }
    // `ownFetch` leaves by the tunnel's own fetch while the browser is on the tunnel, which never calls `ordinary`: a read about no origin is handed the mark in its headers, once the default session's front (the tunnel's then) has decided a name nobody has.
    const marked = async (target: string, options: RequestInit): Promise<RequestInit> => {
      if (!servedByVerifier(target)) return options
      await decideBeforeOwnRead(undefined, target)
      return { ...options, headers: asOwnRead(target, Object.fromEntries(new Headers(options.headers))) }
    }
    const response = routed !== undefined ? await fetchThroughRoute(net, routed, url, init.signal) : origin === undefined ? await ownFetch(ordinary)(url, await marked(url, init)) : await ordinary(url, init)
    clock.progress()
    if (response.status === 404) return { kind: 'missing' }
    if (!response.ok) {
      // A server that is unwell, or the verifier's own answer that a name could not be read yet, may answer when asked again.
      const unwell = response.status >= 500 || response.status === 429 || response.status === 408
      return { kind: 'failed', reason: `${url} answered ${String(response.status)}.`, route: pace, ...(unwell && { transient: true as const }) }
    }
    pace.observeFirstByte(Date.now() - began)
    const bytes = await readCapped(response.body, MAX_SCORE_FILE_BYTES, () => { clock.progress() })
    if (bytes === null) return { kind: 'failed', reason: `${url} is larger than 1 MiB.` }
    return { kind: 'ok', body: JSON.parse(new TextDecoder().decode(bytes)) }
  } catch (error) {
    if (error instanceof SyntaxError) return { kind: 'failed', reason: `${url} is not JSON.` }
    const why = clock.reason === 'first-byte' ? `did not answer within ${String(Math.round(pace.firstWait(firstByte) / 1000))} seconds` : clock.reason !== undefined ? 'stopped answering' : 'could not be reached'
    return { kind: 'failed', reason: `${url} ${why}.`, transient: true, route: pace }
  } finally {
    clock.finish()
  }
}
