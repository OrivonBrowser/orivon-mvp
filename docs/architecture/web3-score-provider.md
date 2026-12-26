# Web3 Score providers

**Audience: anyone running a Web3 Score provider, or writing a client that reads one.** This page
is the wire format, precise enough to implement without reading Orivon's code. `ADR-0054` says why
it has this shape; [web3-score-manager](https://github.com/OrivonBrowser/web3-score-manager)
is a tool that builds a provider as a static site.

A Web3 Score provider publishes judged levels from the scale below (the README
lists it): the levels a browser cannot observe by
itself, such as "this site's code is open source and runs nothing external without consent".
Each judgement is attached to a content identity: a site without DDOC has
no stable identity, so nothing can be said about it. An evaluation may also list the names the
content was judged at, and a client then counts the judgement only at those names and at the content's own address.

The standard is `orivon-web3-score/1`.

## The provider address

A provider is any address Orivon can open: `https://scores.example/score`,
`http://127.0.0.1:7860/score`, `ipfs://bafy…/score`, `scores.eth/score`. Orivon resolves the
address exactly as its address bar resolves the same text, so a protocol Orivon learns to open is
a protocol a provider can be published on, with no change here.

Below, `P` is that address with any trailing `/`, query and fragment removed. Every file a client
fetches is a path under `P`. When `P/provider.json` does not exist and `P` does not already end in
`/score`, Orivon asks `P/score/provider.json`, and if that answers, `P/score` is `P` from then on:
a person types the name a provider is known by (`attila.example.eth`), and a web3-score-manager
build publishes its files in the `score/` folder under it.

## What a client fetches

Four kinds of file, all JSON in UTF-8, each at most 1 MiB: the provider's description, buckets of evaluations, and
optionally one block list and one set of marks.

### `P/provider.json`

```json
{
  "standard": "orivon-web3-score/1",
  "name": "Orivon test provider",
  "bucketHexChars": 2,
  "about": "https://scores.example/about"
}
```

| Field | Required | Meaning |
|---|---|---|
| `standard` | yes | Exactly `orivon-web3-score/1` |
| `name` | yes | 1 to 80 characters. Shown beside every level this provider judges. A client shows the name with "(as it names itself)" after it when the name holds Orivon's, reads as the name of another provider the person has on, or holds the whole name of one of four letters or more ("Attila Official") (case, spacing, accents, letters that look alike and a trademark sign or a superscript digit make no second name), so a provider cannot be credited as the browser or as another provider. The name before the qualifier is written as it is drawn (a character that draws as nothing or as a blank is spelled as `\u{...}`, a run of white space is one space, a run of combining marks keeps three) and cut with `...` so that the whole, qualifier included, is at most 60 characters, which the badge of the question and of the confirmation sheet and the operation line of the sheet show whole. A sheet or panel too narrow for the whole line wraps the name before the qualifier and draws the qualifier unbroken. Four places cut a qualified name shorter: the site info header and the red warning line under it (16 characters), and the shield's tooltip and the warning fact of the question (40). Each spells a hidden character before it counts, cuts only the name before the qualifier, and keeps the qualifier whole, as "(self-named)" in the 16 |
| `bucketHexChars` | yes | 1 or 2: how many hex characters name a bucket (16 or 256 buckets). A client refuses any other value, for the reason section What the provider learns gives |
| `about` | no | An address where a person reads who runs the provider and how it judges |

### `P/<subject>/<bucket>.json`

`<subject>` is `website`, `operation`, `connection` or `integration`. `<bucket>` is the first `bucketHexChars`
characters of the lowercase hex SHA-256 of the identifier's UTF-8 bytes, the whole identifier
including its type prefix.

```json
{
  "standard": "orivon-web3-score/1",
  "subject": "website",
  "bucket": "4c",
  "entries": [ { "id": "sha256:26054c51…", "name": "ASGARDEX", "…": "…" } ]
}
```

`subject` and `bucket` repeat the path; a client rejects a file where they differ from what it
asked for. `entries` holds every evaluation whose identifier falls in that bucket. The client
finds its identifier there itself.

**No entry is not an error.** A provider answers 404 for a bucket it has nothing in, or serves
the file with an empty `entries`; both mean "no score". Any other failure (an unreachable host, a
status other than 200 or 404, a malformed file) means "this provider did not answer", which a
client shows as such and never as "no score". A client that already holds a provider's score for a site keeps showing it while the
provider cannot be asked; only an answer the provider gives replaces it.

### `P/filters.json`

A provider may publish a block list: resources a client can refuse to load, whichever site asks for them. It is one
file, not a bucket, because it is matched on the client and a lookup of it names no site.

```json
{
  "standard": "orivon-web3-score/1",
  "subject": "filters",
  "updated": "2026-10-20",
  "rules": [
    { "match": "host-suffix", "value": "tracker.example", "kind": "tracker", "note": "Sells browsing histories." },
    { "match": "url-prefix", "value": "https://cdn.example/ads/", "kind": "ad" }
  ]
}
```

| Field | Required | Meaning |
|---|---|---|
| `standard` | yes | Exactly `orivon-web3-score/1` |
| `subject` | yes | Exactly `filters` |
| `updated` | yes | The day the list last changed, `YYYY-MM-DD` |
| `rules` | yes | At most 20,000 rules; a file that lists more is not used at all |

A rule is `{ "match", "value", "kind", "note"? }`:

- `match` is `host-suffix` or `url-prefix`. A client reads past a rule of another `match` or `kind` and never blocks
  by it, so a later addition does not make the file unusable to an older client.
- `value`, for `host-suffix`, is a host name of two or more labels in letters, digits and hyphens, such as
  `tracker.example`: it matches that host and every host below it (`px.tracker.example`), never a host that merely ends
  in the same letters (`nottracker.example`). For `url-prefix` it is an `http://` or `https://` address with a host,
  without credentials or a fragment, and it matches an address that begins with it, at that host and port. A prefix that
  names only a host (`https://ads.example`) ends at the host (`https://ads.example/`), so it cannot match a longer host.
- `kind` is `tracker`, `ad` or `malicious-script`. It is a label for the person and for a client that wants to treat kinds
  apart; a client that blocks blocks every kind it knows.
- `note` is at most 300 characters, for a person.

A client rejects the whole file for a rule that breaks this, or for a missing or malformed field, as it rejects an
evaluation that breaks the standard: a list read in part would block by rules the provider did not mean to stand alone.
A rejected file leaves the last list the client read in use.
A provider with no block list answers 404, which is "none"; any other failure means "this provider did not answer", and
a client keeps the last list it read.

### `P/marks.json`

A provider may publish its own marks: how the grades it gives are drawn, and marks of its own to draw beside them. It is
one file, not a bucket, and the same for everyone, so a request for it names no site.

```json
{
  "standard": "orivon-web3-score/1",
  "subject": "marks",
  "updated": "2026-11-05",
  "marks": [
    {
      "id": "web3",
      "label": "Web3",
      "tone": "#16a34a",
      "ink": { "light": "#14532d", "dark": "#bbf7d0" },
      "restyles": "web3"
    },
    {
      "id": "audited",
      "label": "Audited",
      "tone": "#2563eb",
      "ink": { "light": "#1e3a8a", "dark": "#bfdbfe" },
      "icon": { "path": "M12 2 L22 22 L2 22 Z" },
      "note": "A person read every line of this code."
    }
  ]
}
```

| Field | Required | Meaning |
|---|---|---|
| `standard` | yes | Exactly `orivon-web3-score/1` |
| `subject` | yes | Exactly `marks` |
| `updated` | yes | The day the file last changed, `YYYY-MM-DD` |
| `marks` | yes | At most 16 marks; a file that lists more is not used at all |

A mark is `{ "id", "label", "tone", "ink", "icon"?, "note"?, "restyles"? }`. Every value is typed, and a client writes it
back in its own form: a provider chooses colours, a label and a shape, never markup, style text or an address.

- `id` is a lower-case word: `a` to `z`, then `a` to `z`, `0` to `9` and `-`, at most 24 characters. It is unique in the file.
  An evaluation names a mark by it.
- `label` is 1 to 12 characters, drawn as plain text. A client reads it in Unicode form C. It holds no control,
  bidirectional or zero-width character, no space at either end, no run of three combining marks, and no mix of Latin,
  Cyrillic and Greek letters, which draw as each other.
- `tone` is `#rrggbb`, in either letter case: the colour of the mark's dot, and of its plate at a 13% tint (22% under the pointer, on the address bar's button).
- `ink` is `{ "light", "dark" }`, each `#rrggbb`: the colour of the label in the light and in the dark theme. The ink must
  reach a contrast ratio of 4.5:1 on the plate, the tone at a 13% tint over `#e4e4eb` for `light`, the darkest of the light
  surfaces a mark is drawn on, and over `#35294b` for `dark`, the lightest of the dark ones, and again at the 22% tint the
  plate is drawn at under the pointer (the lower of the two ratios counts); a mark that reads there reads on every other.
  Orivon's own graded inks reach the same ratio. A restyle whose ink falls short leaves the
  client's own look for that grade; an added mark whose ink falls short is not drawn. Either stays in the file.
