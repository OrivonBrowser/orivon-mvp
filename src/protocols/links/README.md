# `src/protocols/links/`: what a link may be before a program or an app is handed it

**What lives here.** The readers of the links a web page may hand to another app on this computer, and the one link it may give into
the browser's own pages. Each reader answers a value or a reason for refusing, and nothing in between: a link that is not exactly the
grammar is refused whole, never repaired.

| File | Holds |
|---|---|
| [`grammar.ts`](grammar.ts), [`grammar-values.ts`](grammar-values.ts) | `readLink(url, file, "handed" \| "kept")`: the one matcher. It reads a link against a link-scheme file of [`src/standards/link-schemes/`](../../standards/link-schemes/) and answers `{ asks }` or a reason. It applies the members of the file (path, query, text, needs, agree, ask) with percent-decoding, bech32 and base58check (`@scure/base`, SHA-256 from `node:crypto`) and type-length-value entries, and names no scheme, no chain and no network. `handed` is the strict form (a program or an app is handed the link: every character that draws as nothing or as a blank is refused); `kept` is the lenient one (the browser reads the link itself and may spell such characters out) |
| [`orvint.ts`](orvint.ts) | `parseOrvintLink`, `isOrvintLink`: the one link a web page may give into the browser's own pages, `orvint://GUI/<package.name>`. The scheme and `GUI` are read in any case; the name must be exactly a package name (`isPackageName`), with at most one trailing slash. A query, a fragment, an escape, a second segment, a credential, a port and every other place under `orvint` are refused whole, never decoded |
| [`result.ts`](result.ts) | The `ParseResult` shape every reader answers with, `accept` and `refuse`, and the longest link read (`MAX_LINK_LENGTH`) |
| [`bip321.ts`](bip321.ts), [`nip21.ts`](nip21.ts), [`bech32.ts`](bech32.ts) | The strict parsers `src/main/sessions/external-links.ts` calls today for `bitcoin:` and `nostr:` links, and their bech32 decoder. `isPlainBitcoinUri` is the handed form and `isWellFormedBitcoinUri` the kept one (the payment sheet spells a label and a message character by character); `parseNostrUri` reads one NIP-19 identifier and refuses `nsec` |

The files and the parsers are held to one verdict on every link, in both forms, by
[`tests/grammar-parity.test.ts`](tests/grammar-parity.test.ts): the links of the parsers' own tests, every file's vectors, links the URL
parser changes before it reads them, links made by changing characters of valid ones, a sweep of every code point in a label, and every
combination of the parts that name a network. One link is read differently: an upper-case `lno` offer written with the Kelvin sign
(U+212A, which lower-cases to `k`) passes `bip321.ts` and is refused by the file, which reads the letters as written.

`src/main/sessions/external-links.ts` offers a link to a program or an app only when its scheme's grammar accepts it (T23 in
[`security-model.md`](../../../docs/architecture/security-model.md)). [`gui-links.ts`](../../main/sessions/gui-links.ts) is the one reader
of `parseOrvintLink` for a page's link (T-TBD in the same file); the address bar reads it through
[`internal-aliases.ts`](../../main/pages/internal-aliases.ts).

**Durable.** Plain functions of a string; nothing here reads a window, a session or the network.

**What it depends on.** [`src/integrations/package-name.ts`](../../integrations/package-name.ts) (what a package name is),
[`src/standards/link-schemes/`](../../standards/link-schemes/) (the files and the value kinds the matcher reads),
[`src/standards/decoders/hidden-characters.ts`](../../standards/decoders/hidden-characters.ts) (the characters a hand-off refuses in a
value), `node:crypto` (SHA-256 of a base58check address), `multiformats` (base58, in `bip321.ts`) and `@scure/base`.

**What it must never import.** `electron`, and [`src/main/`](../../main/). The readers are the grammar; what a link may do is decided
where it is received.
