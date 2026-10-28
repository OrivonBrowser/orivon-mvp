// Transcribed from docs/architecture/capability-api.md's "orivon.use" section.
//
// standards.ts - Asking the browser for a standard, not for an integration
//
// Held in its own file so capability-api.ts stays under the source-size
// limit; `Orivon.use` there is the only member that points here.

/**
 * What a site asks for: `NAME_MAJOR_MINOR`, then an optional `_PROFILE`, then
 * an optional `@definer` (`BTC_0_1`, `BTC_NET_0_1_READONLY`,
 * `TRADE_0_1@bisq.eth`). The grammar is in capability-api.md's `orivon.use`
 * section and is checked by the broker; the type cannot express it.
 */
export type StandardCode = string

export interface UseOptions {
  /**
   * Narrow the request to these groups of the code's functions. Omitted, the
   * call asks for every group the code defines. The list applies to every code
   * in the call; a name a code does not define is ignored for that code.
   */
  readonly groups?: readonly string[]
}

/**
 * What one granted code gives a page: `code`, and one function per name in the
 * groups the person granted. Frozen, with a null prototype; a function of a
 * group that was not granted is absent.
 *
 * Every call rejects `'invalid'` for arguments or a result that break the
 * shape the standard defines, or that pass `USE_LIMITS.callPayloadBytes` /
 * `USE_LIMITS.resultBytes`; `'denied'` once the grant is revoked;
 * `'unavailable'` when the integration that answered cannot answer now;
 * `'timeout'` past the deadline the browser set for that function; and
 * `'limit'` while `USE_LIMITS.inFlightPerCode` calls on that code are already
 * in flight. A call the page cancels, or one that times out, keeps its place
 * among them until the integration has finished its work.
 */
export type CodeHandle = { readonly code: StandardCode } &
Readonly<Record<string, (...args: unknown[]) => Promise<unknown>>>

/** The handles of a list of codes, in the order asked. The list is frozen, as each handle in it is. */
export type UseResult<Codes extends readonly StandardCode[]> = {
  readonly [Index in keyof Codes]: CodeHandle | null
}

/**
 * `orivon.use`: ask the browser for standard codes. One prompt covers every
 * code in a call, and results come back in the order asked, in a frozen array.
 *
 * An entry is `null` when the person granted no group of that code or nothing
 * provides it (a well-formed code no module defines is answered like one nobody
 * provides: the prompt is shown either way, then `null`), and the page learns that only after the answer, so a browser's
 * support for a code is never visible before a grant.
 *
 * Rejects `'denied'` when the person answers Not now and when the caller is
 * an extension's script (a frame of another origin has no `orivon`, and a script
 * the page itself loads acts as the page, whatever its origin); `'invalid'` for a malformed code or more than
 * `USE_LIMITS.codesPerCall` codes; `'limit'` while this page's earlier
 * question is still unanswered; `'closed'` when the question ends with no answer
 * (Escape, the tab closing, the page leaving). After a Not now, every code not already
 * granted is `null`, with no question, until the page's last document closes.
 * From the load after a site first holds a code grant, its documents are served a
 * `script-src` with no `unsafe-inline` and no `blob:`: inline scripts, handlers and `javascript:`
 * addresses stop running. Workers, a `blob:` or `data:` one too, keep running.
 * Works in a Worker as in a page.
 */
export interface OrivonUse {
  (code: StandardCode, options?: UseOptions): Promise<CodeHandle | null>
  <const Codes extends readonly StandardCode[]>(
    codes: Codes,
    options?: UseOptions
  ): Promise<UseResult<Codes>>
}

/**
 * Bounds on `orivon.use` and on the calls of the handles it returns. The
 * deadlines are the browser's, never the page's.
 */
export const USE_LIMITS = {
  /** Codes in one `use` call. */
  codesPerCall: 8,
  /** Bytes of arguments in one handle call. */
  callPayloadBytes: 1_048_576,
  /** Bytes of result of one handle call. */
  resultBytes: 4_194_304,
  /** Milliseconds one handle call may take, whatever its function allows. */
  maxCallMs: 60_000,
  /** Handle calls in flight at once, per code. */
  inFlightPerCode: 16
} as const
