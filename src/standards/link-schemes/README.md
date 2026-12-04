# `src/standards/link-schemes/`: the link-scheme files

**What lives here.** One JSON file per URL scheme whose links a page may hand to a program or an app on this computer
(`magnet.json`, `bitcoin.json`, `nostr.json`, `mailto.json`), in the format `orivon-link-scheme/1`
([`link-scheme.ts`](link-scheme.ts), with the value kinds and their checks in [`link-values.ts`](link-values.ts)): what a link of
that scheme must look like before the browser offers it, and the links that show it. [`index.ts`](index.ts) validates each file when
it loads and lists them in the order the Link schemes page shows them. The reader is
[`../../protocols/links/grammar.ts`](../../protocols/links/grammar.ts); this folder only refuses a file that breaks a rule of the
format, and says which.

A file names a scheme, `about` (what its links open, in a person's words, at most 80 characters) and `vectors`, and may add:

| Member | Meaning |
|---|---|
| `maxLength` | The longest link read, in characters |
| `ascii` | `true`: the whole link is printable ASCII and is read as written. Absent: it is read as the URL parser reads it |
| `fragment` | `"refuse"`: a link with a fragment is refused |
| `path` | `"none"`, or `{ optional?, values }`: the path is one of the value kinds listed (empty only when `optional`) |
| `query` | `"none"`, or `{ decode, names, name?, params, other, refuse? }`: below |
| `needs` | Names of which at least one must be present; `""` is the path |
| `agree` | `true`: every tag the matched values carry is the same |
| `ask` | Fields that keep the question for the system's app, in any case once decoded; a link that cannot be decoded asks |

A `query` decodes `form` (as a browser reads a form: `+` is a space, a bad escape stays as written) or `strict` (a name and `=` in every
pair, `+` stays, a bad escape or malformed UTF-8 refuses the link). `names` is `exact` or `any-case` (lower-cased after decoding), `name`
a pattern every name matches and `refuse` the prefixes that refuse a link. `params` lists each parameter's `min`, `max` (one when absent,
`null` for any number), `values` (kinds; each value is one of them, `max` on a kind counts the values that match it first) and `text`:
`plain` (no control or bidirectional mark, and when the link is handed on nothing that draws as blank) or `spelled` (any character
while the link is kept, as `plain` when handed on). `other` is `refuse` or `plain`: what a parameter that is not listed does.

A value kind is one of `pattern` (anchored by the reader, at most 256 characters, ASCII case rules, no repeated group that holds a
quantifier, no look-around), `decimal` (`places` and `max`, in whole units), `bech32` (`max` length, `variant`, `hrp` to tag, `version`,
`words`, `bytes`, `entries` of type-length-value), `base58check` (`versions` to tag, `bytes`, `length`) or `url` (`schemes`, for an entry
that is a URL with no credentials or fragment). Every kind is an encoding with bounds; a tag is a word the file chooses and the reader
only compares. `vectors` is `{ handed, kept, refused, asks }`: links read when handed on (and kept), read only when kept, refused, and
read with the question kept; at least one handed and one refused or asked.

**What it depends on.** [`../validate-support.ts`](../validate-support.ts). Nothing else.

**What it must never import.** `electron`, `node:*`, `src/main/`, or anything that performs I/O.

**Tied to Electron?** No: pure data and decisions.

**Owner stream.** `broker`.

**Official only.** Only Orivon defines a link-scheme file; an integration that declares a link scheme neither adds nor loosens one.

**Read by.** The gate (`askableScheme`, `readableScheme` and `attachesAFile` in `src/main/sessions/external-links.ts`), which applies a scheme's file
through `readLink` and gives a scheme with no file only the generic checks, and `OWN_GRAMMAR_SCHEMES` in `src/protocols/reserved-names.ts`, the
schemes whose file has a path or query rule.

## Design notes

**The files are data, not code.** What a link of a scheme may look like is a standard that every taker of the link (the system's app, an
installed app, a built-in) is held to, so it lives where a person can read it and no taker can change it. The code that applies it knows
encodings (percent-decoding, bech32, base58check, type-length-value) and never a scheme, a chain or a network.

**A file that is stricter than a link needs is the safe error.** Each rule is stated to refuse, and `vectors` shows the links that
decide it: a change to a file is a change to which links reach a program, and `src/protocols/links/tests/grammar-parity.test.ts` runs
the vectors and the corpus of links through the files, against the `bitcoin:` reader that lives with the integration reading that scheme's links as payments, and the answers recorded for the other schemes.
