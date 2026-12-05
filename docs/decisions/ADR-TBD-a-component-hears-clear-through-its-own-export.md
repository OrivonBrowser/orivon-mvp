# ADR-TBD: A component hears Clear through an export of its own

- **Status:** proposed (provisional: the owner's call is open in `docs/open-questions.md` as Q-COMPONENT-CLEAR; the host side lands with the shim change it needs)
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
it holds on its own account. A component that does not export it is told every stamp the browser holds a record of, one
batch at a time, through `forgetting`, as a Delete tells them, and it cannot be told the stamps the browser lost or trimmed.
The browser says so on the integration's row.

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
- A component that wants a complete Clear must be rebuilt against `integration-with-clearing`.
- The host side belongs to the component host of `@orivon/shim` (its Worker calls the export) and to
  `src/preload/integration-host-component.ts` (it registers `onForget` and settles the browser's ack on the call's return).
  Until both land, no component hears either.
- The row's note that stamps the browser lost are not told to a component without the export is owed, with the host side.

## Reversibility

- **Cost to reverse:** moderate: a component built with the export would carry an export the browser no longer calls.
- **What would make us revisit:** the owner choosing to wipe a component's storage at Clear (Q-COMPONENT-CLEAR, option B).
