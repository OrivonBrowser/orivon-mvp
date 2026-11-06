// What a request connected to, judged before its page is read. The fence of `target.ts` judges the addresses a name resolves to; the network stack then
// resolves the name again for the request, and a name whose answer changes between the two (a record with no lifetime) can pass the first and connect to
// this computer or a local network in the second. The browser reports the address each response came from, and this judges it with the same rule as the
// fence: a response that came from anywhere but a public address is cancelled unread and the read is `unavailable`. Electron-free: what reports an
// address, and which requests it can speak for, are handed in by `install-web-fetch.ts`.
import { isPublicUnicast } from '../../../broker/policy/address.js'
import type { OwnFetch } from '../../route/own-requests.js'
import type { ReadOutcome } from './fetch-record.js'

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

/** The request connected to an address the person's own computer or network holds, or the browser could not say where it connected: raised in place of the response, which is cancelled unread. */
export class ConnectedInside extends Error {
  constructor (readonly outcome: Extract<ReadOutcome, 'connected-inside' | 'unobserved'>) {
    super(outcome)
    this.name = 'ConnectedInside'
  }
}

export interface ConnectionCheck {
  readonly ledger: ConnectLedger
  /**
   * Whether the connection of the response is the page's own: false when the request left for a tunnel's front or a proxy, which is the address the
   * browser connected to and which resolves the name at its far end, so no address of the page's server is there to judge.
   */
  readonly applies: (url: string) => Promise<boolean>
}

/** `send`, with each response judged by the address it came from before it is handed on; a response that came from inside is cancelled and raises `ConnectedInside`. */
export function connectionChecked (send: OwnFetch, { ledger, applies }: ConnectionCheck): OwnFetch {
  return async (url, init) => {
    const watch = ledger.watch(url)
    try {
      const response = await send(url, init)
      if (!await applies(url)) return response
      const verdict = await watch.verdict(init?.signal ?? undefined)
      if (verdict.kind === 'public') return response
      await response.body?.cancel().catch(() => undefined)
      throw new ConnectedInside(verdict.kind === 'inside' ? 'connected-inside' : 'unobserved')
    } finally {
      watch.stop()
    }
  }
}
