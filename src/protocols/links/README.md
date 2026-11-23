# `src/protocols/links/`: strict parsers for the link schemes a page may hand to another app

**What lives here.** One parser per payment or social link scheme, each answering a value or a reason for refusing,
and nothing in between: a link that is not exactly the grammar is refused whole, never repaired.

| File | Holds |
|---|---|
| [`bip321.ts`](bip321.ts) | `parseBitcoinUri`: BIP-321 `bitcoin:` links. Case-insensitive scheme and parameter names; an address that is a base58check P2PKH/P2SH or a segwit address with its bech32 or bech32m checksum; `amount` as a decimal of at most eight places up to the supply; `lightning` (BOLT 11 checksum), `lno`, `sp`, `pay` and `bc`/`tb` parameters, where `bc`/`tb` and unknown keys may repeat and the first `lightning`, `lno`, `sp` or `pay` is the one read; every `req-` parameter refused; a repeated `amount`, `label` or `message`, a fragment, a control or bidi character in any value but a `label` or `message` (those two carry the page's words as sent, which the payment sheet spells), and parts that disagree on the network refused; at least one payment instruction |
| [`nip21.ts`](nip21.ts) | `parseNostrUri`: NIP-21 `nostr:` links carrying one NIP-19 `npub`, `note`, `nprofile`, `nevent` or `naddr`, decoded with its TLV entries. `nsec` and `nrelay` are refused, as is anything after the identifier |
| [`orvint.ts`](orvint.ts) | `parseOrvintLink`, `isOrvintLink`: the one link a web page may give into the browser's own pages, `orvint://GUI/<package.name>`. The scheme and `GUI` are read in any case; the name must be exactly a package name (`isPackageName`), with at most one trailing slash. A query, a fragment, an escape, a second segment, a credential, a port and every other place under `orvint` are refused whole, never decoded |
| [`bech32.ts`](bech32.ts) | bech32 and bech32m decoding with the mixed-case, charset, length and checksum checks both parsers rely on |
| [`result.ts`](result.ts) | The `ParseResult` shape and the longest link read |

[`src/main/sessions/external-links.ts`](../../main/sessions/external-links.ts) offers a link to a program or an app only when
`isPlainBitcoinUri` (through `askableScheme`) or `isWellFormedNostrUri` accepts it, next to its `magnet:` grammar (T23 in
[`security-model.md`](../../../docs/architecture/security-model.md)). `isPlainBitcoinUri` is the strict form: the link parses, and
no parameter's value (the label, the message, `pop` or any other) holds a control, a bidirectional mark or another character that draws as
nothing or as a blank. The two joiners and the variation selectors stay, since a joined emoji and a Persian word are written with them, but not
first in a value and not three in a row. `isWellFormedBitcoinUri` is the lenient check,
and it gates only the built-in wallet's own sheet (through `readableScheme`), which spells the label and the message character by
character. A later consumer, such as a payment sheet, reads the same parsers rather than a second one.

**Durable.** Plain functions of a string; nothing here reads a window, a session or the network.

[`src/main/sessions/gui-links.ts`](../../main/sessions/gui-links.ts) is the one reader of `parseOrvintLink` for a page's link (T-TBD in
[`security-model.md`](../../../docs/architecture/security-model.md)); the address bar reads it through [`internal-aliases.ts`](../../main/pages/internal-aliases.ts).

**What it depends on.** [`src/integrations/package-name.ts`](../../integrations/package-name.ts) (what a package name is), `node:crypto` (the double SHA-256 of a base58check address), `multiformats` (base58) and, for the characters a hand-off refuses in a label or a message, [`src/standards/decoders/hidden-characters.ts`](../../standards/decoders/hidden-characters.ts).

**What it must never import.** `electron`, and [`src/main/`](../../main/). The parsers are the grammar; what a link
may do is decided where it is received.
