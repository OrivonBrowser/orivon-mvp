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

/**
 * What an integration says of a name's other records when the call it makes asks the person's wallet to sign the change of one record of that name: `'inherited'` (the
 * name has no records of its own and reads a default that the change ends), `'set'` (it has records of its own, which the change leaves) or `'unknown'` (the integration cannot say).
 */
export type OtherRecordsWord = 'inherited' | 'set' | 'unknown'

export interface UseOptions {
  /**
   * Narrow the request to these groups of the code's functions. Omitted, the
   * call asks for every group the code defines. The list applies to every code
   * in the call; a name a code does not define is ignored for that code.
   */
  readonly groups?: readonly string[]
  /**
   * Whether the call wants to know that an answer is proven, for an integration that asks other providers for what it answers with, and never for a site.
   * Omitted, a call resolves to the value, as it always has. With `'with'`, every function of the handles this call returns resolves to
   * `{ value, proven, block? }`: `value` is what it would have resolved to, `proven` says whether the provider that answered gave the answer as proven (see
   * `IntegrationCallContext.prove`), and `block` is the block it says it proved the answer at, when it names one. With `'only'` the shape is the same and
   * `proven` is always true, because a provider whose answer is not proven is passed over for that call, as one that could not answer: it counts
   * as no failure of that provider and the router asks the next one in the person's order, and when no provider answers proven the call ends `'unavailable'`.
   * A function that streams its result is refused `'invalid'` for a call that asked for proof: a stream has no single answer to prove.
   *
   * Honoured for an integration's own `use` (`OrivonIntegrationHost.use`) and for the `use` of its call context (`IntegrationCallContext.use`). A site's
   * `orivon.use` ignores it and resolves as if it were left out, so no page learns whether a provider proves its answers, or whether the person runs a
   * light client. A provider is told what the call asked (`IntegrationCallContext.proof`), and a site's call never asks. *Provisional*: the first site that needs to read proof settles whether this widens.
   */
  readonly proof?: 'with' | 'only'
  /**
   * What the integration says of the name's other records, for a call of its handles that asks the person's wallet to sign the change of one record of a name. The sheet the
   * person signs draws the word among the integration's own quoted words, under the integration's name, never as a fact the browser read; a call that carries none is drawn with
   * the cautious words, that an inherited address and records may stop applying. Honoured only for an integration's own `use` (`OrivonIntegrationHost.use`, and a component's
   * `uses.call-with`) and the `use` of its call context; a site's `orivon.use` ignores it. Meaningful for a call of a function of `ETH_0_1` that signs a transaction, and ignored by
   * every other. *Provisional*: the first resolver that needs another word settles whether this widens.
   */
  readonly otherRecords?: OtherRecordsWord
}

/**
 * What a call of a function that streams its result gives the page, at once
 * and not as a promise. A model's reply, an upload's progress and a long
 * sync arrive in pieces over minutes, which one promise cannot carry.
 *
 * `[Symbol.asyncIterator]` yields each item as the provider sends it, in
 * order and once, and ends when the stream does. `result` settles with the
 * final value after the last item. Leaving a `for await` loop early is the
 * same as `cancel()`.
 *
 * The browser checks every item against the shape the function declares for
 * `item`, and the final value against `final`. A stream takes no input once
 * started: a caller with more to say makes a new call. It counts as one call
 * in flight for `USE_LIMITS.inFlightPerCode` until it ends.
 *
 * A failure ends the stream: the read in progress rejects with it, so does
 * `result`, and the iteration is over. A page that only iterates need not read
 * `result`, and an unread rejection of it raises no unhandled rejection. Items
 * delivered before the failure stay delivered. The failures are those of a
 * call, with these meanings: `'invalid'` for an item or the final value that
 * breaks its shape; `'timeout'` after `USE_LIMITS.streamIdleMs` with no item or
 * `USE_LIMITS.maxStreamMs` in all; `'limit'` for an item past
 * `USE_LIMITS.streamItemBytes` or a stream past `USE_LIMITS.streamTotalBytes`;
 * `'denied'` once the grant is revoked; `'unavailable'` when the integration
 * that answered cannot go on.
 *
 * `cancel()` ends the stream from the page's side and reaches the provider,
 * and one that keeps sending is cut off. It does nothing on a stream that has
 * ended. After it the iteration finishes with no error and `result` rejects
 * `'closed'`, as a call whose caller left does.
 *
 * A stream of a metered group (see `CodeHandle`) is counted against the day's
 * budget when it ends: by what its final value reports, or in full when it is
 * cancelled, cut off, fails, or is left without reading its final value.
 */
