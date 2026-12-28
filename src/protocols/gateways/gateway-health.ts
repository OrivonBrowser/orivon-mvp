// Per-gateway cooldown bookkeeping: how long a gateway sits out after
// answering badly, decided from the outcome alone. Pure -- no fetch, no
// clock of its own (the caller's `now` makes this testable without waiting
// on a real timer). Owns no list of gateways; gateways.ts keeps one record
// per gateway and asks this what to do with it.

/** What one request to a gateway came back as, already classified by the
 * caller (askGateway, gateways.ts) -- this module never inspects a
 * response itself. */
export type GatewayOutcome =
  /** `latencyMs`: from the request leaving to the whole answer read, when the caller timed it. */
  | { readonly kind: 'ok', readonly latencyMs?: number }
  /** A 429, or a 503 that named a retry time. `retryAfterMs` is what the server asked for; none, or 0, cools by the backoff. */
  | { readonly kind: 'rate-limited', readonly retryAfterMs: number | undefined }
  /** Refused, reset, timed out connecting, or a TLS failure -- the gateway
   * never answered at all. */
  | { readonly kind: 'unreachable' }
  /** Connected and sent nothing back before the request's own deadline. */
  | { readonly kind: 'timeout' }
  /** Answered with a 500, 502, 503 (no Retry-After) or 504: the gateway is
   * reachable but unwell, which usually passes within seconds. Cools it
   * briefly, so another pass over the gateways does not start at once. */
  | { readonly kind: 'server-error' }
  /** Answered, just not with this block/record -- a 404, any other status
   * outside 2xx, or a body over the size limit. Not a strike: the gateway
   * is reachable and behaving, it simply doesn't have this one. */
  | { readonly kind: 'miss' }

const RATE_LIMIT_BASE_MS = 1_000
const RATE_LIMIT_CAP_MS = 15_000
const SERVER_ERROR_BASE_MS = 500
const SERVER_ERROR_CAP_MS = 5_000
const UNREACHABLE_BASE_MS = 2_000
const UNREACHABLE_CAP_MS = 60_000
/** One timeout alone is filebase's own observed shape here: it hangs on a
 * block it doesn't have while answering everything else fine. Only a
 * SECOND one with no success in between earns a cooldown. */
const TIMEOUTS_BEFORE_COOLDOWN = 2

/** An HTTP `Retry-After` header: seconds (`"120"`) or an HTTP-date. `null`
 * or an unparseable value answers `undefined`, so the caller falls back to
 * its own default backoff instead of treating a garbled header as "now". */
export function retryAfterMs (header: string | null, now: number): number | undefined {
  if (header === null) return undefined
  const trimmed = header.trim()
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1_000
  const at = Date.parse(trimmed)
  if (Number.isNaN(at)) return undefined
  return Math.max(0, at - now)
}

/** How much one new answer moves a gateway's typical answer time. */
const LATENCY_WEIGHT = 0.3

/** One gateway's cooldown state, and how long it typically takes to answer. `note` is the only way to change
 * either -- everything else here reads them. */
export class GatewayHealth {
  private cooldownUntil = 0
  private latencyMs: number | undefined
  private rateLimitStrikes = 0
  private unreachableStrikes = 0
  private serverErrorStrikes = 0
  private timeoutsSinceSuccess = 0

  constructor (private readonly now: () => number = Date.now) {}

  /** Still cooling, as of `now()`. */
  cooling (): boolean {
    return this.cooldownUntil > this.now()
  }

  /** When this gateway is worth asking again -- meaningful only while
   * `cooling()` is true. */
  readyAt (): number {
    return this.cooldownUntil
  }

  /** A moving average of this gateway's timed answers; undefined until it has answered one. */
  typicalLatencyMs (): number | undefined {
    return this.latencyMs
  }

  /** Sits out for `ms` whatever its record, without counting a strike. */
  coolFor (ms: number): void {
    this.cooldownUntil = Math.max(this.cooldownUntil, this.now() + ms)
  }

  note (outcome: GatewayOutcome): void {
    switch (outcome.kind) {
      case 'ok':
        if (outcome.latencyMs !== undefined) this.latencyMs = this.latencyMs === undefined ? outcome.latencyMs : this.latencyMs + LATENCY_WEIGHT * (outcome.latencyMs - this.latencyMs)
        // Resets the strike counters, but never lifts a cooldown already
        // running: a request that started before the 429/outage and only
        // happened to land afterward must not undo it.
        this.rateLimitStrikes = 0
        this.unreachableStrikes = 0
        this.serverErrorStrikes = 0
        this.timeoutsSinceSuccess = 0
        return
      case 'miss':
        return
      case 'rate-limited': {
        this.rateLimitStrikes += 1
        const backoff = Math.min(RATE_LIMIT_BASE_MS * 2 ** (this.rateLimitStrikes - 1), RATE_LIMIT_CAP_MS)
        // A `Retry-After` of 0 (or a date already past) is a server that will not say, not one that is ready, and asked again at once it answers 429 again: a rate limit always cools, for the base wait at least.
        const delay = Math.min(Math.max(outcome.retryAfterMs !== undefined && outcome.retryAfterMs > 0 ? outcome.retryAfterMs : backoff, RATE_LIMIT_BASE_MS), RATE_LIMIT_CAP_MS)
        this.cooldownUntil = Math.max(this.cooldownUntil, this.now() + delay)
        return
      }
      case 'server-error': {
        this.serverErrorStrikes += 1
        const delay = Math.min(SERVER_ERROR_BASE_MS * 2 ** (this.serverErrorStrikes - 1), SERVER_ERROR_CAP_MS)
        this.cooldownUntil = Math.max(this.cooldownUntil, this.now() + delay)
        return
      }
      case 'unreachable': {
        this.unreachableStrikes += 1
        const delay = Math.min(UNREACHABLE_BASE_MS * 2 ** (this.unreachableStrikes - 1), UNREACHABLE_CAP_MS)
        this.cooldownUntil = Math.max(this.cooldownUntil, this.now() + delay)
        return
      }
      case 'timeout': {
        this.timeoutsSinceSuccess += 1
        if (this.timeoutsSinceSuccess < TIMEOUTS_BEFORE_COOLDOWN) return
        this.unreachableStrikes += 1
        const delay = Math.min(UNREACHABLE_BASE_MS * 2 ** (this.unreachableStrikes - 1), UNREACHABLE_CAP_MS)
        this.cooldownUntil = Math.max(this.cooldownUntil, this.now() + delay)
      }
    }
  }
}
