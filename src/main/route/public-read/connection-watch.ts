// What a request connected to, judged before its page is read. The fence of `address-fence.ts` judges the addresses a name resolves to; the network stack then
// resolves the name again for the request, and a name whose answer changes between the two (a record with no lifetime) can pass the first and connect to
// this computer or a local network in the second. The browser reports the address each response came from, and this judges it with the same rule as the
// fence: a response that came from anywhere but a public address is cancelled unread and the read is `unavailable`. A request that leaves by a proxy is
// told by its road (`proxy-road.ts`): refused before it is sent when the proxy is inside, and otherwise judged as far as the proxy's own address allows. On the
// pinned road the browser's report is the proxy's address and says nothing, so the request is made by the caller's own send and this watches what the pinned
// endpoint connected to instead (`watchPinned`): the address it was pinned to, and no other.
// A caller whose request carries a credential also gives `reach`, the lookup of the name, which runs before anything is sent on the road that leaves by the server.
// Electron-free: what reports an address, the road of a request and the lookup are handed in by the installers (`session-ledger.ts`,
// `../../standards/install-web-fetch.ts`, `../install-hosted-roads.ts`).
import { canonicalAddress, isPublicUnicast } from '../../../broker/policy/address.js'
import type { PinnedEndpoint } from '../name-relay/pinned-endpoint.js'
import type { OwnFetch } from '../own-requests.js'
import type { ReachRefusal } from './address-fence.js'
import type { ReadRoad } from './proxy-road.js'

/** How long a response waits for the browser to say where it came from, before it is taken as not said. */
const OBSERVE_MS = 3_000

export type ConnectVerdict =
  | { readonly kind: 'public' }
  /** A response came from an address that is not a public one. */
  | { readonly kind: 'inside' }
  /** None of the responses of the request said where it came from. */
  | { readonly kind: 'unobserved' }

/** The reports a request gets, from the moment it is made to the moment it is let go. */
export interface ConnectWatch {
  /** What the request connected to; waits for the report while there is none, until `signal` fires or the wait runs out. */
  verdict: (signal?: AbortSignal) => Promise<ConnectVerdict>
  stop: () => void
}

export interface ConnectLedger {
  /** Starts listening for the reports about `url` (the address as asked for, a fragment aside). */
  watch: (url: string) => ConnectWatch
  /** The browser says a response to `url` came from `address`, or from one it did not name. */
  reached: (url: string, address: string | undefined) => void
  /** Whether a request for `url` is being watched: what the browser's listener asks before it hands a report on. */
  watching: (url: string) => boolean
}

export interface ConnectLedgerOptions {
  /** Called when the first request is watched; the function it returns is called when the last is let go. It puts the listener of reports in place. */
  readonly attach?: () => () => void
  /** An address that is let through though it is not public, for a name a test stands in for. Never set outside a build that carries the test seam. */
  readonly standsFor?: (url: string, address: string) => boolean
  readonly waitMs?: number
}

/** The address of a request as the browser reports it: the one it was asked for, with no fragment, which no request carries. */
function keyOf (url: string): string {
  try {
    const parsed = new URL(url)
    parsed.hash = ''
    return parsed.href
  } catch {
    return url
  }
}

interface Entry {
  readonly key: string
  /** `null`: a response was reported with no address. */
  readonly seen: Array<string | null>
  readonly wake: Set<() => void>
}

export function createConnectLedger ({ attach, standsFor, waitMs = OBSERVE_MS }: ConnectLedgerOptions = {}): ConnectLedger {
  const active = new Set<Entry>()
  let detach: (() => void) | undefined

  const judge = (entry: Entry): ConnectVerdict => {
    if (entry.seen.some((address) => address !== null && !isPublicUnicast(address) && standsFor?.(entry.key, address) !== true)) return { kind: 'inside' }
    return entry.seen.length > 0 && entry.seen.every((address) => address !== null) ? { kind: 'public' } : { kind: 'unobserved' }
  }

  return {
    watching: (url) => { const key = keyOf(url); return [...active].some((entry) => entry.key === key) },
    reached (url, address) {
      const key = keyOf(url)
      for (const entry of active) {
        if (entry.key !== key) continue
        entry.seen.push(address === undefined || address === '' ? null : address)
        for (const wake of [...entry.wake]) wake()
      }
    },
    watch (url) {
      const entry: Entry = { key: keyOf(url), seen: [], wake: new Set() }
      active.add(entry)
      if (active.size === 1 && attach !== undefined) detach = attach()
      return {
        async verdict (signal) {
          if (entry.seen.length === 0) {
            await new Promise<void>((resolve) => {
              const timer = setTimeout(resolve, waitMs)
              const done = (): void => { clearTimeout(timer); signal?.removeEventListener('abort', done); entry.wake.delete(done); resolve() }
              entry.wake.add(done)
              if (signal?.aborted === true) done()
              else signal?.addEventListener('abort', done, { once: true })
            })
          }
          return judge(entry)
        },
        stop () {
          if (!active.delete(entry)) return
          if (active.size === 0) { detach?.(); detach = undefined }
        }
      }
    }
  }
}

/** `connected-inside`: a response came from an address that is not public. `unobserved`: the browser could not say where it came from. */
export type ConnectedOutcome = 'connected-inside' | 'unobserved'

