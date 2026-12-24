// What `failover` (`rpc-failover.ts`) has to know of a kind of server to ask several of them in turn: the execution servers are one kind, the beacon servers
// another (`beacon-failover.ts`). Types alone.

/** An answer an endpoint gave: its status and its body. */
export interface Answered {
  readonly status: number
  readonly text: string
}

/** How one request went: the endpoints that gave a success, passing or not, and what `note` last heard of each. */
export interface Went {
  readonly answered: ReadonlySet<string>
  readonly ended: ReadonlyMap<string, string | undefined>
}

/** What sets one kind of server apart from another: what is asked of an endpoint, what counts as an answer and how long it is waited on. */
export interface ServerKind {
  /** The address asked on `endpoint` for a request the light client made to `url`. */
  readonly addressOf: (endpoint: string, url: string) => string
  /** Why an answer is not one to use; `undefined` when it is good. */
  readonly problem: (response: Response, text: string) => string | undefined
  /**
   * Present when the attempt time bounds each silence (before the headers, then between pieces of the body) and not the whole answer,
   * so that a large answer on a slow line is never dropped and fetched again. An endpoint given up on for a silence is then asked
   * last at once, for `asideMs`: a network that stops every body part way must cost one wait, not one for each request of a start.
   *
   * These answers are large and these servers limited, so a hedge is held to more: none while the endpoint asked has begun to
   * answer, to one that says it is asked too often, or to one already hedging another request; and once an endpoint begins a
   * good answer the others still silent are dropped (one that `cuts` calls short is good only once it is read).
   */
  readonly silence?: { readonly asideMs: number }
  /**
   * Present where an answer may be longer than a network lets through: some let each connection to a hosting company bring in about
   * 16 kB and then nothing more. An endpoint that went silent part way through an answer is then asked, for `forMs`, only for what
   * `short` says is small enough to arrive, and for the rest only when every other has failed: one wait, not one for each request.
   */
  readonly cuts?: { readonly short: (url: string) => boolean, readonly forMs: number }
  /** Whether `next` takes the place of `previous` as the answer returned when every endpoint fails; the later one always does when absent. */
  readonly replaces?: (previous: Answered, next: Answered) => boolean
  /** Hears a request before anything is asked for it. */
  readonly asked?: () => void
  /** Whether an answer that did not pass can be used when nothing better comes. */
  readonly usable?: (answer: Answered) => boolean
  /** Whether such an answer is used now rather than everybody asked again, from how this request went. It may wait for an endpoint still to be heard. */
  readonly enough?: (went: Went, signal: AbortSignal) => Promise<boolean>
  /** Hears the answer about to be returned for `url`, and how the request went, before the caller does. */
  readonly served?: (url: string, answer: Answered, went: Went) => Promise<void>
  /** An endpoint that says it is asked too often, with no other giving a success, is waited for and asked again (`rate-limited.ts`). */
  readonly waitsOutRateLimits?: boolean
  /** The error when no endpoint answered and none said why. */
  readonly nobody: string
}
