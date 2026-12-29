# `src/trust/`: the trust indicator

**What lives here.** The Website level this browser can observe (Level 1 or 2 of the Web3 Score
scale in the root `README.md`; `website-level.ts`), the Delivery level on the Connection-to-network scale
(`delivery-ladder.ts`), the same-host hash tree check (`ddoc.ts`), whether a judged level counts at the name a page is shown at, given the names
an evaluation lists (`name-binding.ts`), and for an evaluation that lists none, at the address its manifest names
(`domain-binding.ts`, `ADR-0056`), the words about the home a Web3site names (`home-line.ts`), the mark a level is shown as (`web3-mark.ts`: the five ids, their labels and the rule that picks one, on the site class of `site-class.ts`; painted by `../renderer/web3-shield.ts`), whether an update offered to an installed app at a name is verified
(`app-update-trust.ts`), and what a Web3 Score provider answers, read as
[`web3-score-provider.md`](../../docs/architecture/web3-score-provider.md) defines it
(`score-provider.ts`; fetched by `../main/browsing/score-provider-client.ts`), and the block list a provider publishes with the matcher that holds several of them (`score-filters.ts`; `filter-words.ts`: the site info's "Blocked 3 requests" line and the Scores note beside a provider's block list switch; fetched by `../main/browsing/score-filter-lists.ts`, enforced by `../main/sessions/score-filter-gate.ts`), and what several providers say together (`score-mix.ts`: the level to show is the first provider's that judged the page, what each provider said, and what a mix may unlock needs the first provider in the order to have judged Level 4, none to warn and none to be still asking; the warnings every provider gave, each named, and the lowest Security level; `mix-words.ts`: the header's "1 of 3 says L2" and the tooltip's note of who differs; `warning-words.ts`: the red "Warning from Attila: phishing" line, the tooltip's "Warning: phishing (Attila)" and the Web3 Score page's Security line), and what they say of the contract an operation calls (`operation-subject.ts`: the `caip10:` identifier a provider files it under, the `evmcode:` identifier of its code, and a chain's number; `operation-functions.ts`: the `functions` an operation evaluation lists, read by shape and each skipped by itself when it breaks a rule, and its `nameCalls`, the hashes of the name-call declarations the provider confirms; `operation-mix.ts`: the lowest level any provider that judged it gave, and every answer beside it, with the functions each explains and the name calls each confirms (`confirmedBy`: whether every provider that is on lists one hash), the name the first calls the contract, and the words for how a lookup by the contract's code figured; `operation-explain.ts`: whose explanation of a function a confirmation uses, the first provider's in the person's order, none when providers name different signatures for it, the flags as the union, and how many providers explain it), and what a provider judges of one integration and how it draws a verdict (`integration-subject.ts`: the identifier an integration is filed under, built-in or not, and which of its forms an installed integration has (`identityOfInstalled`); `score-mix.ts` also gives what the providers last settled about one integration (`integrationKnownOf`); `integration-mark.ts`: the mark a row, a page and a question show of that verdict (the level, the provider, its look, the red "!"), typed and read again by each process that draws it (`readIntegrationMark`), and its tooltip's words (`integrationMarkWords`); `provider-marks.ts`: a provider's `marks.json` and which of its marks draws a verdict; `provider-look.ts`: how a provider draws one verdict, typed and read again at each boundary; `mark-values.ts`: the typed values a mark is made of, each read from untrusted text and written back; `reserved-words.ts`: the words a label may not contain, read against Unicode's table of look-alikes (`../protocols/resolution/confusables.ts`); `provider-name.ts`: the name a provider is shown by, with who said it when it would pass for the browser's or another provider's, and where a line that holds one is cut so that its qualifier stays whole (`splitQualifier`); a listed provider's own name is as it gives it; `quoted-words.ts`: quoted words). Click-through shows the level and, beneath it, **the
actual evidence it rests on**
([`ADR-0006`](../../docs/decisions/ADR-0006-trust-indicator-from-observed-behaviour.md)). A
developer-only override (`../main/dev/score-levels.ts`) can preview levels no automatic path
reaches, always named as an override, never as observed or judged.

Nothing here observes what an app connects to or which operations it runs: the broker keeps no
per-app connection log, so the site-info view shows those rows as a provider's judgement or as
"Not observed yet".

**What it depends on.** [`src/contracts/`](../contracts/), the one definition of the
characters that draw as blank ([`src/standards/decoders/hidden-characters.ts`](../standards/decoders/hidden-characters.ts)),
which `provider-name.ts` cuts a name by, and the table of look-alikes in [`../protocols/resolution/`](../protocols/resolution/) (`confusables.ts`, the skeleton of a label);
otherwise `@noble/hashes` alone.

**What it must never import.** [`src/broker/`](../broker/) internals.

**Tied to Electron?** No: pure functions, no I/O.

**Owner stream.** `trust`, build step 7.

**What this component exists to prevent.** Overclaiming. It must never present something as
safer than it is; the honesty note about MSE being *obfuscation, not privacy* is the worked
example.

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.
