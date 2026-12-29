# ADR-0254: A component hears Clear through an export of its own

- **Status:** proposed (provisional: the owner settles it; a new export keeps what is built working, and wiping a component's storage at Clear is the alternative the owner may choose)
- **Date:** 2026-12-05
- **Type:** architecture (contracts)
- **Decided by:** AI recommendation, taken as provisional until the owner answers
- **Builds on:** the `forgetting` export of `resources/wit/orivon-integration.wit`, and the clear a page host hears through `onForget(handler(partitions, cleared))`

## Decision

`resources/wit/orivon-integration.wit` gains an interface `clearing` with one function, `clear: func()`, and a world
`integration-with-clearing` that includes `integration-with-forgetting` and exports it. `forgetting` is unchanged, so a
component built against it keeps working.

A component that exports `clearing` is called at Clear, once, with no arguments, before any call it serves afterwards, and
again at its next start if it did not return. It drops everything it kept for any site, whatever the stamp, and keeps what
it holds on its own account. A component that does not export it is told every stamp it was handed that the browser still holds a record of, and every
one its host document was handed since it started, 64 at a time, through `forgetting`, as a Delete tells them. It cannot be
told a stamp the browser lost or trimmed, and a host that sleeps through a Clear with more stamps than the browser keeps
owed for one host is told the clear alone. The browser shows no note of it on the row of an integration that works, and writes one line of
counts to its log for the report for the Deletes or the Clear it was told together, however many messages that took, when they could not be told in full. An export of `forgetting` or `clearing` that was not
transpiled as asynchronous is read as missing at load, with one log line: the component still loads and serves its calls.

The browser never wipes a component's own files at Clear.

## Context

A page-hosted integration hears a clear as `onForget(handler)` called with `cleared` true and no stamps: Clear replaces
what every stamp is made with, so every stamp ever given is retired, and the integration drops what it kept per site. A
component has the `forgetting` export for a Delete, which names stamps, and nothing for Clear. A component keeps its files
in its own storage (`integration-component-runtime.ts`), so what it kept per stamp, and what it kept for itself, sit side
by side, and only the component can tell them apart.

## Alternatives considered

- **Change `forget` to take a flag for Clear.** It breaks every built component: its export would no longer match the
  interface the browser reads by name.
- **Wipe the component's whole storage at Clear.** Simple, and it needs nothing from the component, but it also deletes
  what the integration keeps on its own behalf (an Account's own data among it). A Clear that costs the person an
  integration's own account is worse than a Clear that cannot reach a stamp the browser lost.
- **Tell every component only the stamps the ledger holds, with no new export.** This is what a component without the
  export gets. It leaves the stamps the browser lost or trimmed, which a page host drops by the clear.

## Reasoning

The export is optional, as `background` and `forgetting` are, so nothing built breaks and a component opts in by
exporting it. The component is the only party that knows which of its data is per site.

## Consequences

- A public contract grows: SDK copies of the WIT (`@orivon/integration`) take the new interface at the next sync.
- A component that wants a complete Clear must be rebuilt against `integration-with-clearing`, with its `forget` and `clear`
  functions transpiled as asynchronous (`--async-exports`), since the Worker calls them as it calls `provider.call`.
- The host side is the component host of `@orivon/shim` (its Worker calls the export, one entry at a time, and a running
  background instance is stopped for the erasure and started again after it) and `src/preload/component-forgetting.ts` (it
  registers `onForget` and settles the browser's ack on the call's return). A failure acknowledges nothing, so the stamps stay owed. The
  stop of the background instance for an erasure is told to its supervisor as no ending of the component's own, so no strike counts against the host, and no
  instance starts while an erasure runs or waits. The browser waits for the document's handler without the minute a page's handler is given: the
  component host ends each erasure itself, and the messages of a Clear all arrive together while their erasures run one after the other.
- A call that carries a stamp and waits in main (behind the window of calls the integration is handed at once, or for a host that is
  starting) is ended `unavailable` when the stamp is retired before the call is posted, by the channel in main, for a page host and a
  component alike: the integration is never told a retired stamp again, so a call posted after it would write what nothing erases. A call
  that waits for a host that is asleep is named its stamp once the host runs, after the host was told what it was owed.
- The package stays `orivon:integration@0.1.0`: a component's imports and exports are matched by their versioned name, so a
  new interface in the same version is read by name where it exists and never reached where it does not, while a new
  package version would stop every built component matching.
- A component is handed the stamp of the site a call serves in its `call-context.partition`, and a call that serves no site carries none: what a
  component keeps under no stamp is its own, and no Delete or `forgetting` reaches it.

## Reversibility

- **Cost to reverse:** moderate: a component built with the export would carry an export the browser no longer calls.
- **What would make us revisit:** the owner choosing to wipe a component's storage at Clear, which this decision leaves provisional.
