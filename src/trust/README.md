# `src/trust/`: the trust indicator

**What lives here.** The Website level this browser can observe (Level 1 or 2 of the Web3 Score
scale in the root `README.md`; `website-level.ts`), the Delivery level on the Connection-to-network scale
(`delivery-ladder.ts`), the connection ladder built from the broker's per-app connection log (a
different axis, still unwired: nothing observes per-app connections yet), operation scoring, and
the same-host hash tree check (`ddoc.ts`), whether a judged level counts at the name a page is shown at, given the names
an evaluation lists (`name-binding.ts`), and for an evaluation that lists none, at the address its manifest names
(`domain-binding.ts`, `ADR-0056`), the words about the home a Web3site names (`home-line.ts`), the mark a level is shown as (`web3-mark.ts`: the five ids, their labels and the rule that picks one, on the site class of `site-class.ts`; painted by `../renderer/web3-shield.ts`), whether an update offered to an installed app at a name is verified
(`app-update-trust.ts`), and what a Web3 Score provider answers, read as
[`web3-score-provider.md`](../../docs/architecture/web3-score-provider.md) defines it
(`score-provider.ts`; fetched by `../main/browsing/score-provider-client.ts`), and the block list a provider publishes with the matcher that holds several of them (`score-filters.ts`; `filter-words.ts`: the site info's "Blocked 3 requests" line and the Scores note beside a provider's block list switch; fetched by `../main/browsing/score-filter-lists.ts`, enforced by `../main/sessions/score-filter-gate.ts`), and what several providers say together (`score-mix.ts`: the level to show is the first provider's that judged the page, what each provider said, and what a mix may unlock needs the first provider in the order to have judged Level 4, none to warn and none to be still asking; the warnings every provider gave, each named, and the lowest Security level; `mix-words.ts`: the header's "1 of 3 says L2" and the tooltip's note of who differs; `warning-words.ts`: the red "Warning from Attila: phishing" line, the tooltip's "Warning: phishing (Attila)" and the Web3 Score page's Security line), and what they say of the contract an operation calls (`operation-subject.ts`: the `caip10:` identifier a provider files it under, the `evmcode:` identifier of its code, and a chain's number; `operation-functions.ts`: the `functions` an operation evaluation lists, read by shape and each skipped by itself when it breaks a rule, and its `nameCalls`, the hashes of the name-call declarations the provider confirms; `operation-mix.ts`: the lowest level any provider that judged it gave, and every answer beside it, with the functions each explains and the name calls each confirms (`confirmedBy`: whether every provider that is on lists one hash), the name the first calls the contract, and the words for how a lookup by the contract's code figured; `operation-explain.ts`: whose explanation of a function a confirmation uses, the first provider's in the person's order, none when providers name different signatures for it, the flags as the union, and how many providers explain it), and what a provider judges of one integration and how it draws a verdict (`integration-subject.ts`: the identifier an integration is filed under, built-in or not, and which of its forms an installed integration has (`identityOfInstalled`); `score-mix.ts` also gives what the providers last settled about one integration (`integrationKnownOf`); `integration-mark.ts`: the mark a row, a page and a question show of that verdict (the level, the provider, its look, the red "!"), typed and read again by each process that draws it (`readIntegrationMark`), and its tooltip's words (`integrationMarkWords`); `provider-marks.ts`: a provider's `marks.json` and which of its marks draws a verdict; `provider-look.ts`: how a provider draws one verdict, typed and read again at each boundary; `mark-values.ts`: the typed values a mark is made of, each read from untrusted text and written back; `reserved-words.ts`: the words a label may not contain, read against Unicode's table of look-alikes (`../protocols/resolution/confusables.ts`); `provider-name.ts`: the name a provider is shown by, with who said it when it would pass for the browser's or another provider's, and where a line that holds one is cut so that its qualifier stays whole (`splitQualifier`); the provider Orivon ships is not given to it, since its published name holds the browser's). Click-through shows the level and, beneath it, **the
actual evidence it rests on**
([`ADR-0006`](../../docs/decisions/ADR-0006-trust-indicator-from-observed-behaviour.md)). A
developer-only override (`../main/dev/score-levels.ts`) can preview levels no automatic path
reaches, always named as an override, never as observed or judged.

**What it depends on.** [`src/contracts/`](../contracts/), the broker's connection log
*through a contract*, never by reaching into broker internals, and the one definition of the
characters that draw as blank ([`src/standards/decoders/hidden-characters.ts`](../standards/decoders/hidden-characters.ts)),
which `provider-name.ts` cuts a name by, and the table of look-alikes in [`../protocols/resolution/`](../protocols/resolution/) (`confusables.ts`, the skeleton of a label).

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

**One entry shape for all three capability surfaces**
([`connection-log.ts`](connection-log.ts)). A network connect, an `orivon.fs` operation and an
`orivon.id` operation are alike in the one respect this component cares about: each is a broker
decision the app cannot see around. One shape with a `surface` discriminant spares every
consumer merging three arrays back together to answer "what did this app do, in order".

**Byte counts are part of that shape, and the connection ladder never exports a bare pattern
label.** Without bytes the ladder was cheaper to fake than to earn: exfiltrating files over many
short connections to many hosts earned the best grade (ADR-0006's amendment to section The insight this
rests on, finding 2). Real swarm traffic is roughly symmetric and exfiltration is not, so
[`connection-ladder.ts`](connection-ladder.ts) always returns `evidence` (the raw counts) and
`patternHeuristic` (the label) together, on every path. There must never be a function that
returns the label alone.

**Omitted connect patterns are carried alongside entries, not folded into them.** An omission is
a standing fact about the grant for the whole observation window, not an event at a timestamp
([`open-questions.md`](../../docs/open-questions.md) A43).

**`allAllowedWereGranted` checks granted patterns, not declared ones**, following A18's precedent
in [`connect-src.ts`](../broker/policy/connect-src.ts): the manifest may claim far more than was
approved. This module never sees a `Manifest`, so there is no declared set to compare against by
mistake.

**`OmittedConnectReason` is deliberately smaller than the broker's `ConnectSrcOmissionReason`.**
A malformed pattern is the app author's bug to fix; a user has no use for that distinction, so
whoever wires the real derivation maps the broker's reasons down to these.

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
either. `scripts/tests/pin-coverage-parity.test.ts` keeps the two copies in step (A179).

**`canonicalScoreName` accepts exactly the forms
[`web3-score-provider.md`](../../docs/architecture/web3-score-provider.md) section Names lists, and
`parseNames` drops the rest instead of rejecting the evaluation.** A name is a lowercase ASCII host name (at least two labels,
a last label that is not all digits so an IPv4 literal never counts and is neither `localhost` nor
`orivon`, 253 characters at most),
`ipns://<k51 key>` or `ipns://<DNSLink host>`. A client more lenient than the provider would count a
level at a name nobody judged it for; a client that rejected an unknown form would hide the whole
evaluation from an older Orivon the day a provider adds one. A non-empty list that leaves no name (past 16, or every
entry unknown) sets `namesUnusable` on the evaluation, so it counts at no name and does not fall back to the
manifest rule: a provider that listed names must not read as one that bound nothing. Only ASCII capitals are lowercased, because
a full Unicode lowercase maps the Kelvin sign to a "k". [`name-binding.ts`](name-binding.ts) imports
nothing, and knows nothing of how a name is resolved or read from an address.

**A function that breaks a rule is skipped, never the evaluation, and the shape check holds no hash** ([`operation-functions.ts`](operation-functions.ts)).
`functions` follows the reasoning of `parseNames`: a form a provider adds later must not hide the level from an older client, so a function this
reader cannot read leaves that function unexplained and every other function and the level as they were, and a list that is not a list, or holds more
than 64, is ignored whole. Each skip is returned as a fixed word, which the client logs with the provider's name and nothing the provider sent. This folder
imports no hashing, so whether a selector is the hash of its signature is checked where a call is decoded (`../wallet/eth/`); what is checked here
is the shape, which is also why the signature grammar is read here in full: the sentence's placeholders and the one name for each top-level type depend on it.
Two entries that list one selector are both skipped, whether or not the other can be read, because a provider that lists a form this reader cannot read may mean
the same function twice. An entry with a key the reader does not know is kept and marked (`unknownKey`) rather than skipped: it still explains, but the
risk rule never gives it the lowest label, so a danger flag a later version adds is not ignored into a lower risk.
`calls` and `show` are known keys, read for their shape alone: which parameter each names, and that its type is `bytes[]` for `calls` and `bytes` for
`show`. A `show` names the one form `dns-name` or the function is skipped (`show-form`), because a placeholder may name a `bytes` parameter only through it.
Neither marks the function `unknownKey`: the decoder reads a `calls` parameter's items itself, and the risk rule rates a `multicall` by the calls it makes.

**`nameCalls` is a fact beside the level, never an input to it** ([`operation-functions.ts`](operation-functions.ts), [`operation-mix.ts`](operation-mix.ts)).
A provider lists the hash of a name system's declaration to say it read that declaration against the verified source. The list is read like `functions` and `names`: a field
that is not a list, or holds more than 16, is ignored, an entry that is not `sha256:` and 64 lower-case hexadecimal digits is skipped, and neither hides the evaluation or moves
its level. It rides on the provider's row of the mix (`MixProvider.nameCalls`), beside the answer that row already says, because confirming takes both: `confirmedBy` is
confirmed only when every provider that is on judged the contract and lists the hash, and otherwise gives the reason in a fixed word (`unconfirmed`, `pending`, `some-silent`).
A provider that judged and does not list the hash is `unconfirmed` even while another is still being asked, since waiting would not change it. Nothing that sets a level or a risk
reads the list (`riskOfCall` takes the answers alone); a test of each pins that, so a later reader of a confirmed declaration cannot lower a risk through this field.

**`evmcodeFor` takes the code-shape hash, never the code** ([`operation-subject.ts`](operation-subject.ts)). The identifier of a per-person copy is the keccak-256 of
the 45 bytes of the minimal proxy a copy starts with, or of the whole code of any other contract. This folder imports no hashing, so
[`../wallet/eth/code-shape.ts`](../wallet/eth/code-shape.ts) holds the proxy rule and the hash, and a plain contract's account-proof code hash serves as it is, with
no need to fetch the code. `evmcodeFor` is pure over that hash and the 32-byte word of the implementation slot, and fails closed: no identifier for a hash that
is no code's (none, the hash of no code, zero), for a word that is not an address, or for a chain this build has no subject for.

**Website level evidence is a union of four, because a page's content can be named in four ways.**
`ContentEvidence` in [`website-level.ts`](website-level.ts) is a CID (`cid`), a DDOC hash tree (`tree`, the
bundle hash) or only a web server (`server`). The first two are Level 2 and say what a Web3 Score provider
would assess (a CID, or the bundle hash); a server is Level 1 and has nothing to assess, because a server's
word about its own files is not an identity. `isContentAddressed` is true for the first two only, and it is
what lets the Delivery level reach D2: a name proven on Ethereum that points at a server still leaves the files
in the server's hands. A server over plain HTTP (`protected: false`) is shown by the red Unprotected mark
instead of Web2, because a page nobody checked and anyone on the path could change is worse than one only its
server can.

The fourth is a page an integration served for a scheme it claims (`address`). Its bytes are the integration's word, so it is Level 2 with
nothing to assess but its address, `<scheme>://<name>`, which a provider files as `address:<scheme>://<name>` (`scoreIdOf`); `isContentAddressed` is false for it, as for
a server. What shows is the least of that level and the integration's own rating (`sourceCapBinds` says when the second binds), exactly as for any
page a source loaded, whether Orivon ships the integration or the person added it. Who served it is evidence beside the level, never in it.

**A provider's mark is data Orivon writes back, never text it passes on** ([`mark-values.ts`](mark-values.ts),
[`provider-marks.ts`](provider-marks.ts)). The internal pages allow inline styles and data images, so a colour, a label or a shape
that reached a style sheet, an element or an image as the provider sent it would run or deceive. Every value is read into a
type (`#rrggbb` into three bytes, a path into commands and numbers) and the drawing is made from the type. The label is
checked against the words Orivon draws itself after compatibility folding, accents and separators are dropped, so "Web 3"
and an accented "Web3" are `web3`. A restyle names its grade in the provider's own words ("Legacy" for Web2, "Web2 plus", an
emoji): its label may hold its own grade's word and no other word Orivon draws itself, so "Web3 Legacy", Cyrillic or Cherokee
"Web3", "Unprotected" and "Web?" on a Web2 restyle break the file. A restyle applies only to verdicts of its own grade, and the
level alone chooses the grade, so a restyle changes how a verdict is worded and drawn and never which grade it is. A Level 1
verdict can be drawn as anything the provider names it except another reserved word; it reads as Web3 only through the residue
the design notes below list. Ink that cannot be read on its plate leaves
the mark in the parsed set, flagged `readable: false`, rather than rejecting the file: the set is the provider's and one faint
colour is not a reason to lose the others, while `resolveMark` still never draws it as given.
The plate is measured over two fixed grounds, the darkest light surface and the lightest dark one, so a mark that reads
there reads on every surface it is drawn on and a provider can check a mark without knowing which, at the plate's tint at rest
and at the stronger one under the pointer (`PLATE_TINTS`, which a test holds to the stylesheet's two percentages). Orivon's
own graded inks are held to the same rule by a test. An icon path's bound is on the form written back, because that form is
what every later read sees; a bound on the form sent would accept a path once and refuse it when it is read back.

**The skeleton of a label is Unicode's own** ([`confusables.ts`](../protocols/resolution/confusables.ts), kept beside the name resolvers, which read it too, whose table is `confusables.json`, written
by `scripts/gen-confusables.mjs` from UTS #39's `confusables.txt`; the file carries its version and licence, whose full notice is [`confusables.LICENSE.txt`](../protocols/resolution/confusables.LICENSE.txt)). The reserved
words a label may not contain live in [`reserved-words.ts`](reserved-words.ts), apart from `mark-values.ts` so the renderer,
which imports `mark-values.ts`, does not bundle the table. The strings a provider sends for a person to read (its
name, an evaluation's name, summary and notes) are plain text by the same check as a label, in Unicode form C.

**A label is read as a word drawn, and the list of ways to draw one is not closed** ([`reserved-words.ts`](reserved-words.ts)).
Unicode's table maps one character to another, so it cannot see that two characters draw as one letter ("vv" as "w", "rn" as
"m") or that punctuation draws one (`\/\/`). The pairs and the punctuation shapes the file lists are folded on the label and on
the reserved words alike, so a word that holds a pair ("warning" holds "rn") is found written with the one character, and a
genuine word is never lost to the fold. They are the ones in common use; a provider that finds another still gets an added
mark's label past this rule. What bounds that is not the rule: an added mark is drawn beside the graded mark and never in its
place, each mark's tooltip and accessible name say which provider drew it, and a provider's name is shown with who said it
when it would pass for the browser's or another provider's (`provider-name.ts`). A new pair goes in the file's table with a test that fails without it.

**What a label goes through before it is compared** ([`reserved-words.ts`](reserved-words.ts)): Unicode compatibility form, lower
case, accents dropped, and everything that is not a letter, a digit, "?" or "!" dropped; each character read as UTS #39's table
reads it, again where the result is itself a character the table reads, with the small capitals and the ornamental marks it
leaves out; U+203D, U+2E2E, U+00BF, U+1367 and U+2370 read as "?" and U+26A0 as "!"; `l`, capital `I`, `1` and `|` read alike in any
case (the table reads a capital I as an `l`, so each character that reads differently by case is tried both ways, the first
eight of them, and every `l` is read as an `i`); circled, parenthesised and dingbat digits read as digits, and the Roman numerals
II, III and II.V right after Web read as 2, 3 and 2.5 as a word of their own ("Web III" and "Weblll", not "Web Lite" or
"Weblink"); and the pairs and punctuation shapes of the paragraph above. The provider standard lists the same folds for a
provider to read.

**A restyle's label is bounded by the refusal of the other reserved words, and by nothing else.** A restyle takes the graded
mark's place, so the fold in `reserved-words.ts` is all that stands between its label and the word of another grade. What it
cannot see is the residue, one list:

- a letter that draws as one of Web3's and that Unicode's table lacks: U+15EF (a Canadian syllabics letter) and U+2C72 (a Latin
  capital W with hook) drawn as the W, and U+025C (a reversed open e) drawn as the 3, so a Web2 restyle labelled with U+15EF
  followed by "eb3" is drawn with that label;
- a number written out in words: "Web Three", "Web Two", "Webthree";
- a look-alike that needs the other case once eight characters before it have used the tries (`CASE_CHOICES`): after
  compatibility form a Roman numeral such as VIII is several letters, so a short label can hold more than eight characters that
  read differently in capitals and in lower case. Eight capital I's followed by U+019C, "e", U+0184 and "3" read nothing; seven
  read `web3`.

None is chased letter by letter or word by word: a restyle dresses verdicts of its own grade only, the level alone chooses the
grade, a graded mark in a word of its own says the browser's word for the grade beside it in its tooltip and accessible name
("Legacy (Web2), a mark from P"), and the shield's label says the grade first ("Website level 1 (Web2), judged by P (its mark:
Legacy)"). A person who reads the words reads the grade; only the plate alone can mislead, and only in the residue.
`reserved-words.test.ts` pins one label of each entry to this limit, so a table that learns one fails the test and the entry goes.

**What a verdict is drawn as is settled once, in main, and handed on typed** ([`provider-look.ts`](provider-look.ts)). A
`ProviderLook` holds the provider's name, the restyle of the graded mark when the level shown is the grade the provider
gave, and the mark the evaluation names. `readLook` reads it again from anything that crossed a process, so a payload
altered on the way draws Orivon's marks. `provider-look.ts` imports only `mark-values.ts` and is safe for the renderer.

**What an `<orivon-mark>` element draws, and the card of a press, are typed once in main and read again where they land** ([`mark-draw.ts`](mark-draw.ts), [`mark-card.ts`](mark-card.ts)). The preload that draws a page's marks and the renderer page of the card both import these files, so they read a draw or a card as a value that crossed a process, and a payload altered on the way draws nothing. The card shows a subject the page chose, so every invisible or reordering character in it is replaced before it is shown.

**Cyrillic and Greek letters mixed with Latin ones are refused in a label**, because they draw as Latin ones and the
reserved-word check cannot see through them; a label wholly in either script is fine.