/** The request connected to an address the person's own computer or network holds, or the browser could not say where it connected: raised in place of the response, which is cancelled unread. */
export class ConnectedInside extends Error {
  constructor (readonly outcome: ConnectedOutcome) {
    super(outcome)
    this.name = 'ConnectedInside'
  }
}

/** The read is refused because the proxy it would leave by is on this computer or a local network: raised before any request is made. */
export class ProxyInside extends Error {
  readonly outcome = 'proxy' as const
  constructor () {
    super('proxy')
    this.name = 'ProxyInside'
  }
}

/** The name of a request led nowhere public when it was looked up, or the lookup failed: raised before any request is made. */
export class ReachRefused extends Error {
  constructor (readonly outcome: ReachRefusal) {
    super(outcome)
    this.name = 'ReachRefused'
  }
}

/** What a pinned endpoint connected to for one host and port, from the moment a request is made to the moment it is let go. */
export interface PinnedWatch {
  /** Whether the endpoint connected to an address other than the pinned one since the watch began. Nothing reported is not moved: see `watchPinned`. */
  readonly moved: () => boolean
  readonly stop: () => void
}

/** A host as the endpoint names it in a report and as a caller names it in a URL: no brackets, no trailing dot, lower case. */
const hostKey = (host: string): string => host.replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '').toLowerCase()

/**
 * Listens to `endpoint` for the connections it makes to `host` and `port`, and says whether any was to an address other than `pinned` (in any spelling of it).
 * The endpoint connects to a pinned address and to nothing else, and reports a connection before a byte of the response can arrive, so a report of another address
 * means the pin changed under the request. No report at all is not a refusal: a response that rode a connection the endpoint made earlier has no report of its own,
 * and that connection was made to an address a caller pinned after judging it, as the endpoint makes no other.
 */
export function watchPinned (endpoint: Pick<PinnedEndpoint, 'onConnected'>, host: string, port: number, pinned: string): PinnedWatch {
  const wanted = canonicalAddress(pinned)
  const key = hostKey(host)
  let moved = false
  const stop = endpoint.onConnected((report) => {
    if (hostKey(report.host) !== key || report.port !== port) return
    if (wanted === null || canonicalAddress(report.address) !== wanted) moved = true
  })
  return { moved: () => moved, stop }
}

export interface ConnectionCheck {
  readonly ledger: ConnectLedger
  /**
   * The road the request for `url` leaves by, asked once before it is sent. `server`: the response's address is the page's own and is judged. `proxied`: it is a
   * proxy's on a public host, so only a response from an inside address is refused. `unjudged`: a tunnel's front, whose far end resolves the name. `inside-proxy`:
   * the request is not sent. `pinned`: the request is made by `pinned`.
   */
  readonly road: (url: string) => Promise<ReadRoad>
  /**
   * The send of the `pinned` road: it looks the name up, judges and pins the address, makes the request and watches what the endpoint connected to
   * (`watchPinned`), so nothing is watched here for it. A road named `pinned` with no such send sends nothing.
   */
  readonly pinned?: OwnFetch
  /**
   * Asked once, after the road and before the request is made, for a request that leaves by the server's own road (`server`), where this computer
   * resolves the name: why the name leads nowhere public, or undefined. A proxy or a tunnel resolves the name elsewhere, so nothing is asked of those.
   * Without it, only the address a response came from is judged.
   */
  readonly reach?: (url: string) => Promise<ReachRefusal | undefined>
}

/** `pending`, or the reason `signal` fired when it fires first. */
async function until<T> (pending: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return await pending
  if (signal.aborted) throw signal.reason
  let leave: (() => void) | undefined
  const left = new Promise<never>((_resolve, reject) => {
    leave = () => { reject(signal.reason) }
    signal.addEventListener('abort', leave, { once: true })
  })
  try {
    return await Promise.race([pending, left])
  } finally {
    if (leave !== undefined) signal.removeEventListener('abort', leave)
  }
}

/**
 * `send`, with each response judged by the address it came from before it is handed on; a response that came from inside is cancelled and raises
 * `ConnectedInside`, and a proxy inside raises `ProxyInside` with nothing sent. When `reach` is given, a name that leads inside raises `ReachRefused` with
 * nothing sent either. A request on the `pinned` road is made by `pinned` alone.
 */
export function connectionChecked (send: OwnFetch, { ledger, road, reach, pinned }: ConnectionCheck): OwnFetch {
  return async (url, init) => {
    const leaves = await until(road(url), init?.signal ?? undefined)
    if (leaves === 'inside-proxy') throw new ProxyInside()
    if (leaves === 'pinned') {
      if (pinned === undefined) throw new ReachRefused('unresolved')
      return await pinned(url, init)
    }
    if (leaves === 'server' && reach !== undefined) {
      const refusal = await until(reach(url), init?.signal ?? undefined)
      if (refusal !== undefined) throw new ReachRefused(refusal)
    }
    const watch = ledger.watch(url)
    try {
      const response = await send(url, init)
      if (leaves === 'unjudged') return response
      const verdict = await watch.verdict(init?.signal ?? undefined)
      if (verdict.kind === 'public' || (leaves === 'proxied' && verdict.kind === 'unobserved')) return response
      await response.body?.cancel().catch(() => undefined)
      throw new ConnectedInside(verdict.kind === 'inside' ? 'connected-inside' : 'unobserved')
    } finally {
      watch.stop()
    }
  }
}
