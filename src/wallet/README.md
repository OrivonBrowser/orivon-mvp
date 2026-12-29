# `src/wallet/`: the three layers over the integration registry, and the triage

**What lives here.** The interfaces of the three wallet layers and the view that joins them to the registry. The
**Account** holds keys and signs (`account.ts`: `AccountProvider`, `AccountSummary`, `SignRequest`, `CipherRequest`).
A **Crypto** implements one crypto code and holds no key (`crypto.ts`: `CoreCrypto`, `CryptoRequires`). An
**Address list** turns an Account and a Crypto into addresses by index and holds no key (`address-list.ts`). What an
Account can do is the contract's `AccountDescriptor` (`descriptor.ts` adds the checks its shape does not carry),
written in the one path grammar of `key-list.ts`, which every reader of a derivation path uses. `compatibility.ts`
says whether a descriptor can serve a Crypto and a list may be used with them. `address-groups.ts` holds the
derivation state and its edits (among them `takeUnusedIndex`, which gives an address no group holds and keeps its index in the
state's `ownIndexes`), `triage-state.ts` reads the file that state is kept in, and `triage.ts` is the view:
`compatibleAccounts`, `listsFor` and `siteAddressFor`. `signing-log-entry.ts` is the line the signing log keeps. `digest-check.ts` checks an Account's signature of a bare digest, the one answer the wallet judges itself. `answer-verdict.ts` is what the Bitcoin checks of an answer give back: the answer to hand on, or a refusal that says whose it is. `account-label.ts` makes a label an Account chose for an account safe to show (it strips the characters of [`../standards/decoders/hidden-characters.ts`](../standards/decoders/hidden-characters.ts), the one list of those that draw as nothing or as a blank), `plain-wire.ts` is the JSON wire for the plain data a Crypto keeps between `prepare` and `finish` and answers as a result, with the bytes of an operation too long for one text carried beside it as parts, and `policy/connect-policy.ts` says whether a wallet connection is made without a question.

**The coin library.** `eth/` ([README](../packages/coin-lib/eth/README.md)), `btc/` ([README](../packages/coin-lib/btc/README.md)), `nostr/` ([README](../packages/coin-lib/nostr/README.md)) and `sign-payloads/` are the codecs, decoders and payload handlers of the three coins. The wallet package's Cryptos and Account import them, and core reads no request with them: a Crypto says what a request is ([`ADR-0288`](../../docs/decisions/ADR-0288-the-installed-crypto-reads-and-checks-a-request-and-core-does-not.md)). `sign-payloads/index.ts` lists the payload types an Account signs, and `sign-payloads/by-code.ts` the types a request for each crypto code may name (a digest type is on none of them); `digest.ts` signs 32 bytes nobody decoded and refuses every path a built-in list serves. The design is in
[`ADR-0168`](../../docs/decisions/ADR-0168-accounts-crypto-and-address-lists-are-three-layers-over-the-integration-registry.md).

**What it depends on.** [`src/contracts/`](../contracts/), [`src/integrations/`](../integrations/) (the registry's
rows), [`src/broker/policy/standard-code.ts`](../broker/policy/standard-code.ts) (the code grammar),
[`src/standards/coins/`](../standards/coins/README.md) and the official modules (the coins, and which codes are closed to sites, for `connect-policy.ts`) and
[`src/standards/decoders/hidden-characters.ts`](../standards/decoders/hidden-characters.ts) (the list of characters that draw as blank, and how they are spelled). Nothing else,
except [`keys/`](../packages/coin-lib/keys/README.md), the key layer, [`nostr/`](../packages/coin-lib/nostr/README.md), [`eth/`](../packages/coin-lib/eth/README.md) and [`btc/`](../packages/coin-lib/btc/README.md), which also depend on the pinned noble and
scure packages (`btc/` on `@scure/btc-signer`, `eth/` on `viem`), `sign-payloads/nostr.ts` on the NIP-01 id of [`nostr/`](../packages/coin-lib/nostr/README.md), and `nostr/` and `eth/` on the
types of [`src/standards/`](../standards/README.md) (`BuiltinDecoder`, `ConformanceInvoke`).

**What it must never import.** `electron`, `node:*`, `src/main/`, `src/preload/`, `src/loader/`, or anything in
`src/broker/` but the code grammar named above. A principal is checked by a function main passes in
(`ParseOptions.acceptPrincipal`), because a principal is authority and only main builds one. A coin library (`viem`)
is imported only inside a coin's own folder (`src/packages/coin-lib/eth/`), never in this layer; a coin's signing library (`@scure/btc-signer`) likewise stays inside its folder and `sign-payloads/`.

**Tied to Electron?** No: pure data and decisions. Every type that crosses a channel is plain data.

**Owner stream.** `broker`, as for [`src/standards/`](../standards/).

## Design notes

**Keys never cross.** An Account takes a request and gives back a public key, a signature or a cipher result. No type
here has a field that holds a private key, a seed or a phrase, and the signing log holds no payload and no text.

**The registry owns what is active.** Which Crypto answers a code, which list is a code's default and what is idle or off
are rows of the registry (`src/integrations/`). The triage reads them each time and keeps no copy; the file it writes
holds groups, per-site choices and counters, and nothing else (`parseTriageState` refuses a file with another key).

**A choice is keyed on the calling Principal.** A site's origin, or `integration:<origin>#<id>` for an integration, and
never the site an integration was called on behalf of. Otherwise an integration called inside `bank.eth` would be handed
`bank.eth`'s separate address and link the two.

**One counter per code.** `TriageState.next` is shared by every account and every list, so an index belongs to one group
only. A site that changes list or account keeps its group's index, and an index handed out is never handed out again,
not after a site is forgotten, a list is removed and installed again, or an account is removed and imported again.
Counters are never lowered, and `parseTriageState` raises one that is not above every index a group holds. The main
group takes a code's first index before any other group does. The cost is that with several accounts or lists in use
one account's used indexes have gaps, so another wallet restoring the phrase may need a gap limit above 20. A state with no file of its own
(a private session's) sets `separateFrom`: its separate groups count from there, a random point at or above 2^30 that the
profile's counters cannot reach, so it never gives a site an index the profile gave another; the main group still takes the
first index of the profile. A file that cannot be read is replaced by `salvagedState`, which keeps the main group's indexes
and puts every counter above every index the file names, whatever its version.

**Only derivation lists reach a site.** A fixed list names addresses the person holds no key for. It is shown, never
made a default for a site and never offered; a fixed default is skipped for the first derivation list. A derivation
list is accepted only when its template, with `{i}` read as `{0-*}`, sits inside the active Crypto's `requires.keyList`
(and inside the Account's key list for that Account), so a list built for another coin's keys is refused with a reason
instead of giving a site an address from the wrong key.

**The grammar.** `{*}` as the last segment of a pattern spans one or more segments of either kind; `{a-b}` and `{a-*}`
are one segment; a trailing `'` after the closing brace makes the range hardened. An unhardened index of 2^31 or more is
refused, never read as the hardened index it aliases, and leading zeros, signs, `h` and whitespace are refused, so one
key has one spelling. A template must sit inside one pattern: a union that happens to cover it does not.

**An Account has three operations that use a secret.** `accountOperate` signs a payload the Account hashes itself;
`accountOperateMany` signs up to `MAX_BATCH_REQUESTS` of them in one call, all or none; `accountCipher` computes a
conversation key inside the Account and returns only the text. An Account answers `accountCipher` only when a descriptor
lists `nip44-v2`, and `accountOperateMany` only when the descriptor that serves each request lists `sign-many`.

**The facts are the Crypto's.** What a person confirms is the active Crypto's reading of the very bytes the Account is handed; core holds the path, the payload type and the press, and decodes nothing.
