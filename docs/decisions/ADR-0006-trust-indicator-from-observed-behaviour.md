# ADR-0006: The trust indicator is built from observed behaviour, not claims

- **Status:** accepted, **amended 2026-09-15** (see the Amendment section below: a gap in the
  D-ladder, not a reversal of anything above), **twice on 2026-09-24**: DDOC ships as
  evidence, and judged levels ship, from a provider that need not be trustless, **on
  2026-09-25**: Website levels follow the canonical Web3 scores page, and **on 2026-09-26**: the
  shield and panel show the displayed level with its own colour, the D-ladder collapses to the
  canonical Connection-to-network scale, and a developer-only override can preview a judged level,
  and **on 2026-09-28**: the shield keeps its outline shape, and a Web2/Web2.5/Web3 mark at the
  address pill's right end names the level, and by [`ADR-0210`](ADR-0210-a-web3site-places-a-web3-mark-the-browser-draws.md): a mark is also placed by a page, about another subject
- **Date:** 2026-08-18
- **Type:** product / architecture
- **Decided by:** owner (insisted the full spectrum matters, and proposed the attestation
  model), design per AI recommendation

## Decision
Ship the **full Trustlessity spectrum** in the MVP, covering sites, connections and operations, built
from two sources that are **automatic and require no judge and no DNS**:

1. **Delivery provenance**: how the app's code reached the machine, and whether it is pinned.
2. **Observed runtime behaviour**: what the app actually did, as seen by the capability broker.

Defer only what genuinely cannot be decided automatically: **source-code honesty** (needs a
judge) and **DDOC** (needs trustless DNS). Build the **hook** that lets judged scores attach
later, via bundle-hash pinning, without building a judge. *(Amended 2026-09-24, below: DDOC
does not need trustless DNS, and ships as evidence; judged levels ship too, from a provider that
need not be trustless.)*

## Context
An earlier draft of `scope.md` cut the indicator down to content-addressing only. The
owner rejected that: *"having the full spectrum of Trustlessity scores is so important … if
the site is completely running locally, we can say that this is trustless, the only concern
remains the centralized host."*