- `icon` is `{ "path": "<d>" }`: one SVG path for a view box of 24 by 24 that the client chooses, of at most 1,024
  characters as the client writes it back (a space between values, no blanks, no trailing zeros), which is how it reads it on
  every later start; a path whose written-back form is longer is refused, however short it was sent. It begins with a move, and uses the commands `M m L l H h V v C c S s Q q T t A a Z z` with plain decimal
  numbers, none past 100 (360 for an arc's rotation), no exponent and no plus sign. A client draws it in the mark's tone and
  writes it back as commands and numbers alone. The shape of an icon is not checked, so a provider can draw a glyph that
  resembles the client's own, in any tone: a client shows a provider's marks with that provider's name.
- `note` is at most 300 characters of plain text, for a person.
- `restyles` is `web2`, `web25` or `web3`: the mark is how this provider draws that graded mark (Web2, Web2.5 or Web3).
  At most one mark restyles each.

A label may not be, or contain, a word the client draws itself: `web2`, `web2.5`, `web3`, `web?`, `unprotected`,
`warning`, or an exclamation mark. The client folds a label before it compares, so a word written in a form that draws as
one of these breaks the file as the plain word does. The folds, all of them:

- Unicode compatibility form and lower case, accents dropped, and every character that is not a letter, a digit, "?" or "!"
  dropped: "Web 3", "WEB-3", "Web/3" and a "Web3" with an accent on the e are `web3`.
- Each character is read as Unicode's table of characters that look alike (UTS #39, the "confusables" data) reads it, and
  read again where the result is itself a character the table reads, with the small capitals and the ornamental marks that
  table leaves out: the same word wholly in Cyrillic letters is `web3`. U+203D, U+2E2E, U+00BF, U+1367 and U+2370 read as
  "?", and U+26A0 reads as "!".
- `l`, capital `I`, `1` and `|` read alike, in any case: the table reads a capital I as an `l` and a lower-case one as an
  `i`, so each character that reads differently in capitals and in lower case is tried both ways (the first eight of them),
  and every `l` is read as an `i`.
- Circled, parenthesised and dingbat digits read as digits (U+2462 and U+2778 are 3), and the Roman numerals II, III and II.V
  right after Web read as 2, 3 and 2.5, as a word of their own: "Web III", "Web Ill", "Weblll" and Web followed by U+2162
  are `web3`, while "Web Lite", "Web Link" and "Weblink" are not, their numeral being followed by a letter.
- Two characters that draw as one letter read as it, in the label and in the reserved word alike: `vv` and `uu` for `w`,
  `cl` for `d`, `ri` for `n`, `lo` for `b`, `rn` for `m` (so "Waming" is `warning`), and the punctuation that draws a letter
  (`\/\/`, `\X/`, `\^/` for `w`, `|\|` for `n`, `|_|` for `u`), so "VVeb3", "Vveb3" and `\/\/eb3` are `web3` as well.

The pairs are the ones in common use, not every one that could be drawn: a label drawn some other way is not refused by this
rule, and what remains is the tooltip and accessible name of each mark, which say which provider drew it.
A mark that restyles a graded mark names that grade in the provider's own words: `Legacy` for `web2`, `Classic`, `Web2 plus` and an
emoji are drawn as given. Its label may hold the graded mark's own word, read as above (`Web2`, `WEB 2` and `Wéb2` for `web2`,
`Web2.5` and `Web 2.5` for `web25`, `Web3` and `VVeb3` for `web3`), and no other word the client draws itself: a restyle whose
label holds another reserved word (`Web3 Legacy` or a Cyrillic `Web3` on a `web2` restyle, `Web?`, `Unprotected`) breaks the file,
as an added mark's label does. That refusal is all that bounds a restyle's label, so its limit is the rule's. What the rule does
not see, and a restyle labelled so is drawn:

- a letter that draws as one of a reserved word's and that the table above does not read as it: U+15EF or U+2C72 in place of
  the W of `Web3`, U+025C in place of its 3;
- a number spelled out in words: `Web Three`, `Web Two`, `Webthree`;
- a look-alike that needs the other case once eight characters before it have used up the tries: Unicode compatibility form
  writes a Roman numeral such as VIII as several letters, so eight capital I's, then U+019C, `e`, U+0184 and `3` are not read
  as `web3`, and seven capital I's before them are.

A restyle dresses the verdicts of its own grade only, and a graded mark in a word of its own names the client's word for the
grade beside it in its tooltip and accessible name ("Legacy (Web2), a mark from P"), as the shield's words do ("Website
level 1 (Web2), judged by P (its mark: Legacy)"). The plate carries only the label. The provider is named in the plate's
tooltip, in the badge text of the confirmation sheet and of the question ("L4 · Attila", before the plate) and in the
site info's glance ("judged by P"). An added mark's label is free text beyond the rule above.
Web?, Unprotected and the red "!" that marks a warning are the client's: no mark restyles or adds them.

A client rejects the whole file for a missing or malformed field, a value that breaks a rule above, a repeated `id`, or
two marks that restyle one graded mark: a set read in part would draw a verdict with a mark its provider meant to stand with
others. Fields this page does not name are ignored, at every level. A rejected file leaves the last set the client
read in use. A provider with no marks answers 404, which is "none", and the client draws its own marks; any other failure
means "this provider did not answer", and a client keeps the last set it read.

A client fetches the file as it fetches a block list: whole, held in memory, and asked for again about once a day; a
provider it has not asked yet is asked the first time one of its verdicts is drawn, and until the file arrives that verdict is
drawn with the client's own marks. The request carries no credentials and is capped in size. The client resolves which marks
draw a verdict once, where it holds the verdict, and hands the surfaces that draw it only the typed values, read again at
each boundary; a surface applies a tone, an ink and a path and nothing else of a provider's.

#### Which mark draws a verdict

A website or integration evaluation may name one of its provider's marks in `mark`. A client draws a verdict the provider
gave like this, and only such a verdict; a level the client observed itself is drawn with the client's own marks.

- **The graded mark is always drawn**, and the level alone decides which: Web2 for Level 1, Web2.5 for 2 and 3, Web3 for 4.
  It takes the look of the provider's mark that restyles that grade, when its file has one that reads, and the client's own look
  otherwise. A restyle never dresses a verdict of another grade: a Level 1 verdict never takes the look the provider gave its Web3 mark.
- **A mark the evaluation names is drawn beside it**, never in its place, when it is not a restyle and its ink reads.
- **An id that adds nothing leaves the verdict as it is.** An id the file does not hold, a mark whose ink falls short, and a
  file the client does not have yet draw no added mark, and the graded mark stands: a mark is how a verdict is drawn, never
  whether it counts. An evaluation whose `mark` is not an id in the form above is read as naming none.
- **A mark changes nothing else.** The shield's colour, the level, what a mix may unlock, the cap a source puts on a page and
  the counts a client keeps follow the level and never the mark.
- **It is the provider's.** A client names the provider whose mark it draws wherever it draws one: in the mark's tooltip and
  accessible name, and in the words of the shield. A graded mark in a word of the provider's own also names the client's word
  for the grade there. A mark never feeds the counts of sites by class a client reports.

### Test vectors

| Identifier | SHA-256 starts | Bucket at 2 |
|---|---|---|
| `sha256:26054c511f3394b66c6a022a48d82e559d637ac4b111657482ec6b7a7447fbcf` | `4c965259` | `4c` |
| `sha256:b6761c9738dab8dae6c3ac00c9d048e26992ebbd5f095601f1b8e4782ee24cb2` | `daf1e649` | `da` |
| `cid:bafybeieqer67ojhi6q3eiatmrcu3r3mqjehn7hwit2satqjfnljo65fb4q` | `c6256e78` | `c6` |
| `arw:7hY2dQxLwq0tZ5Nf_3vKpB8mR1cJ4sEoUaGiTkWnXyA` | `68d3be4e` | `68` |
| `btmh:12200123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef` | `26e6b79d` | `26` |
| `btih:0123456789abcdef0123456789abcdef01234567` | `4f44e2c6` | `4f` |
| `ethfs:0123456789abcdef0123456789abcdef01234567` | `5386d69d` | `53` |
| `caip10:eip155:1:0x27264c6ae4ec65fd14c0fb55c2dc71eaa8956cb4` | `a52f4ff0` | `a5` |
| `evmcode:eip155:1:0xff57f28f656c69868fdeb4be6c6384dcab4ca2063756ff519b823536d862b82b:0xfaa23592aca10a6d8875b18ea86954e8eb6d8d72` | `c7727d07` | `c7` |
| `integration:26054c511f3394b66c6a022a48d82e559d637ac4b111657482ec6b7a7447fbcf#swap-quotes` | `4fb50266` | `4f` |
| `integration:decl:26054c511f3394b66c6a022a48d82e559d637ac4b111657482ec6b7a7447fbcf` | `43134bb4` | `43` |
| `integration:builtin:ethfs` | `178c8cf0` | `17` |

## Identifiers

An identifier is `<type>:<value>`, ASCII with no whitespace.