export interface CodeStream<Item = unknown, Final = unknown> extends AsyncIterable<Item> {
  /** The final value, once the last item has been delivered; the error that ended the stream otherwise. */
  readonly result: Promise<Final>
  /** Ends the stream. Never throws. */
  cancel(): void
}

/**
 * What one granted code gives a page: `code`, and one function per name in the
 * groups the person granted. Frozen, with a null prototype; a function of a
 * group that was not granted is absent.
 *
 * A function the standard declares as streaming returns its `CodeStream` at
 * once; every other returns a promise of its one result.
 *
 * Every call rejects `'invalid'` for arguments or a result that break the
 * shape the standard defines, or that pass `USE_LIMITS.callPayloadBytes` /
 * `USE_LIMITS.resultBytes`; `'denied'` once the grant is revoked;
 * `'unavailable'` when the integration that answered cannot answer now;
 * `'timeout'` past the deadline the browser set for that function; and
 * `'limit'` while `USE_LIMITS.inFlightPerCode` calls on that code are already
 * in flight. A call the page cancels, or one that times out, keeps its place
 * among them until the integration has finished its work.
 *
 * A function of an Account that does not stream may declare no deadline, and
 * the browser then sets none: nothing but the answer ends the call, the page
 * cancelling it, the person ending it, or the browser closing; the Account
 * takes the time it needs, and an integration is never counted as failing for
 * being slow. Such a call rejects `'timeout'` only when the Account says so.
 *
 * Some groups are metered, a language model's tokens for one: the browser
 * counts what each call used, and a site's grant of such a group carries a daily
 * budget by default, which the person can change. An integration's grant carries
 * none unless the person sets one, and is then never refused for the day's total;
 * a site that reaches the group through such an integration is held to a daily
 * figure of its own. A call, or a stream, started once the day's total has
 * reached the budget is held before any provider is asked: the browser may ask
 * the person first, and the call waits for the answer, ending a moment before
 * its own deadline when it has one. If the person raises the budget the call goes on. Otherwise
 * it rejects `'limit'` with `platformCode` `BUDGET_REASON`, never `'timeout'`,
 * until local midnight or until the person raises the budget. A call under way
 * when the budget is crossed finishes. What a call used is what the provider
 * reports; a provider that reports nothing, and a call that is cancelled, times
 * out, fails or is cut off, count in full at the most the request allows the call
 * to use. The page is told neither the budget nor the total, only that a call was
 * refused.
 */
export type CodeHandle = { readonly code: StandardCode } &
Readonly<Record<string, (...args: unknown[]) => Promise<unknown> | CodeStream>>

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
 * The `platformCode` of the `'limit'` a call rejects with once the daily budget of a metered group is spent. It is
 * part of the contract, unlike every other `platformCode`: a page may switch on it to tell a spent budget from too
 * many calls in flight.
 */
export const BUDGET_REASON = 'budget'

/**
 * Bounds on `orivon.use`, on the calls of the handles it returns and on the
 * streams a call may return. The deadlines are the browser's, never the page's.
 */
export const USE_LIMITS = {
  /** Codes in one `use` call. */
  codesPerCall: 8,
  /** Bytes of arguments in one handle call. */
  callPayloadBytes: 1_048_576,
  /** Bytes of result of one handle call. */
  resultBytes: 4_194_304,
  /** Milliseconds one handle call may take, whatever its function allows; a function of an Account may declare no deadline, and a call of it has no limit of time. A stream is bound by `maxStreamMs` instead. */
  maxCallMs: 60_000,
  /** Handle calls in flight at once, per code. A stream counts as one until it ends. */
  inFlightPerCode: 16,
  /** Milliseconds a stream may wait for its next item, or for its first. */
  streamIdleMs: 60_000,
  /** Milliseconds a stream may run, from the call to its final value. */
  maxStreamMs: 900_000,
  /** Bytes of one item of a stream. */
  streamItemBytes: 65_536,
  /** Bytes a stream may carry in all, its items and its final value together. */
  streamTotalBytes: 16_777_216
} as const