That is correct, and it recovers a level that was lost. `Old-Private-Plan/Web3 Verification
levels` had **Level 3 = "the site's full stack runs entirely locally", marked *Automatic***.
It does not appear in the public `web3-score.md`: contradiction **B3** in
`open-questions.md`, resolved here in favour of the private version. *(Reversed 2026-09-25,
below: the canonical page's levels apply, and "runs entirely locally" is evidence.)*

## The insight this rests on
**The capability broker is a trustlessity oracle.** It mediates every socket an app opens
(ADR-0002), so Orivon knows what an app *actually did*, not what it claims. No conventional
browser can report this, because it never sees the app's real network behaviour.

> ### Amendment, 2026-08-25: the oracle was not complete, and the ladder was gameable
>
> Two independent audit findings each broke this ADR as originally written. The owner chose to
> **fix the indicator properly (~2 days)** rather than cut or reduce it.
>
> **(1) `fetch` bypassed the broker entirely.** App renderers keep ordinary web capabilities,
> so an app could reach any host via `fetch`, WebSocket or WebRTC with the broker seeing
> nothing. An app doing all its networking to its own central server showed **zero** observed
> connections and therefore scored as maximally *local*. The indicator did not merely fail to
> detect the bad case; **it awarded that case the best grade.** Grep of the corpus confirmed no
> mention of CSP, `connect-src` or request filtering anywhere.
>
> **Fix (required, not optional): the broker injects a CSP on each app's session partition** via
> `onHeadersReceived`, limiting `connect-src` to the cached bundle plus manifest-declared hosts,
> and blocking WebRTC. The app cannot relax it. Only then does the manifest genuinely bound an
> app's network reach, and only then are C2, Site L3 and Site L4 statements the broker can
> actually make (`security-model.md` T22).
>
> **(2) The connection ladder was cheaper to fake than to earn.** Any app holding
> `tcp.connect *:*`, which the flagship needs so the pattern is normalised, reaches the top
> of the ladder by opening many short connections to many distinct hosts. An app exfiltrating
> the user's `files/` directory does exactly that *as the exfiltration*, and would be
> classified **"swarm pattern"**: the best available grade, earned by the attack itself.
> Compounding it, the log was in memory, so the app controlled when observation stopped.
>
> **Fixes:** persist a rolling per-origin summary across restarts (one JSON file per origin);
> add **bytes in / bytes out per endpoint** and surface the one signal that is expensive to fake
> while actually exfiltrating, namely **volume sent to endpoints that sent little back**, since a real
> swarm is roughly symmetric and exfiltration is not; and make the **raw counts the primary
> display** (N hosts, X sent / Y received, longest-lived connection) with the pattern label
> secondary and explicitly heuristic. The ladder table below reads as a grade; the UI must not.

This splits the scoring problem in a way the existing docs do not:

| | decidable by | in MVP? |
|---|---|---|
| **Static claims**: "is this source honest, is it open, does the logic do what it promises?" | human or AI judge | no |
| **Observed behaviour**: "did this app contact a central server? did it run without a server at all? did the code change?" | the broker, automatically | **yes** |

`web3-score.md` assumes scoring means a judge reading source. Observed behaviour is cheaper,
harder to fake, and available today.

**Honest limit, and it must appear in the UI language:** absence of observed bad behaviour is
not proof of good behaviour. An app can behave while watched and misbehave later. The
indicator therefore says *observed*, never *guaranteed*. Overstating this would be precisely
the dishonesty the indicator exists to prevent.

## The three ladders, as shipped

**Delivery**: how the code arrived, and how much trust that costs. *(Amended 2026-09-26, below:
the D1-D4 rungs below are superseded by three canonical levels; kept here only as the shape
originally shipped.)*

| | | trust cost |
|---|---|---|
| D1 | fetched from a host on every load (an ordinary website) | continuous |
| D2 | fetched once, cached and **hash-pinned** (TOFU on the bundle). Signing is cut from v0, so the pin *is* the mechanism; re-consent on hash change, on any capability-pattern widening, or on a version rollback (`capability-api.md`) | **once** (TOFU, as in SSH) |
| D3 | content-addressed (infohash / CID), where the address *is* the proof | none |
| D4 | content-addressed **and** name resolved trustlessly (ENS) | none, *deferred, needs resolution* |

D2 is the direct answer to the owner's concern about the centralised host: the host is trusted
at install time only. A host compromised **later** cannot silently swap an app that already
holds capability grants.

**Connection**: observed by the broker at runtime. Maps to the existing connection ladder.

| | |
|---|---|
| C1 | traffic concentrated on a few stable hosts, the *single-server pattern* |
| C2 | contacted only hosts declared in its manifest |
| C3 | traffic dominated by many short-lived, symmetric connections to distinct hosts, the *swarm pattern* |
| +Privacy | all connections carried over Tor or a proxy *(post-MVP)* |

**Honesty correction (validation pass):** an earlier draft of C3 read "contacted only P2P
peers, no central server involved". That is not machine-decidable: a socket to
`1.2.3.4:6881` does not announce whether the far end is a peer or a server. C1/C3 are
therefore **pattern classifications**, labelled as heuristic in the UI, with the raw endpoint
evidence one click away. The indicator states what was *observed* (N hosts, connection
shapes), never a claim the broker cannot actually verify.

**Operation**: a specific action the user takes.

*(Amended 2026-09-24, below: Nostr signing is an idea, not a build step.)* In the MVP the
concrete instance is **Nostr signing via `orivon.id`**: the key never leaves the
machine, no server participates, the operation is fully local. That is honestly a top-level
operation score, and it gives "the user clicks and sees that this operation is fully trustless"
a real thing to point at on day one.

## How judged scores attach later: the attestation model
Proposed by the owner and adopted. A Web3 Score provider does **not** score a *site*; it signs
a statement over a **bundle hash**:

> *provider P asserts: bundle `sha256:ab12…` is Site Level 4*, signed.

Consequences, all of which are improvements over scoring a domain:

- **A score cannot be silently inherited.** Changed content means a changed hash, so an
  altered app cannot wear an old score.
- **Verification is local and offline.** Orivon checks the signature against providers the
  user has chosen. There is no runtime query to the provider, therefore **a score provider
  cannot track users**, a direct answer to the "centralised judge" objection in
  `open-questions.md` A4a.
- **Providers are subscribable feeds**, like apt repositories or filter lists. Several may
  attest the same hash, and disagreement between them is visible rather than hidden.
- **On bundle change, two independent things happen:** the automatic layer breaks its pin and
  re-prompts, and the judged layer falls back to unassessed grey `?` because no attestation
  matches the new hash. The app keeps working; it loses only its judged score until re-attested.
  *(Signing is cut from v0, so this is hash-pinning alone; see `capability-api.md`.)*

**Known friction:** this creates *lag*, since every app update sits unassessed until re-attested,
so fast-moving apps are grey much of the time. This is the genuine basis for the "pay for
faster evaluation" idea in `economical-strategy.md`; reducing lag is a real service worth
charging for. It is unrelated to, and unaffected by, the separate open objection about pricing
*ad placement* by trustlessity level (A4a).

**The MVP ships the hook, not the judge:** bundle-hash pinning and the verification slot.
No provider exists yet, so no judged level is ever displayed in month 1.

## Which of the existing published levels this delivers
- **Site L1** ("standard website, no DDOC"): automatic ✅
- **Site L2** ("supports DDOC"): deferred, needs trustless DNS ❌ *(amended 2026-09-24: DDOC
  ships as evidence, below)*
- **Site L3** ("full stack runs entirely locally"): automatic ✅ *(reinstated)* *(withdrawn
  2026-09-25: the canonical L3 is judged; running locally is evidence, below)*
- **Site L4**. The *"executes no external code without consent"* half is automatic via the
  broker ✅; the *"open source"* half needs a judge ❌ *(amended 2026-09-24: judged, and shipped)*
  *(amended 2026-09-25: the level as a whole is a provider's; the broker's half is evidence)*
- **Site L5 / operation depth**. Needs a judge ❌ *(amended 2026-09-24: judged, and shipped)*
- **Connection ladder**. Automatic in full ✅

## Alternatives considered
- **Content-addressing only** (the earlier draft). Rejected by the owner, correctly: it
  discards local execution, which is both automatic and central to the argument that
  Web3sites are installable.
- **Ship the full published ladder including judged levels.** Rejected: it would require
  claiming levels no machine can verify, with no provider in existence: the exact failure
  mode the indicator exists to prevent.
- **Show nothing until a real provider exists.** Rejected: it would strip the MVP of the one
  feature that makes it recognisably *Orivon* rather than a torrent browser.
- **Attestations over domains rather than bundle hashes.** Rejected per the owner's proposal:
  domain-scoped scores can be silently invalidated by a content change, and would require a
  live provider query, which leaks users to the provider.

## Consequences
- **Cost rises from ~2 days to ~3-4 days**, plus **~2 days** for the 2026-08-25 amendment
  (partition CSP, persisted per-origin summaries, byte-asymmetry signal, evidence-first UI).
  Accepted by the owner: the data already exists inside the broker, and the indicator is what
  ties the MVP to the Orivon brand rather than leaving it a torrent client with tabs.
  **Note the schedule consequence honestly:** `build-plan.md` section Risks names this feature as the
  first thing to cut under pressure. It is now more expensive *and* still first-to-cut, and the
  month was already oversubscribed before the amendment. That tension is unresolved.
- The broker must keep a **per-app connection log** (in memory, summarised for display), and
  the app cache must be **hash-pinned with re-consent on change**, the latter already
  required by ADR-0005 for integrity.
- Clicking the indicator must show **the actual evidence** (hosts contacted, delivery method,
  pinned hash) rather than merely a grade. Transparency is the product; the grade is a summary.
- Unassessed states render grey with `?`, per the existing concept images.
- **The public docs need correcting**: reinstate "runs entirely locally" as a site level, and
  mark which levels are automatic versus judged. A public-facing change, not internal.
- Defers cleanly: when a provider or trustless resolution appears, each *adds* levels without
  invalidating anything already shipped.

## Amendment, 2026-09-15: the D-ladder grades how a bundle was pinned, not how much of the app the pin covers

Filed while recording an owner correction to `open-questions.md` A148 (per-script CSP hashing):
the guarantee this ADR's D2 rung makes is that a bundle is unaltered from what its author
published, and an app fetching third-party code at runtime does not violate that; it costs
**trust score**, not correctness, which is this document's job to represent and does not do
today.

The D1-D4 rungs, as shipped (`src/trust/delivery-ladder.ts`), evaluate each rung as one pass/
fail fact about the whole bundle. A two-file bundle (a manifest and an `index.html`) that
immediately fetches thirty remote scripts sits on the exact same D2 rung as a bundle that ships
everything it runs: both read as "hash-pinned, TOFU once," even though the first has almost
nothing a person's consent, or a future attestation, actually covers. Nothing here overturns
the Reasoning section or the ladder table above; both remain correct about *how* delivery is
graded. What is missing is a further axis, *how much* of the running app that grading
actually reaches, and the full reasoning for it, deliberately not resolved here, is recorded
as `open-questions.md` A166 for whoever builds the real measurement.

## Amendment, 2026-09-24: DDOC is automatic, and does not need trustless DNS

DDOC is the website axis of Trustlessity. Whether a DNS answer can be trusted is a question for
the connection axis, which this ADR already scores separately, so DDOC never depended on
trustless resolution; the Decision's "needs trustless DNS" and the Site L2 line above are
withdrawn. `ADR-0029` delivers DDOC automatically, the way this ADR delivers everything else:
the site publishes its bundle hash tree, and the Web3 Score page shows whether the pinned bundle
matches it (verified, failed with the differing files named, not published, or not checked). It
is shown as evidence and never as a grade, and it blocks nothing. Its anchor in this build is
the site's own host; a record held off the host is left out for scope, not for any dependency on
trustless resolution. The D-ladder is unchanged, and trustless resolution landing adds D4 only.

## Amendment, 2026-09-24: judged levels ship, from a provider that need not be trustless

The owner put judged score levels in scope for this build: site L4's "open source" half, site L5
and operation depth. They attach exactly as section How judged scores attach later describes, as a
provider's attestation over the bundle hash, so nothing above changes shape. What changes is who
may issue them: in this build the provider need not be trustless, and it may run locally, on the
user's own machine. Three passages above are withdrawn: the Decision's deferral of source-code
honesty, the closing "no judged level is ever displayed in month 1" of section How judged scores attach
later, and the rejection of shipping judged levels under Alternatives considered.

That rejection's reason still binds how the levels are shown. A judged level is its provider's
claim, never the machine's. The indicator names the provider behind each one, keeps it apart
from the observed evidence, and shows grey `?` when no attestation matches the current hash. A
centralised or local provider is shown as what it is, because trusting the level means trusting
that provider. Which provider this build ships with is `open-questions.md` A250.

Nostr signing, the Operation ladder's concrete instance, is an idea rather than a build step
(`scope.md` section LATER), so the operation ladder has no scheduled instance; `orivon.id` signing
remains the candidate.

## Amendment, 2026-09-25: Website levels follow the canonical Web3 scores page

The owner settled that every trust question follows the canonical pages. On every site, the
Web3 Score page of the site-info popover leads with the canonical **Website level**, and the
evidence this ADR builds sits beneath it:

- **Only Level 1 and Level 2 are automatic.** Level 2 is a site that meets DDOC: an installed
  site whose files match the hash tree it publishes (`ADR-0029`), or content that meets DDOC by
  design, as a `.eth` name's IPFS content does (`ADR-0030`). Everything else is Level 1.
- **Level 3 and above come only from a Web3 Score provider** assessing the site's content
  identifier: the bundle hash of a hash-pinned app, or the CID of IPFS content. With no provider
  configured (A250) they show grey `?`, and the page names the identifier a provider would assess.
- **This withdraws the level list above.** "The full stack runs entirely locally" and the
  "executes no external code without consent" half of Level 4 are observed facts, and stay
  evidence under the level rather than levels of their own. `open-questions.md` B3 is answered
  the other way: the public page's levels apply.
- **Third-party code does not lower Level 2.** Level 2 asks whether the site's own files are what
  it published; code fetched from elsewhere costs score in the judged levels and shows as pin
  coverage, as the 2026-09-15 amendment says.

## Amendment, 2026-09-26: the shield shows the level, the D-ladder becomes three canonical
Connection levels, and a developer override can preview a judged level

**The Web3 Score shield (the toolbar icon, and the site-info popup's connection row that draws
the identical element) shows the displayed Website level, not the address scheme.** Level 1 is
red, Level 2 orange, Level 3 yellow, Level 4 green; Level 1 and Level 4 carry a white "Web2"/
"Web3" label, matching the canonical page's own naming of the ends of the scale. With no level
yet (a new tab, or a query still in flight) the shield stays a plain grey outline. The Web3 Score
page colours each met rung by its own level, and Level 1's row reads "Standard website (Web2)".
*(Amended 2026-09-28, below: the shield keeps the outline shape at every level, and the words
move to a mark of their own.)*

**This narrows what ADR-0007 asked the shield to carry.** ADR-0007's "the padlock is now
misleading unless the UI corrects it" required the shield to show whether a page's bytes came
from Orivon's own pinned cache. The shield no longer does — it shows the Website level only. That
signal returns with a future "store this Web3site locally" affordance, not here; see ADR-0007's
own amendment.

**The delivery ladder (D1-D4 above) is replaced by three levels, matching the canonical page's
Connection-to-network scale exactly, red/yellow/green:**

| Level | Met when | |
|---|---|---|
| D1 | everything short of D2 — an ordinary fetch, a TOFU-pinned installed app, or a CID reached through an unproven DNSLink | red |
| D2 | a `.eth` name proven trustlessly, its content itself content-addressed (the old D4's exact condition) | yellow |
| D3 | trustless for data availability — nothing in this build fetches peer-to-peer, so no automatic path reaches it | green |

The old D1/D2 distinction (network fetch versus TOFU-pinned cache) and D3 alone (content-addressed
without a proven name) are no longer levels of their own: neither evidence is lost, since the pin
block and the `.eth` name's own evidence rows already show them independently, beside the level
rather than folded into it — the same "evidence beside the level, not part of it" shape this
ADR's 2026-09-25 amendment already uses for the Website level. **This section keeps the name
"Delivery"** rather than "Connection", which `src/trust/connection-ladder.ts` already owns for a
different, still-unwired per-app axis (the popup's own "Connections: Not observed yet" row) — the
two must never be confused with each other.

**A developer-only override (`src/main/dev/score-levels.ts`) can force the displayed level on
either scale, per origin, gated behind `ORIVON_DEV_ORIGINS=1` plus a named env file
(`ORIVON_SCORE_LEVELS_FILE`), the same way `eth-resolver.ts` gates fake `.eth` names — for
previewing Website Level 3/4 and Delivery Level 3 before a real provider or peer-to-peer fetching
exist.** It is always named as an override, on the shield's tooltip and on the Web3 Score page,
never presented as observed or judged (this ADR's own standing rule). `ADR-0037` records the
further consequence: at Website Level 4, a site's own grants read without warnings, on every
consent surface.

## Amendment, 2026-09-28: the shield keeps its shape, and a mark names the level

**The shield is the same outline at every level**, the one a new tab shows: grey with no level
yet, and once one is known its outline takes that level's colour, red/orange/yellow/green. The
wide filled badge the 2026-09-26 amendment describes is gone, and so is the lettering inside it.

**A mark at the address pill's right end names the level in words**, in place of Orivon's own
logo, which carried no information there: **Web2** in orange for Level 1, **Web2.5** in yellow
for Levels 2 and 3, **Web3** in green for Level 4. It is hidden while there is no level. The
shield's tooltip names the same word beside the level number. The mark's three colours are its
own; the shield and the Web3 Score page keep the four level colours above.

## Reversibility
- **Cost to reverse:** cheap to extend, expensive to retract. Levels shown once become claims
  users rely on; removing one later reads as a regression.
- **What would make us revisit:** a real score provider emerging (adds judged levels); or
  trustless resolution landing (adds D4 and site L2).

## Amendment, 2026-10-03: providers are asked by hash bucket

`ADR-0054` settles A250 and replaces the subscribed, signed feeds above with a lookup: the person
chooses a provider at any address Orivon opens, and Orivon asks it for the bucket a page's
identifier falls in, never the identifier itself, so a request names one of at most 256 groups
of sites, not the site (a provider that knows few sites in a group can still guess). Provider files are unsigned in this build (*provisional*, `ADR-0054`).
The display rule of the 2026-09-24 amendment stands unchanged: a judged level names its provider,
sits apart from the observed evidence, and is grey `?` when the provider has no score.
