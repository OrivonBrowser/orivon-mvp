# `src/trust/`: the trust indicator

**What lives here.** The Website level this browser can observe (Level 1 or 2 of the Web3 Score
scale in the root `README.md`; `website-level.ts`), the Delivery level on the Connection-to-network scale
(`delivery-ladder.ts`), the same-host hash tree check (`ddoc.ts`), whether a judged level counts at the address it is shown at
(`domain-binding.ts`, `ADR-0056`), whether an update offered to an installed app at a name is verified
(`app-update-trust.ts`), and what a Web3 Score provider answers, read as
[`web3-score-provider.md`](../../docs/architecture/web3-score-provider.md) defines it
(`score-provider.ts`; fetched by `../main/browsing/score-provider-client.ts`). Click-through shows the level and, beneath it, **the
actual evidence it rests on**
([`ADR-0006`](../../docs/decisions/ADR-0006-trust-indicator-from-observed-behaviour.md)). A
developer-only override (`../main/dev/score-levels.ts`) can preview levels no automatic path
reaches, always named as an override, never as observed or judged.

Nothing here observes what an app connects to or which operations it runs: the broker keeps no
per-app connection log, so the site-info view shows those rows as a provider's judgement or as
"Not observed yet".

**What it depends on.** [`src/contracts/`](../contracts/) at most: each module is a pure
function of what its caller passes in.

**What it must never import.** [`src/broker/`](../broker/) internals.

**Tied to Electron?** No: pure functions, no I/O.

**Owner stream.** `trust`, build step 7. First to be cut if the shell or broker overruns.

**What this component exists to prevent.** Overclaiming. It must never present something as
safer than it is; the honesty note about MSE being *obfuscation, not privacy* is the worked
example.

## Design notes

Why the code here has the shape it has. This is the destination
[`code-guidelines.md`](../../docs/development/code-guidelines.md) Rule 1 names for rationale: a
source comment warns about a trap a maintainer would otherwise fall into, and the argument for
a design belongs here instead.

The DDOC verdict, the Website level and the Delivery level are explained in their own files
(`ddoc.ts`, `website-level.ts`, `delivery-ladder.ts`) and in
[`ADR-0029`](../../docs/decisions/ADR-0029-sites-publish-their-bundle-hash-tree.md) section Reasoning.

**Pin coverage is counted in bytes, not requests. Provisional, and deliberately easy to
change.** One enormous remote script and forty tiny pinned icons read 40:1 pinned by request
count while the app's weight runs almost entirely unpinned; bytes read that correctly.
`PinCoverageEvidence` keeps both counts, so build step 7 can weigh by either. How sizes are read,
and why a missing one is a floor rather than a zero:
[`pin-coverage.ts`](../loader/serve/pin-coverage.ts)'s header.

**`PinCoverageEvidence` is defined once in each direction, not imported across.**
`delivery-ladder.ts`'s copy and `src/loader/serve/pin-coverage.ts`'s `PinCoverageSnapshot` are
structurally identical on purpose: this directory never reaches into another stream's
internals, and `src/loader/README.md` does not list this directory as something it may import
either. `scripts/guards/tests/pin-coverage-parity.test.ts` keeps the two copies in step (A179).
