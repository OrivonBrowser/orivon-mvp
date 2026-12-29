# ADR-0203: A code function may stream its result

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-11-04
- **Type:** architecture (contracts)
- **Decided by:** AI recommendation; every bound below is *provisional*
- **Builds on:** [ADR-0145](ADR-0145-standard-codes-and-the-standard-boundary-module.md) (module format, call-shape checks)

## Decision

A function in a standard module may declare `result: { kind: 'stream', item: <type>, final: <type> }`. For such a
function, the page's handle returns a `CodeStream`:
- an async iterable of items;
- `result`, a promise of the final value;
- `cancel()`.

The browser enforces the stream:
- **Every item is checked against `item`, and the final value against `final`.** A malformed item ends the stream with
  `invalid`, except one that an installed integration sends: its provider tells the router `unavailable` and strikes
  the integration, as it does for a plain answer of the wrong shape, so the integration cannot end the router's walk.
- **The bounds are the browser's own**, in `USE_LIMITS`:
  - `streamIdleMs`: 60 000, the longest wait between two items;
  - `maxStreamMs`: 900 000, the longest a stream may run;
  - `streamItemBytes`: 65 536, the largest single item;
  - `streamTotalBytes`: 16 MiB, the most a stream may carry in all.

  Breaching one ends the stream with `timeout` or `limit`; an item past the bytes of an installed integration's stream
  is `unavailable` and a strike, as a malformed one is. Items already delivered stay delivered.
- **A stream counts as one call in flight** for `inFlightPerCode`.
- **Cancel reaches the provider.** A provider that keeps sending after cancel is cut off.
- **A stream takes no input once started.** A caller that has more to say makes a new call.
- **The router tries providers until the first item.** A provider that is `unavailable` before it has sent an item is
  skipped for the next in the person's order, as for any call; once an item has gone out the stream is that provider's,
  and a failure ends it, because another provider's answer would be spliced onto the first's.
- **The function's `deadlineMs` is the wait for an item** (the first, and each after), never above `streamIdleMs`; the
  whole stream is bound by `maxStreamMs`, which no module changes.
- **A provider answers with an async iterable.** A plain value for a function that streams, and an iterable for any
  other, is an answer of the wrong shape: `invalid`.
- **A WebAssembly component cannot stream**, because its export returns one value. The install refuses a component for a
  code with a function that streams in a group it provides; a profile that leaves the group out is accepted.

## Context

A model's reply, an upload's progress and a long sync arrive over minutes, in pieces. A code call today returns one
promise within 60 seconds and 4 MiB, so none of them fit.

## Alternatives considered

- **Start and poll functions.** They need more round trips, show progress late, and make every provider keep state
  between calls.
- **One long call with a larger deadline.** It shows no progress, and a person watching a quarter-hour promise sees
  nothing.
- **A `MessagePort` straight to the provider.** It skips the browser's shape checks and limits.

## Consequences

- `src/contracts/standards.ts` changes, alone and first.
- The router and the conformance suite gain stream vectors.
- Any code may use a stream, not only `LLM_0_1`.

## Reversibility

- **Cost to reverse:** moderate. Removing it breaks the codes that stream.
- **What would make us revisit:** a need for input during a stream, which would point to a channel shape rather than a
  stream.
