# ADR-TBD: Sites reach integrations through standard codes

- **Status:** accepted
- **Date:** 2026-10-22
- **Type:** product / architecture
- **Decided by:** owner

## Decision

A site never talks to an integration. It calls `orivon.use(code)` with a standard code (`BTC_0_1`,
`ETH_NET_0_1_READONLY`, `TRADE_0_1@bisq.eth`) and gets a handle whose functions the browser answers from the
integration the person chose. The call is in `src/contracts/standards.ts` and `docs/architecture/capability-api.md`.

- **One prompt, results in order.** Every code in a call is asked in one prompt, and the handles come back in the order
  asked.
- **Null after the answer.** An entry is `null` when no group was granted or nothing provides the code, and the page
  learns that only after the person answered, so which codes a browser supports is never visible before a grant.
- **Named methods.** A handle is frozen, has a null prototype and carries the code and one function per name in the
  granted groups. A function of a group not granted is absent. Names that could reach a prototype are refused when a
  module is validated.
- **Grants are their own store.** They are keyed by principal (a site origin, `integration:<origin>#<declarationId>`,
  `internal:<name>`), code and group, and live beside the grant ledger, not in it. A grant is remembered, with an
  "Only this time" answer next to it. Private windows keep code grants in memory.
- **Browser-set limits.** Codes per call, argument and result bytes, call time and calls in flight are fixed in
  `USE_LIMITS`; a deadline is the browser's, never the page's.
- **Fingerprint rule.** A code nobody provides shows the same prompt as one somebody does.
- **Scores keep their name.** `orivon.trust.websiteScore` stays and is routed as the Web3 Score code `WEB3_SCORE_0_1`.

## Context

Hand-wired built-ins mean a site written for one Ethereum node cannot use another, and the person has no single place
to see or change what a site borrows. A code is the stable name, so the answering integration can change under a site
that never knew it.

## Alternatives considered

- **Direct access to one integration's functions, as a grant of its own.** Rejected: two grant points, and a site tied
  to one implementation.
- **Typed per-code properties on `orivon`.** Rejected: the set of codes is open, and a property that exists or not
  would show which codes a browser supports.
- **Answer availability before the grant.** Rejected: the set of supported codes identifies people.

## Reasoning

One call, one prompt and one revoke switch keep the site's side small and the person's side complete. The null-after-
the-answer rule costs a site one extra branch and removes a fingerprint.

## Consequences

- A public surface change: `orivon.use` and `src/contracts/standards.ts`. No page has `use` until the runtime provides
  it; the type promises it first.
- The grant store, the call checks and the module format are separate pieces built after this one.

## Reversibility

- **Cost to reverse:** high once sites call `orivon.use`; the contract is the durable part.
- **What would make us revisit:** a standard whose functions cannot be expressed as named methods on a handle.