| Type | Value | Subject | Looked up by Orivon in this build |
|---|---|---|---|
| `sha256` | 64 lowercase hex: an Orivon bundle hash ([bundle-hash.md](bundle-hash.md)) | `website` | yes |
| `sha256` | 64 lowercase hex: the SHA-256 of a library's, an extension's or a component's own file | `integration` ([below](#integration-identifiers)) | yes |
| `integration` | 64 lowercase hex, `#`, and a declaration id: an integration installed with its site's bundle pinned | `integration` ([below](#integration-identifiers)) | yes |
| `integration` | `decl:` and 64 lowercase hex: the SHA-256 of the canonical JSON of an integration's declaration, for an integration that is only data | `integration` ([below](#integration-identifiers)) | yes |
| `integration` | `builtin:` and the name of an integration Orivon ships (*provisional*, [below](#integration-identifiers)) | `integration` | yes |
| `cid` | A CIDv1 in lowercase base32: the root of IPFS content | `website` | yes |
| `arw` | An Arweave transaction id: 43 characters of base64url, exactly | `website` | yes |
| `btmh` | A torrent's SHA-256 multihash in lowercase hex: `1220` and 64 hex characters, 68 in all | `website` | yes |
| `btih` | A torrent's SHA-1 info-hash in lowercase hex: 40 characters. An older, weaker hash than `btmh` | `website` | yes |
| `ethfs` | The pointer of an EthFS file on Ethereum in lowercase hex: 40 characters, without the `0x` (the address `eth://0x<pointer>` names). The pointer commits to the file's bytes | `website` | yes |
| `address` | `<scheme>://<name>`: a page an integration serves for a scheme it claims, in the integration's own spelling of the name (the scheme is a lowercase letter and up to 30 lowercase letters or digits; the name is lowercase letters, digits, `.` and `-`, the first and last a letter or a digit, at most 63 characters). A provider files the page under the address alone, never under what the integration answered for it | `website` ([below](#address-identifiers)) | yes |
| `caip10` | A CAIP-10 account of an EVM contract: `eip155:`, the chain's number without leading zeros, `:`, and `0x` with 40 lowercase hex characters, so the whole identifier reads `caip10:eip155:1:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48`. A provider files a contract under the lowercase spelling alone, because its bucket is the hash of the whole identifier. The contract an operation calls; another namespace is not looked up | `operation` | yes |
| `evmcode` | The code a contract runs, for a contract that one factory copies once for each person: `eip155:`, the chain's number without leading zeros, `:`, `0x` and 64 lowercase hex characters (the keccak-256 of the contract's code shape), then `:0x` and 40 lowercase hex characters when the contract holds an implementation. [Below](#code-identifiers) says how each part is made | `operation` | yes |
| `caip2` | A CAIP-2 chain, such as `eip155:1`: a network a connection reaches | `connection` | no |
| `origin` | An `https://host[:port]` origin: a service a connection reaches | `connection` | no |

An identifier is written exactly as its row says: another case, length, padding or a second colon (but for the one
`integration:builtin:<name>` has) is not that type, and a value that breaks its form is not looked up. A provider that does not know a type simply has no entry for it, and a client that does not
know a type never asks for it, so a provider may add types without breaking an older client.

A provider may publish operation, connection and integration subjects now; this build of Orivon reads `website`
buckets, for each integration, built in or installed, `integration` buckets ([How Orivon uses an answer](#how-orivon-uses-an-answer),
[Integration levels](#integration-levels)), and
for the contract a confirmation concerns `operation` buckets and the `functions` of their evaluations ([Operation scores](#operation-scores)). It reads a
website's operations and connections from inside its evaluation, and no other operation bucket and no `connection` bucket. It also reads each chosen
provider's `P/marks.json` ([below](#pmarksjson)) and draws the verdicts that provider gave with it, keeping an
evaluation's `mark` with the verdict so that the mark it names is drawn.

### Address identifiers

A page an integration serves for a scheme it claims (`fixproto://hello`) has no content hash Orivon could check, so a provider files its
`website` evaluation under the address, `address:fixproto://hello`. Orivon observes such a page at Level 2 and shows the Level 3 or 4 a provider
judged it, as it does for any website. The page also shows no more than the integration that served it is rated, which is the integration's
own verdict under [Integration identifiers](#integration-identifiers): built in or installed, an integration that no provider rates lends Level 2.
The address is the name in the integration's own spelling (what it answers when asked for the canonical form of the name), so one page has one
identifier however a person typed it.

A name whose chosen record is a contract (a `web3` record) is the page of that contract, read by the integration that serves `web3://` addresses and
shown at the name's own address. A provider files it under exactly the identifier that integration's own page of the same contract has: the address in the
spelling the integration gave it, with the chain in it whenever that spelling carries one (`address:web3://0x00000000000000000000000000000000000a1101`), whichever
name opened it. A mount that does not say which contract it read, or reads another than the record names, is not filed and not served. The page shows no more than
the lowest rating of the two integrations it rests on: the integration that read the contract, and the Web3 Sites load row, which a provider rates as
`integration:builtin:load-web3` as it rates every row of the load order.

### Integration identifiers

An `integration` evaluation is about one integration, not about the site that offers it. An installed site pins one bundle
for all its integrations, so the bundle hash alone gives every integration of the site one verdict, and a new verdict at every
update of the site. An integration is filed under the identifier of what it is, and under its own declaration:

| The integration | Its identifier |
|---|---|
| Installed with its site's bundle pinned | `integration:<64 hex>#<declaration id>`: the bundle hash without its `sha256:`, a `#`, and the id its declaration gives it (lower-case letters, digits, `.`, `_` and `-`, at most 64 characters, the first a letter or a digit) |
| A library or an extension: one file pinned by its own hash | `sha256:<64 hex>`: the SHA-256 of that file |
| A component or a standard with a file of its own, installed without its site's bundle pinned | `sha256:<64 hex>`: the SHA-256 of that file |
| Only data (a score provider, a catalogue, a search: no code bundle and no file) | `integration:decl:<64 hex>`: the SHA-256 of its declaration as Orivon's manifest reader returns it (see below), even when its site's bundle was pinned |
| Shipped with Orivon | `integration:builtin:<name>`: `builtin:` and the name of its row, in the characters of a declaration id. The row of a standard is `builtin:std-<CODE>`, with the standard's code in upper case; its identifier writes the letters in lower case (`integration:builtin:std-eth_0_1` for `ETH_0_1`), and a row id that is already lower case is unchanged. Codes are upper-case letters, digits and `_`, so two standards never share an identifier |

Which one an integration has is the first of these that fits, in this order: a library or an extension is its file; one with no
code (data only, no file of its own) is its declaration, even when its site's bundle was pinned, so that its identifier does not
depend on what else the install held or change at an update of the site; any other integration whose site's bundle was pinned is that bundle's, so a component that also names its own file is filed by the
bundle, as the other integrations of its site are; one with only a file of its own is that file; one with neither is its
declaration. A link scheme is the exception to that last form: its links go to the site that offers it, which its declaration
does not name, so a link scheme with no bundle pinned has no identifier. The hashed declaration is the one Orivon's manifest reader returns for the type: only the keys the type defines (a key it does
not know is dropped), the values as read. Its canonical JSON has the keys of every object in UTF-16 code-unit order and no
white space, the text a module is hashed as. For `{"type":"web3-score","id":"scores","name":"Scores","address":"https://scores.example/score"}` the text is
`{"address":"https://scores.example/score","id":"scores","name":"Scores","type":"web3-score"}` and the identifier is
`integration:decl:178575d7ba578c7387236d75704f77c23155252ec0ef19afe20b80db576d3665`. A provider hashes the declaration as the reader would return it, not the raw manifest entry: a reformatted declaration keeps its identifier, and an edited one has
another. An integration none of these names has no identifier and is not filed. The identifier sits in the bucket of its
SHA-256 like any other, and a value that breaks its form is not another identifier and is not looked up.

Every integration is judged the same way, whether it is built into the browser or installed from a site, and whatever it
is: a source that loads content, a name resolver, a provider of a standard, a protocol. The subject, the scale, the marks and
the way a client shows the verdict make no exception for a built-in or for a kind, and the identifier is the only difference. The
level that caps a page resting on an integration, and the level the code-grant prompt shows beside an installed one, are the level
of this verdict, 1 to 4, as a website's is. The identifier of a built-in is *provisional*: it is the id of its row, with the letters of a standard's row
lower-cased, until Orivon's built-in integrations are published as packages beside the others, and then it is the bundle hash
like any other. Publishing them is what settles it.

An integration evaluation is on the website scale ([Scales](#scales)), so its level groups as a website's does: 1 is Web2,
2 and 3 are Web2.5, and 4 is Web3. A client reads its `trustlessity`, `summary`, `version`, `evidence`, `warnings`,
`security` and `mark`. It reads no `names`, `operations` or `connections` from it: an integration is pinned content, not a
name, and it is judged as a whole. A warning is the provider's word that the integration is bad, as for a site.

### Code identifiers

Some contracts are made once for each person by one factory, such as a resolver every account gets. Thousands of copies run the
same code, and no provider can file an entry for each address. An `operation` evaluation may be filed instead under the
identifier of the code, `evmcode:eip155:<chain>:0x<64 lowercase hex>`, followed by `:0x<40 lowercase hex>` when the contract
holds an implementation. Its `id` is that identifier, it sits in the bucket of the SHA-256 of that identifier like any other, and
its `functions` are read as those of a `caip10` entry are. Every letter is lowercase.

The 64 digits are the keccak-256 of the contract's *code shape*:

- Code that starts with an EIP-1167 minimal proxy, with or without bytes appended: the 45 bytes of the proxy alone. A proxy is
  the 10 bytes `363d3d373d3d3d363d73`, 20 bytes naming the contract it delegates to, then the 15 bytes
  `5af43d82803e903d91602b57fd5bf3`. The bytes appended are data of the one copy, as its storage is, and the proxy never runs
  them, so every copy of one delegate has one shape.
- Any other code, a proxy cut short by a byte included: the whole code, which is the account's code hash.

The 40 digits are the address in the contract's own ERC-1967 implementation slot,
`0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc`. They are left out when the slot holds zero. A slot whose
word has any of its upper 12 bytes set does not hold an address, and a contract with such a slot has no `evmcode` identifier.

A contract whose ERC-1967 beacon slot,
`0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50`, is not zero has no `evmcode` identifier: what runs is
the beacon's choice, not the code's. A provider files none for any other proxy that keeps its target in another slot either:
the identifier names the code of the proxy, not what it runs, and a client cannot tell such a proxy apart.

For the clone of `0x8e77da0dab32efcc1c75e0bd0e17680ebe0b1414` whose slot holds
`0x000000000000000000000000faa23592aca10a6d8875b18ea86954e8eb6d8d72`, the identifier is
`evmcode:eip155:1:0xff57f28f656c69868fdeb4be6c6384dcab4ca2063756ff519b823536d862b82b:0xfaa23592aca10a6d8875b18ea86954e8eb6d8d72`
([the test vectors](#test-vectors) list its bucket). The type is optional: a provider that files none, or a client that does not
know it, leaves a contract rated by its own address alone.

## The evaluation

```json
{
  "id": "sha256:26054c511f3394b66c6a022a48d82e559d637ac4b111657482ec6b7a7447fbcf",
  "name": "ASGARDEX",
  "version": "1.45.3",
  "evaluated": "2026-10-03",
  "trustlessity": { "level": 3, "privacy": false },
  "summary": "Open source, and runs only its own bundled code.",
  "operations": [
    { "name": "Send from the keystore wallet", "trustlessity": { "level": 3, "privacy": false }, "note": "Signed locally." }
  ],
  "connections": [
    { "name": "Blockchain data APIs", "trustlessity": { "level": 1, "privacy": false }, "note": "Answers are not checked against the chain." }
  ],
  "evidence": ["https://github.com/asgardex/asgardex-desktop"],
  "names": ["asgardex.eth", "ipns://docs.asgardex.example"],
  "warnings": [{ "kind": "phishing", "note": "Copies the login page of another wallet." }],
  "security": { "level": 2, "note": "An admin key can change the contracts." }
}
```

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | The identifier this evaluation is about. It falls in the bucket it is listed in |
| `name` | yes | 1 to 80 characters |
| `version` | no | At most 40 characters: the release that was evaluated |
| `evaluated` | yes | `YYYY-MM-DD`: when |
| `trustlessity` | yes | `{ "level": n, "privacy": bool }` on the subject's scale below. `privacy` may be left out, meaning false |
| `summary` | no | At most 600 characters, for a person |
| `operations` | no | Website only: at most 32 parts on the operation scale |
| `connections` | no | Website only: at most 32 parts on the connection scale |
| `evidence` | no | At most 10 addresses a person can check the judgement against |
| `names` | no | Website only: the names the content was judged at, [below](#names). Absent means the evaluation lists none |
| `warnings` | no | Website and integration only: at most 8 warnings about the content, [below](#warnings-and-security). Absent means the provider warns of nothing |
| `security` | no | Website and integration only: `{ "level": n, "note"? }` with `n` from 1 to 4 and a `note` of at most 300 characters, [below](#warnings-and-security). Absent means the provider gives no Security level |
| `mark` | no | Website and integration only: the `id` of one of the provider's own marks ([`P/marks.json`](#pmarksjson)). A value that is not an id in that form is read as absent, and the evaluation still counts |
| `functions` | no | Operation only: at most 64 functions of the contract the provider explains, [below](#functions). Ignored on any other subject |
| `nameCalls` | no | Operation only: at most 16 hashes of name-call declarations the provider confirms, [below](#name-calls). Ignored on any other subject |

A part is `{ "name", "trustlessity", "note"?, "id"? }`: `name` 1 to 80 characters, `note` at most
300, and `id` an identifier of the part's own subject when it has one.

Every string an evaluation or a description holds for a person (a provider's `name` and `about`, an evaluation's `name`,
`version` and `summary`, a part's `name` and `note`, a warning's and a Security level's `note`, a function's `does` and `note`) is plain text: a client
reads it in Unicode form C, and an evaluation that holds a control, bidirectional or zero-width character is read as
not one. A client draws such a string as text and never as markup.

### Names

A website evaluation may list the names its content was judged at. A name is one of three forms:

| Form | Example | Rule |
|---|---|---|
| A host name | `vitalik.eth`, `docs.ipfs.tech` | Lowercase ASCII (IDNA A-labels), at least two labels of `a-z`, `0-9` and `-`, none starting or ending with `-`, a last label that is not all digits (so no IPv4 literal) and is neither `localhost` nor `orivon`, 253 characters at most. An ENS name or a DNS host |
| An IPNS key | `ipns://k51qzi5uqu5d...` | `ipns://` and a base36 CIDv1 libp2p key, which starts `k51` |
| An IPNS DNSLink host | `ipns://docs.ipfs.tech` | `ipns://` and a host name by the first rule, 253 characters at most |

A provider lists a name once within an evaluation and lists at most 16 names. A name may appear in
several evaluations, for builds of one site judged in turn. A client lowercases ASCII capitals before it
compares and treats text in none of these forms as no name. It ignores a `names` field that is not a list,
and skips an entry in a form it does not know. An unknown
form therefore never hides the evaluation: a form added later is skipped by an older client, which then
counts the level at the names it does know. A list that leaves it no name to count at, because it lists
more than 16 or every entry is in a form the client does not know, is still a list of names: the
evaluation counts at the content's own address and at no name, and never falls back to the manifest.

What a client does with the list is [How Orivon uses an answer](#how-orivon-uses-an-answer). When an
evaluation lists names, only the provider says where the judgement applies: the client adds no name from a
manifest or from the content.

### Scales

| Subject | Levels | `privacy: true` allowed at |
|---|---|---|
| `website` | 1 to 4 | 4 |
| `operation` | 1 to 5 | 4 and 5 |
| `connection` | 1 to 3 | 3 |
| `integration` | 1 to 4 | 4 |

The `connection` scale rates the parts of a website's `connections`. An integration is never rated on it: every integration is
rated on `integration`, 1 to 4, judged as a website is. The meaning of each level is the canonical page's. A client rejects an evaluation whose level is
off its scale, or which claims privacy where the scale does not allow it, and treats the bucket as
holding no evaluation for that identifier.

### Warnings and security

A website or integration evaluation may warn of its content, and may give it a Security level. Both are optional fields of
version 1, and a reader that does not know them ignores them.

`warnings` is a list of at most 8 entries `{ "kind", "note"? }`. `kind` is one of `phishing`, `drainer`, `malware`,
`web2` (the site presents itself as Web3 and is not) and `other`; `note` is at most 300 characters, for a person.
A client reads a `kind` it does not know as `other`, so a kind added later is still shown as a warning and
never hides one. A warning is about the content the evaluation names, whatever level the evaluation gives it.

`security` is `{ "level", "note"? }`. Its levels, 1 to 4, are *provisional*: the canonical page names a Security
score without defining its levels yet, and defining them settles the scale. A client rejects an evaluation whose
`security` is off that scale, as it rejects a `trustlessity` that is, and one whose `warnings` is not a list of at
most 8 entries of this shape. Neither field is read from a connection or an operation evaluation.

### Functions

An `operation` evaluation may explain the functions of the contract it is about, so that a confirmation can say what a call does
instead of showing the bytes of its selector. `functions` is an optional field of version 1, read from an `operation` evaluation and
ignored on any other subject.

```json
{
  "id": "caip10:eip155:1:0x27264c6ae4ec65fd14c0fb55c2dc71eaa8956cb4",
  "name": "Example registrar", "evaluated": "2026-11-10", "trustlessity": { "level": 3 }, "functions": [{
    "selector": "0x787c7cf2", "signature": "register(string,address,address,bytes32)",
    "params": ["label", "owner", "resolver", "secret"],
    "does": "Buy {label} for good for {owner}, paying its fixed price",
    "note": "Takes the price from the allowance you gave.",
    "movesValue": true, "grantsPower": false
  }]
}
```

| Key | Required | Rule |
|---|---|---|
| `selector` | yes | `0x` and 8 lowercase hex characters; equals the first 4 bytes of the keccak-256 of `signature` |
| `signature` | yes | Canonical, as hashed: a name `[A-Za-z_$][A-Za-z0-9_$]{0,63}`, then `(`, the types and `)`, with no space and no parameter names. Types: `address`, `bool`, `string`, `bytes`, `uintN` and `intN` (N from 8 to 256, in steps of 8), `bytesN` (1 to 32), `T[]`, `T[k]` (k from 1 to 64, no leading zero), and tuples `(T,...)`. Each array dimension and each tuple counts as one level of nesting, and at most 4 levels are allowed (`(uint8[2][])[]` is 4). At most 16 types at the top level and 256 characters in all. The aliases `uint`, `int` and `byte` are not canonical |
| `params` | yes | One name for each top-level type, each `[A-Za-z_][A-Za-z0-9_]{0,31}`, all distinct: the names of the verified ABI, or `arg0`, `arg1`... where it has none. A tuple is one parameter |
| `does` | yes | What the call does: 1 to 100 characters of plain text (the rules every evaluation string has, which also leave out a line break). `{name}` stands for the value of a parameter of type `address`, `bool`, `uintN`, `intN`, `bytesN` or `string`, or of a `bytes` parameter that `show` marks `dns-name`; at most 4 placeholders, and no other `{` or `}` |
| `note` | no | 1 to 300 characters of plain text: what a person may want to know before signing (conditions, limits) |
| `movesValue` | yes | The call can move the sender's coins, tokens or names, directly or through an allowance it spends |
| `grantsPower` | yes | The call gives an address power over the sender's assets or names, or changes who controls them |
| `calls` | no | The name of one parameter, of type `bytes[]`, whose items are each a call to this same contract (a `multicall`). At most one parameter, and a name from `params` |
| `show` | no | An object from parameter names to the form to show each in. The one form is `dns-name`, for a parameter of type `bytes` that holds a name in DNS wire format (the encoding ENS uses). A `does` placeholder may name such a parameter |

**Nested calls.** Each item of the `calls` parameter is explained by the functions of the same contract, one level deep: an item
whose own function holds `calls` does not fit. The sentence of the outer function comes first and each item's after it, and the
flags of the call are those of the outer function and of every item together. It is all or nothing: when the contract explains
no function for an item's selector, an item is shorter than a selector, or an item's data does not fit the function that does, the
whole call does not fit. An item's sentence is the one the provider that gives the outer function's words gives for it, because the
confirmation names that provider as the author of everything in its block; the other providers decide only whether they agree on
the item, which flags it carries, and how many of them explain it.

**Shown names.** A `dns-name` parameter holds labels of 1 to 63 bytes, at most 255 bytes in all, ending in one zero byte with
nothing after it. Anything else does not fit, and so does a label that holds a dot, which the dotted name could not tell from two
labels, or that is not UTF-8 text. A name of no label is the root. It is shown as the dotted name, as text from a site is.

```json
[
  { "selector": "0xac9650d8", "signature": "multicall(bytes[])", "params": ["data"], "does": "Run several calls in one transaction",
    "movesValue": false, "grantsPower": false, "calls": "data" },
  { "selector": "0x08e7237b", "signature": "setOwner(bytes,address)", "params": ["name", "owner"], "does": "Give {name} to {owner}",
    "movesValue": false, "grantsPower": true, "show": { "name": "dns-name" } }
]
```

**Reading rules.** A `functions` that is not a list, or that holds more than 64 entries, is ignored and the evaluation stands:
a field added later never hides a level. A function that breaks a rule above is skipped: a selector that is not its signature's
hash, a type or a placeholder form the reader does not know, a sentence of the wrong size. Two functions that list one selector
are both skipped, whichever other rule either breaks, because the selector could be either's. A skip never changes the level. A
function that holds a key the reader does not know still explains, but a confirmation never rates a call it explains below Medium
risk (Operation scores, below): a danger flag a later version adds can then never be ignored into Low. A client logs each skip
with the provider and a fixed reason, so that a report says why a call read as unexplained.

A `calls` that is not a parameter name, names no parameter, or names a parameter that is not of type `bytes[]` skips the function.
So does a `show` that is not an object, names a parameter that is not of type `bytes`, or gives a form other than `dns-name`: a
placeholder may depend on it, so a form a reader does not know cannot be passed over. A placeholder naming a `bytes` parameter that
`show` does not mark is the same fault as a placeholder naming any other parameter a sentence may not name. `show` is a key the
reader knows, and so is `calls`: neither caps the call's risk by itself.

**The ABI and its proof.** The names and types come from the source the deployed bytecode was verified against, never from a site:
a Sourcify match, or the repository at a tag with a check that its build is the deployed code. `evidence` lists them and `summary`
says which. The selector's hash check proves only that a signature is consistent with its selector, and four bytes collide
cheaply, so the trust is the provider's: a client names the provider whose words it shows.

**Size.** A function takes about 400 bytes, so ten add about 4 KB and the largest entry the rules allow is about 160 KB. The
1 MiB limit on every file ([What a client fetches](#what-a-client-fetches)) is unchanged: a bucket over it is a file the client
does not use, which reads as a provider that did not answer.

**Versioning.** A later version adds optional keys. A client that does not know `functions` shows the level alone, and a
provider that leaves it out gets the confirmation a contract with no explanation gets. A new type or placeholder form makes an
older reader skip that function; a new key caps it at Medium. No new `standard` value is needed.

`calls`, `show` and the `evmcode` identifier are optional additions of version 1, read only on `operation` evaluations. A client
that does not know them keeps a function that holds `calls` or `show` but marks it as holding a key it does not know, so it earns
Medium risk at most, and does not ask for `evmcode` identifiers: a contract filed only under one reads as not rated, as it does
without them.

### Name calls

An integration that serves names may declare the contracts that carry them and the calls to those it knows how to read (one entry of the
`contracts` list of its declaration). A client reads such an entry only once the providers the person uses confirm it, and a provider
confirms it in the `operation` evaluation of the contract: `nameCalls` is an optional field of version 1, read from an `operation`
evaluation and ignored on any other subject.

```json
{
  "id": "caip10:eip155:1:0x27264c6ae4ec65fd14c0fb55c2dc71eaa8956cb4",
  "name": "Example name registry", "evaluated": "2026-11-10", "trustlessity": { "level": 3 },
  "nameCalls": ["sha256:a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90"]
}
```

| Item | Rule |
|---|---|
| Meaning | The provider read the entry against the contract's verified source and it is true: each function it names exists with that signature and does what the shape it is mapped onto says, with each argument in the role the entry gives it. A provider that has not checked this does not list the hash |
| Form | `sha256:` and 64 lower-case hexadecimal digits. At most 16 entries |
| The hash | The SHA-256 of the canonical JSON of the one entry of the `contracts` list (keys in UTF-16 code-unit order at every level, no whitespace), the digest `declarationHashOf` takes of a whole declaration. Any change to the entry is another hash, so an entry changed by an update is not confirmed until the provider lists the new hash |

**Reading rules.** A `nameCalls` that is not a list, or holds more than 16 entries, is ignored and the evaluation stands. An entry that is
not in the form above is skipped and the others are kept, and a hash listed twice counts once. Nothing here changes the evaluation's level,
its `functions`, or the risk of a call: it adds a fact about a declaration and takes nothing away. A client logs each skip with the provider and
a fixed reason (`list-form`, `list-too-long`, `entry-form`), so that a report says why a declaration read as unconfirmed.

**Which providers must confirm.** What follows bounds this build of Orivon, not the standard. A declaration is read only when every provider
the person uses answered with an evaluation of the contract that lists its hash. A provider that is still being asked, that gave no answer,
that has no score for the contract, or that judged it without listing the hash leaves the declaration unread (`confirmedBy` in
`src/trust/operation-mix.ts`), and the sheet is the one a call to an unexplained contract gets.

**Versioning.** `nameCalls` is an optional addition of version 1. A client that does not know it ignores it and shows what it showed before;
a provider that leaves it out confirms nothing. No new `standard` value is needed.

## Compatibility

A reader ignores fields it does not know. A writer never changes the meaning of an existing
field; a change a version 1 reader would misread is a new `standard` value, and a client that
does not know that value treats the provider as not answering. `names` is such an optional field: a
reader that does not know it, an older Orivon, ignores it and keeps counting a judged level by the
manifest's `domain` (below).

## What the provider learns

A client never asks for the identifier itself. From one lookup, the provider learns the bucket:
one of 16 or 256, which every site whose identifier hashes there shares. It also sees whatever
any server sees of a request: the address it came from, and when.

A bucket hides a site only among the sites the provider can tell apart in it. The set of sites a
client asks about is small and can be listed in advance (every `.eth` name's content hash is
public), so at 4,096 buckets or more most buckets hold at most one known site and the request
names it. That is why `bucketHexChars` stops at 2. Even at 256 buckets, a provider that knows only
a few sites can guess which one a bucket means. At about 1 KB per evaluation, 256 files of 1 MiB
hold about 250,000 evaluations.

A page that holds the `trust.score` grant can have Orivon ask about other sites
([How Orivon uses an answer](#how-orivon-uses-an-answer)). From those lookups the provider learns the
same thing it learns from a person's own browsing, a bucket, but for every site the page asks about,
whether or not the person opened it. It therefore learns that this person opened a page that asks
about this set of sites: the pattern of buckets one page load produces, such as the roughly sixty a
directory of sites asks for at once. It still never sees an identifier, a name or an address, and the
grant is the person's consent to that pattern.

A page asks without calling anything when its markup names a subject: each `<orivon-mark of="...">` element it holds
is looked up as a call to `websiteScore` is, once for each distinct subject and for at most 64 of them in a document, so
the provider sees the pattern of buckets a page's markup produces as it sees one its script produces.

A client that uses a provider's block list ([Block lists](#block-lists)) also fetches `P/filters.json`, the same file for
everyone, so that request names no site: the provider learns that this address runs a client that keeps its list. A client
that draws a provider's marks fetches `P/marks.json` the same way, and the provider learns only that it draws them.

A client that asks about an integration asks for the bucket of its identifier, as for a site. The provider learns that bucket,
which every integration whose identifier hashes there shares, and, from the integrations a person has installed, the
pattern of buckets one round of lookups produces. It never sees an identifier. Asking about every installed integration
discloses more than asking about the one a person is looking at, and this build asks about every integration its Integrations
page lists, so the provider learns the pattern of what is installed whenever that page is open, at most once in ten minutes
for each integration. The built-in integrations are the same in every build, so their buckets name nothing of the person.

A client that looks a contract up by its code asks, after the bucket of the contract's address and only when this provider had no
entry there, for the bucket of the `evmcode` identifier. The provider learns that some copy of that code is in view, and the
bucket of the address it was just asked about, never the address itself. The client's own reads of the code and the
implementation slot go to the light client, which the site's own reads already told the address to.

## How Orivon uses an answer

What follows bounds this build of Orivon, not the standard.

- **Orivon's own provider until changed.** The registry of integrations lists the providers (Integrations, under Scores). A profile's first start adds Attila from the package `orivon.attila`, as any integration is added from its site, whose address is `https://attila.orivonstack.eth/score`, on; a person who turns it off asks nothing of anyone, and one who installs another provider asks that one as well, or alone once Attila is off. It is off in private windows until the person allows it there, as any added provider is (`ADR-0056`, [Several providers](#several-providers)).
- **Only over DDOC.** A site is looked up only when its observed Website level is 2, so the files
  shown are the files the identifier names: an installed app's bundle hash, or the CID a `.eth`
  name or an `ipfs://` address resolved to. On a local origin in developer mode, the bundle hash
  in the tree that origin serves stands in, and the page says it is developer mode.
- **A score is the content's, never a pointer's.** A site whose address follows content to versions of its own, as a Swarm feed does, is looked up under the hash of the content its
  reader found now (the version the reader reports), never under the address's own identity, which names a pointer that stays the same through every update: a verdict on one update
  is none on the next, and a new update reads as not judged until a provider judges its hash. The version is the reader's word, so it counts only where the reader's word does (a reader a
  provider rates Level 1 files nothing), and a version that is no content id files nothing. An installed app of such an address is filed under the hash of the bundle it kept: its pin records the version its reader named when the bundle was read, which says whether
  the feed has moved and which update is offered, but is not tied to the files the install kept, so the files themselves answer the score and level of the pinned page. An update the feed is
  offered at is asked about under the content id its reader named, and reads not judged while that reader's word does not count. A level a provider judged for content counts at the page only where the provider lists the page's name or the page is the content's own address, so a
  typed feed address, which is neither, shows the observed level and a judgement made elsewhere. A page's lookup of a typed address reads the address now, as it reads a name, and asks about
  the content it stands at.
- **A source's report is checked.** An installed source of content, and the EthFS source Orivon ships, says what it loaded (for a site loaded through
  one, `arw:`, `btmh:`, `btih:` or `ethfs:` identity, beside the CID and the bundle hash above), and the lookup is
  made for that identity only when it passes `src/standards/record-identity.ts`: it has a form the record type
  lists, and where the name's record names the content by its hash (a CID, an Arweave transaction id, an infohash) it is
  exactly that identity. Under a pointer record (an IPNS key, a DNSLink, a Swarm feed) the source
  chooses, and the identity is the source's word. A report that fails the check ends the load as a fault of the source and
  looks nothing up (`ADR-TBD-data-sources-report-what-they-loaded`).
- **No more than the source.** The level shown is the least of the site's level and the level of the source that loaded it. A
  source installed from an integration is rated on the `integration` subject by the providers the person has on, under the
  identifier [Integration identifiers](#integration-identifiers) gives it; a row Orivon
  ships (its IPFS and Swarm nodes, the gateways and web servers) is filed as the integration it is, under its registry row
  (`integration:builtin:load-<row>`), and rated by the same providers the same way. A source no provider has rated lends
  Level 2, and one rated Level 4 puts no cap on the page. The Web3 Score page says "Capped at Level N: loaded through <source>, which is rated Level N." and the shield's
  tooltip says "capped by its source". While the first provider in the order is still being asked about a shipped row, the page is held at
  Level 2 and marked pending, with Web? and "still checking" in place of any word of a cap, and the shield asks again.
  A page opened from a record is held to the name resolver that chose the record as well: its cap is the lower of the resolver's rating and the source's and names the one that holds the page lowest (both, when rated alike), a row that is
  both is asked once, and a built-in resolver (the one that answers `.eth`) is filed as `integration:builtin:<name>` and rated like an installed one. The Web3 Score page says
  which resolver the name was resolved by. A page an integration serves for a scheme it claims is capped the same way, by that integration's verdict, whether Orivon ships the integration or
  the person added it. A site that holds a broad permission is held before its page loads while that integration is not rated Level 4, and the
  question names the integration where it names a server.
- **Named, never merged into what was observed.** The shield and the Web3 Score page show a
  judged Level 3 or 4 with the provider's name; the page keeps what Orivon itself observed beside
  it. Levels 1 and 2 are observed, so a website evaluation at 1 or 2 only marks 3 and 4 as not
  met, and the shown level stays the observed one.
- **Web? until judged.** A Level 2 site no provider has judged (none chosen, not reached yet, no score for
  it) carries a gray Web? mark in place of Web2.5; the shield keeps Level 2's colour.
- **One definition of the marks.** The five marks (Web2, Web2.5, Web3, Web?, Unprotected), their labels and the rule that
  picks one from a level are `src/trust/web3-mark.ts`. How a mark and the shield look is one stylesheet,
  `src/renderer/pages/shared/web3-marks.css`, which the address bar, the Web3 Score page, the confirmation sheet, the
  question panel, the site info and the shell's own pages all import, so a change to either reaches every place a mark is
  drawn.
- **A score stays while the provider cannot be asked.** The last score a provider gave for a site is shown
  while a later ask is under way or fails, and is replaced by the next answer, lower, higher or "no score".
- **Only at the names the evaluation lists.** A judgement is of the content, and a name is not
  part of the content: a name's owner chooses what it points at. So an evaluation that lists
  `names` counts only where the page is shown at one of them, or at the content's own address,
  such as `ipfs://<cid>` or `bzz://<reference>`. Wherever else the same files are served, the level shown is
  the one this browser observed, and the Web3 Score page says which names the provider judged them for
  and shows nothing else of the evaluation: not its summary, its operations or its connections, at any
  level (`ADR-TBD-a-web3-score-counts-only-at-the-names-its-evaluation-lists`). The same holds for `orivon.trust.websiteScore`. A name that points at the
  judged files without being listed, and a name the content is moved to later, count nothing. **A local
  origin in developer mode** is exempt, so a person building a site sees its judged level before any name
  lists it; the page says it is developer mode.
- **An evaluation that lists no names keeps the manifest's domain.** For an evaluation that
  lists no names (an absent field, a field that is not a list, or an empty list),
  the judgement of the content covers the
  `domain` its manifest names (`capability-api.md`, `domain`) and counts only at that host. The same
  files under another name, or a manifest with no `domain` or one that could not be read, show the observed
  level and the Web3 Score page says why. Content with no manifest, a website, is judged wherever it is
  shown. A judgement filed under a bundle hash is of a hash tree whose files a name's record had a web
  server send, and that content has no manifest at a root to read, so with no names listed it counts at no
  name. Nothing in the file format changes. A local origin in developer mode is exempt under either rule. *Provisional*: this fallback goes once every
  evaluation of the provider Orivon uses by default lists its names.
- **Other names of the same content.** A manifest may list `otherDomains`, the other names that serve
  the same content (`capability-api.md`, `otherDomains`). A provider may read them from the manifest of
  content it judges, check that each name serves that content, and record it. The list is the app's own
  claim and Orivon never counts a judged level at a listed name because of it: a name counts only where
  the evaluation lists it (the bullets above), and for an evaluation that lists none, at `domain`
  (`ADR-0118`).
- **An update at a name is verified by an evaluation.** For an installed app whose name moved, the
  provider is asked for the new CID without waiting: an evaluation at any level, no lower than the
  pinned CID's, with a newer version, the name bound (listed by the evaluation, or the manifest's
  `domain` when the evaluation lists no names), the pointers verified and no warning from any
  provider, turns the notice
  into the question "switch to the new version?". No evaluation, no provider or an unreachable one
  leaves the notice and the key icon's Trust & Force update (`ADR-0056`).
- **Softens a high-risk colour, never what a site may do.** When the judged Level 4 the shield shows is the first
  provider's in the person's order, no provider warns and `consent.softenForLevel4` is on (the default), a site's high-risk requests
  show in amber instead of red and without the double press. Severe requests never change, a lookup that is pending
  or unreachable never softens, and the broker grants the same either way
  (`ADR-TBD-four-risk-levels-and-softening-by-web3-score`).
- **Fetched with no credentials**, a 10 second limit per file, answers kept for 10 minutes, and
  "did not answer" kept for 1 minute. While a slow provider (a cold IPFS fetch) is still loading,
  the shield and the page show the lookup as under way and ask again every 2 seconds until it
  answers.
- **A page can place a mark, with a grant.** An `<orivon-mark of="...">` element in a page that holds `trust.score` is
  drawn by Orivon from the verdict the lead provider (the first in the person's order that judged the subject) gives
  for `of`, an address as `websiteScore` reads it or an identifier of a type [Identifiers](#identifiers) lists for a `website`: the
  graded mark the level gives, in the provider's own look of it once the client reads its `marks.json`, and the mark the
  evaluation names beside it. Web? is drawn when no provider judged the subject, and for a page without the grant, which
  asks nobody. The page can read what was drawn in one shape, `graded`, `level`, `provider`, `providerMarks`, and
  `warned` on a graded verdict whose element draws the red "!" for a warning any provider gave, never on Web? (`capability-api.md`),
  whatever the provider's marks look like. Nothing in a provider's files changes for this.
- **Each integration is asked about by itself.** The providers that are on are asked for the `integration` bucket of every
  integration the browser lists, built-in or installed, under the identifier [Integration identifiers](#integration-identifiers)
  gives it. The verdict shown is the first provider's in the person's order that judged it, named, with that provider's mark
  when the evaluation names one; the warnings of every provider are kept, each named, and the lowest Security level, as for a
  site; with `web3.scoreMix` off only the first provider is asked. A built-in is judged like any other integration and is not
  rated by Orivon for its mark: with no provider's verdict it has none. The level the code-grant prompt shows for an installed
  integration ([Integration levels](#integration-levels)) and the cap it puts on a page a source loaded read this same verdict.
- **Rows and pages wear the verdict.** Every row of Integrations in Settings, built-in or installed, and the page of one
  integration, wears the graded mark of the level the first provider that judged it gave (Web3, Web2.5 or Web2), in that
  provider's own look of it once its `marks.json` is read, with the chip of the mark the evaluation names beside it and the red
  "!" when a provider warns. Web? is drawn while the providers are still being asked and when none judged the integration, and
  its tooltip says which. The tooltip and the accessible name of every mark name the level and the provider that gave it. The
  installed integration's site may have a score of its own; the page words it as the site's, in a chip apart from the mark, and
  never as the integration's. The rows of the Loading table and the cards of the Extensions type and of the Health view count as rows; the shared
  copies under Libraries are files kept by their hash, not rows of the registry, and wear none. A question whose asker is an integration would draw the same mark the same way; no question in this build has one.
- **Never waited for.** A list of integrations is drawn at once from what the providers last settled; a row with no settled
  verdict reads as still being asked, and the list is drawn again when an answer changes what it shows, so opening it never waits
  on a provider. At most four rows are asked at a time. Answers are kept for 10 minutes and a failure for 1, as for a site, and
  the last verdict a provider settled for an integration stays (the most recent 2048, more than a profile can hold rows) while it
  cannot be asked, until its next answer replaces it. While the first provider in the person's order has yet to answer for a row,
  the row reads as still being asked, with no level, even if a later provider has answered, since the first may yet judge it otherwise;
  a warning a later provider gave stays on it as the red "!", since the first can only add to the warnings, as for a page.
  Once the first has answered, with a verdict, with no score or with no answer, a later provider's verdict is shown, named. An integration none of whose identifiers is well formed, a placeholder row and a widget are not asked about.
- **A report says why a row has no verdict.** For each integration the bug report's technical details state whether a provider
  judged it, the level, which provider in the person's order gave the verdict shown (a place in the order, never a name), what the
  integration is filed under, when the answer came, and otherwise the reason: not answered yet, no score, no provider reached, no
  provider on, or nothing to file it under. A built-in is named by its row; an installed integration, its site and its provider
  are not named.
- **A page can ask, with a grant.** `orivon.trust.websiteScore(address)` answers the provider's name and
  the level it judged for the content an address of a scheme an installed protocol integration serves names outright (`ipfs://` or `bzz://`, for instance) or a name a name resolver the person has on serves (`.eth` is one; bare or over `https`) names,
  for a page that declared and was granted `trust.score` (`ADR-0058`). Without the grant it rejects
  `denied`. The level is the provider's raw judgement for that content, 1 to 4, with none of the shield's
  display rules applied: the page applies those itself, except the one that decides whether a judged
  level belongs to the address at all. A Level 3 or 4 is answered only where the shield would count it
  (`ADR-TBD-a-web3-score-counts-only-at-the-names-its-evaluation-lists`): the evaluation lists the name asked about, or the address is the content's own
  (`ipfs://` or `bzz://`, for instance); for an evaluation that lists no names, the content's manifest names the host
  asked about, or the content has no manifest (a website). A name that points at judged content without
  being listed, and, for an evaluation that lists no names, a manifest that names no home or cannot be
  read, answer `level: null`. Any address that names no content (a web address or a name no
  resolver the person has on serves, a name that does not resolve, content the provider has not evaluated), a provider that does not answer,
  and a provider description that cannot be read all answer `level: null`, naming the provider by its
  address in the last case; with no provider chosen it answers `provider: null` and asks nothing.
- **A page's lookups are its own.** Each calling origin has its own answers kept, and a name is
  resolved through the person's name resolvers, as a tab's load resolves a name, in a verifier partition of that origin's own, so one page cannot learn from timing a lookup
  which sites the person opened or which another page asked about. The record an installed site pinned does not steer that read,
  so for a site installed from a text record the level can be for the content another record names. Lookups are limited per origin to a
  burst of 128 refilling at 2 a second; past that the call rejects `limit`. The browser's own catalogue rates the entries it lists by
  the same lookup, as the site an entry names, so those lookups draw on that site's allowance and share its answers.

## Several providers

What follows bounds this build of Orivon, not the standard: a provider cannot tell how many others the person has on.

The providers that are on are asked about every page, in the person's order, each with a cache of its own, and what they
say is mixed (`src/trust/score-mix.ts`).

- **Showing takes one voice.** The level shown is the first provider in the order that judged the page, named. A provider
  that is unreachable, has no score for the page, or has not answered yet is passed over; while the first is still being
  asked, the shield asks again soon. The Web3 Score page and the site's mark name the provider whose level they show.
- **Disagreement is shown, never settled.** The shield stays the colour of the level shown. The site info header says how the
  providers that judged stand: "Attila (+1 agrees)" when they agree, "1 of 3 says L2" in amber when one judged another level
  (counting only providers that judged the page; the agreeing words need the level shown to be a provider's claim, Level 3 or 4, and the amber count also shows beside a level this browser
  observes that the first provider shares). The shield's tooltip adds each provider that judged another level ("judged by
  Attila; Kann says L2", or "Kann says L4" when no provider's claim is shown), and the Web3 Score page lists every provider asked, the first marked, with its level, or "not judged"
  or "did not answer".
- **Unlocking takes agreement.** What a mix may loosen (a high-risk colour shown softer) needs the first provider in the order to
  have judged Level 4, no provider to warn, and none to be still asking, since it may yet warn. A Level 4 from a later provider,
  shown because the first did not answer, loosens nothing. An update at a name is verified by the first provider alone.
- **A warning from any provider shows, named.** Warnings are the union of every provider's, in the order of the providers, each
  named by the provider that gave it, and none is folded into a level or hidden by one: a page that every provider rates Level 4
  still shows a warning one of them gives, and a developer override changes the level and not the warnings. The site info header
  has a red line under the glance, "Warning from Attila: phishing", with "(+1 more)" when others follow; the Web3 Score page lists
  every warning with its note; the shield's tooltip ends with "Warning: phishing (Attila)"; the Web3 mark carries a red "!"; and
  the code-grant and install questions lead their facts with the same red line, and show no row softened. A warning is shown
  wherever the page is shown, including at an address the evaluation's names do not list: a judgement that does not count there
  is still a provider's word that the files are bad. With `web3.scoreMix` off only the first provider's warnings show.
- **Security is the lowest.** The Web3 Score page names the lowest Security level any provider gave and whose it is ("Security:
  Level 2 (lowest, from Kann)", without "lowest" when one provider gave one), the first provider in the order when two tie. It
  changes no colour and unlocks nothing.
- **Block lists join.** The block lists of the providers that are on are one list, each provider's with a switch of its own ([Block lists](#block-lists)).
- **Mixing can be turned off.** With `web3.scoreMix` off only the first provider is asked, so a second one learns nothing, and
  the level shown is the first's or none. The switch "Mix several providers" is at the top of Scores in Integrations.
- **What each provider learns.** Each provider that is asked learns what the one provider did: a bucket, and the address the
  request came from, for every page looked up ([What the provider learns](#what-the-provider-learns)). A page that holds
  `trust.score` makes every provider on learn the pattern of buckets one page load produces.
- **A settings file that holds the retired key.** The address under `web3.scoreProvider` is read into the registry at each start while
  the file holds it: it becomes the installed provider "Your provider", the only one on, with Attila installed and off.
  A provider on this computer lives until the browser quits, so its address stays in the file and the row is rebuilt at the next
  start.

## Block lists

What follows bounds this build of Orivon, not the standard.

- **A provider's list is matched here, never asked about a page.** Orivon fetches `P/filters.json` whole once a day (and when the browser starts, and when a provider is
  turned on or its list switched on), keeps it in memory and matches every request on this computer. The provider learns that
  this browser keeps its list, and the address the request came from; it never learns which page is open or what the page asked for.
- **The lists of every provider that is on are joined.** A resource any list names is blocked; no provider's list lifts
  another's. Each provider's row under Scores in Integrations has a switch, "Use its block list", on by default: switched off, that
  provider's list is not fetched and not matched, and the others still are. A provider that is turned off is not asked at
  all, so its list is not used either. The switch is `web3.scoreFilterOff`, which holds the ids of the rows whose list is off.
- **Subresources only.** A request is cancelled when a page of a tab, or a website's service worker, made it and it is not the page itself: scripts, images,
  frames, `fetch` and `XMLHttpRequest`, WebSockets. The address a person opens is never cancelled, so a site a list names still opens,
  with its blocked parts missing. A request the browser makes for itself and one an extension makes are not cancelled, and one with no tab
  behind it is not counted.
- **In every session a website runs in:** the shared session and the tunnel and direct profiles. The handler runs after the
  extensions' own: uBlock Origin and any other blocker keep blocking their own lists, the block lists cancel what is left, and only that is counted.
- **The site info says how many.** For the tab it is about, "Blocked 3 requests (Web3 Score block lists)" counts what the lists cancelled
  in the document the tab shows now, and starts again with the next one.
- **Nothing is registered while no list is in use.** A browser whose providers publish no list adds no handler to any session.
- *Provisional*: the lists are kept in memory only, so each start asks again, 20 seconds after the browser began.

## Operation scores

What follows bounds this build of Orivon, not the standard. A confirmation of a signature or a payment leg shows "Operation L3 · Attila"
or "Operation not rated", the Web3 Score of the contract the operation calls.

- **Asked of every provider that is on**, in the person's order, each through its own client and cache, for the `operation` bucket of
  the `caip10:` identifier of the contract ([Identifiers](#identifiers)); with `web3.scoreMix` off only the first is asked. An operation
  whose chain is not an EVM chain, or whose address is not a `0x` address, has no subject in this build and reads "not rated".
- **By address, then by code.** For each provider, an entry under the contract's `caip10:` identifier wins. Only a provider with no entry
  for the address is asked for the `evmcode:` identifier ([Code identifiers](#code-identifiers)) of the contract's code, and an entry
  found there counts as any judged entry does: in the mix, in the words and in the risk label. The identifier is read once for a
  confirmation and only from proven answers: the Ethereum light client (the Helios package) checks the contract's code, then the implementation and beacon
  in its ERC-1967 slots at the block the code was read at, and an answer from any other node, an unproven one, an account without code, a slot
  that does not hold an address, a beacon slot that is not zero, or a read that has not finished after 1.2 seconds, gives no identifier and no lookup. That is never an
  error the person sees: the contract reads as it did without the code. The read starts with the lookups by address, and the whole
  confirmation still waits 1.5 seconds at most; a provider whose second lookup has not answered by then is passed over like any other.
  The main log says `by code` when a level or the words came from an `evmcode` entry, and, when a provider had no entry for the address
  and no identifier was read, which of `not-proven`, `no-code`, `slot-not-address` or `timeout` is why.
- **Weakest voice.** Unlike a page, where one voice shows, the level shown is the lowest any provider that answered gave, the first in the
  order when two tie, named, and every provider's answer is listed with it (`src/trust/operation-mix.ts`). A confirmation that read
  better than one provider's word would let a signature through on a level that provider disputes. `privacy` is claimed only when every
  provider at the shown level claims it. No provider answered reads "not rated".
- **Never blocks.** A provider that has not answered after 1.5 seconds is passed over: the confirmation shows what the others said, or
  "not rated", and the lookup carries on to answer the next ask. No verdict is kept for an operation; the files fetched are kept
  10 minutes like any provider file, so inside that window a repeat ask reads the same answer, and after it a provider that cannot be
  asked leaves "not rated", never the level it gave earlier.
- **The payment sheet's legs read the level alone.** Each leg of a composed route is rated for the contract its quote names, before the sheet is drawn and
  whichever route is picked, with the same wait and the same lowest-level rule; a leg that changes assets is never rated by the token it spends.
- **Words, for a contract call that none of Orivon's own readers claims** (tokens, routers and file stores have readers of their own, and
  a provider's words never reach a kind Orivon reads itself). The first provider in the person's order that explains the selector gives
  the words, and is named as the operation line names a provider. Orivon checks that the `signature` hashes to the selector and that the
  call's data starts with it, then decodes the data itself with that signature, as Solidity's decoder does: offsets followed and
  bounded, a dirty address, boolean or short number refused, at most 16 KiB of data and 64 items an array. It is all or nothing: data
  that does not fit shows no words and the caution "The data does not fit the function <provider> names". Providers that name
  different signatures for one selector show no words and the caution "Your Web3 Score providers disagree on what this function is";
  different wording is not disagreement. With no words the confirmation is the one a call nobody explains gets, with the caution
  beside the request's own.
- **What the confirmation shows of words.** The title is Orivon's, "Contract call to <short address>", in place of "unknown function
  <selector>", and the row that counted the data's bytes goes, because the values state what the data holds. The risk label is Orivon's
  too. Everything a provider supplied sits in one framed block headed "<provider> explains": the function with the provider's parameter
  names, the sentence with each `{name}` replaced by the value Orivon decoded, and the tags "Moves value" and "Grants power" when any
  provider that explains the function sets the flag. The values are Orivon's decoding of the data, never the provider's, in the face the
  request's own rows use: an address short in the sentence and whole beside its parameter, with "(you)" when it is the account that signs; a number in decimal; a `string` as site
  text (hidden characters spelled out), clipped at 40 characters; `bytesN` short in the sentence and whole beside its parameter; `bytes` of
  at most 32 whole beside its parameter and otherwise "N bytes", except one `show` marks `dns-name`, which is the name as site text clipped
  at 60 characters from the front, so its last labels stay; a list or tuple of at most 12 plain values as one parameter for each, and any
  other as "N items" or "N fields". The block
  lists at most 12 parameters and counts the rest. For a function that holds `calls` the block adds, under the sentence, one sentence for each
  call it makes, three at most and then "and <n> more", with the values drawn whole, since the sentence is all that is drawn of such a call.
  A call it makes that is one of the functions Orivon reads or keeps for itself (a token approval, a transfer of ownership) is never
  put in a provider's words: the sheet says it in Orivon's own, as a caution, and the risk is High, or Severe where Orivon's reading says so. The `note` shows under Details as "What <provider> says". In a window with too
  little room (`TIGHT_ROOM_PX`) the block keeps the sentence and the parameters move into the box "From the request".
- **The spender of an approval.** An approval whose spender a provider judged says so in its Spender row, "<address>, <name> per
  <provider>", where the name is the `name` of that provider's evaluation, read from the answer the operation score already fetched: no
  further request. A spender nobody judged reads as the address alone.
- **What a report says.** Each confirmation of a contract call leaves one line in the main log, which a report carries: which provider
  explained, and for a function that holds `calls` how many calls it makes ("3 items"), or why none did (none, disagree, no fit with the
  reason: the data, a name, or a call that is short, unexplained or makes calls itself), and which row of the risk rule below set the label (`agreed`, `flag`, `level-2`,
  `unknown-key`, or for High `own-call`, `not-shown`, `no-provider`, `pending`, `unreachable`, `not-judged`, `some-silent`, `disagree`, `no-fit`,
  `nobody-explains`, `level-low`), in fixed words with no address, selector or value.
- **The risk label of an explained contract call** is Orivon's, derived from facts by one rule, and the provider's level shows
  beside it. The providers agree when every one the person uses (all that are on; with `web3.scoreMix` off the first alone) answered
  within the wait, judged the contract and explains the selector with the same signature, and the data decoded. A provider that judged
  the contract but lists no entry for the selector does not agree. **Low** when they agree, no provider flags the call (`movesValue` or
  `grantsPower`) and the transaction sends no coin (a transaction that sends coin counts as `movesValue`), the shown level is 3 or more,
  and no function entry holds a key the reader does not know. It is never lowered when the sheet leaves part of the request out: an argument
  drawn as a count or clipped, a parameter past the twelfth, a call past the third, or an argument of a call it makes that the call's
  sentence does not name. For a function that holds `calls` the same holds of every call it makes:
  each is explained by the providers the person uses (the number that explain the call is the least of them), the flags are those of the
  outer function and of every call together, and a key the reader does not know in any of them counts. **Medium** when they agree but a
  flag is set, the level is 2, or a key is unknown. **High** in every other case: a provider pending, unreachable or without a score for the contract, a disagreement, data
  that does not decode (in a call a call makes too, and a call that is too short, that no provider explains or that makes calls itself),
  level 1 or not rated, nobody explains, no provider on. The rule only lowers a High call: a kind Orivon reads
  itself keeps the risk its own decoder sets (an approval High, an unlimited one Severe, and so on), and provider words never reach
  those kinds. There is no risk field per function: any one provider's flag wins, and the cap at Medium keeps a flag a later version
  adds from being ignored. Low and Medium take one press, High and Severe two.
- **Per app.** A lookup made for an app that is routed leaves through that app's route, and its answers are kept apart from every other app's.
- **A provider that publishes no operation bucket** answers 404, which is "no rating": every confirmation then reads "Operation not rated".
- **What a provider learns**: a bucket of the SHA-256 of the contract's CAIP-10 account, and the address the request came from, when a
  confirmation is shown. Never the account, and not what the operation does: the explanation of a function rides in the file of the contract's bucket, so the function is picked in the browser and no provider learns which one is called. A bucket names which contracts may be in view, and a provider
  that knows few contracts can guess which one it means.

## Integration levels

What follows bounds this build of Orivon, not the standard. An integration level says how an integration is rated, 1 to 4: the
code-grant prompt shows it as "Integration L1 · Attila", or as "Integration not rated", and so do the first visit's rows for the codes a
site declares and the question that gives back an archive's code grants. The first visit's rows and the archive question ask the
providers first, so the line they draw is a settled level; the question a running page raises with `orivon.use` starts the ask and
never waits for it, because the time that question takes to open would tell the page whether a third-party integration provides its
code, so it draws the level as it stands and the next question draws one that settled meanwhile. A network node's install prompt shows it as "Integration: L1 by Attila" or "Integration: Not rated", and the page of an
integration that provides codes as "Integration L1 · Attila" or "Integration not rated".

- **What Orivon ships keeps Orivon's own level**, named "Orivon": the Ethereum light client, the IPFS node and the Swarm node, set
  after reading what each connects to. A provider is asked whether it judged them as integrations, which is the mark and the
  cap on a page that rests on them, and not this level ([How Orivon uses an answer](#how-orivon-uses-an-answer)).
- **An installed integration is rated by a Web3 Score provider, or not at all.** The browser asks the providers that are on for the
  `integration` bucket of the identifier [Integration identifiers](#integration-identifiers) gives the integration, the one the
  Integrations page and the cap on a page ask under: a provider of a standard is judged as a source or a name resolver is, and no
  integration is asked for under another subject. The level shown is the first provider in the person's order that rated it,
  named; with `web3.scoreMix` off only the first provider is asked. No rating, no provider on, an integration that has no
  identifier, and a provider that has not been reached yet all read "Integration not rated". A provider that rated it and then
  cannot be asked keeps its rating for as long as the client keeps its last answers (the most recent 2048 integrations).
- **Never the integration's word.** The level comes from the provider's file and the person's install record. The integration's
  declaration, manifest and answers are not read for it, so an integration cannot rate its own level.
- **On the integration scale**: 1 to 4, as [Scales](#scales) gives it, judged as a website is: the same maximum for every
  integration, so a page that rests on an installed integration shows Level 4 when a provider judged it Level 4. A provider that
  publishes no `integration` subject leaves every third-party integration "not rated", and a page that rests on one is held at Level 2.
- **What a provider learns**: a bucket of the SHA-256 of the integration's identifier, and the address the request came from,
  when the code-grant prompt that shows the level is opened. Never the identifier, and no site the person visited.
