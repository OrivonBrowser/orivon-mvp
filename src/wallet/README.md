# `src/wallet/`: the three layers over the integration registry, and the triage

**What lives here.** The interfaces of the three wallet layers and the view that joins them to the registry. The
**Account** holds keys and signs (`account.ts`: `AccountProvider`, `AccountSummary`, `SignRequest`, `CipherRequest`); the name it gives its account is shown through `account-label.ts`, which keeps the browser's own names (`Main account`) for the Account of a package the build carries alone ([`DESIGN.md`](DESIGN.md)).
A **Crypto** implements one crypto code and holds no key (`crypto.ts`: `CryptoProvider`, `CryptoRequires`). An
**Address list** turns an Account and a Crypto into addresses by index and holds no key (`address-list.ts`). What an
Account can do is the contract's `AccountDescriptor` (`descriptor.ts` adds the checks its shape does not carry),
written in the one path grammar of `key-list.ts`, which every reader of a derivation path uses. `compatibility.ts`
says whether a descriptor can serve a Crypto and a list may be used with them. `address-groups.ts` holds the
derivation state and its edits (among them `takeUnusedIndex`, which gives an address no group holds and keeps its index in the
state's `ownIndexes`), `triage-state.ts` reads the file that state is kept in, and `triage.ts` is the view:
`compatibleAccounts`, `listsFor` and `siteAddressFor`. `signing-log-entry.ts` is the line the signing log keeps, `answer-check.ts` is the one check of an Account's answer for each payload type, run by the signing flow on every answer whoever the Account and the Crypto are (the Ethereum types and Nostr events by the checks `eth/eth-crypto.ts` and `nostr/nostr-code.ts` export, a digest by `sign-payloads/digest.ts`, each Bitcoin type by `btc/answer-checks.ts`, which reads the keys the wallet pinned for the request and hands the Crypto the request's own transaction with only the checked signatures written in; a payload type with no check is refused), `answer-verdict.ts` is what such a check gives back: the answer to hand on, or a refusal that says whose it is (the answer's, which is counted against the Account, or the request's, which cannot be judged and is counted against no one),, `account-label.ts` makes a label an Account chose for an account safe to show (it strips the characters of [`../standards/decoders/hidden-characters.ts`](../standards/decoders/hidden-characters.ts), the one list of those that draw as nothing or as a blank, which the three coins' decoders spell out instead), and
`plain-wire.ts` is the JSON wire for the plain data a Crypto keeps between `prepare` and `finish` and answers as a result, the form an installed Crypto's host speaks it in, and `sign-payloads/by-code.ts` the payload types a request for each crypto code may name (a digest type is on none of them). `sign-payloads/index.ts` is the one list of payload types an Account signs, and the wallet package's `account/handlers.ts` is the map from each type to the handler its signer signs through (`digest.ts` signs 32 bytes nobody decoded, and refuses every path a built-in list serves; its types, `sign-payloads/signing-keys.ts`, stay here because core's `digest.ts` reads them). [`nostr/`](nostr/README.md) is the Nostr coin's library: the
code of `NOSTR_0_1`, the check of a signature, NIP-44 version 2, the decoder, the list of NIP-06 and the NIP-07 mapping of `window.nostr` (the Crypto itself is the wallet package's). [`eth/`](eth/README.md) is the Ethereum coin: the
Crypto of `ETH_0_1`, its decoder, its three lists and the read of a Chainlink price feed (`chainlink.ts`). [`btc/`](btc/README.md) is
the Bitcoin coin: the Crypto of `BTC_0_1`, its Address lists, its decoder and the PSBT, BIP-322 and BIP-137 handler it signs through
(`sign-payloads/btc.ts`). [`compat/`](compat/README.md) is the mapping of a wallet global's request (`window.ethereum`) to the work it asks for. [`policy/`](policy/) holds `connect-policy.ts` (whether a wallet connection is made without a question: the pure `connectDecision`) and `sign-screening.ts`: how loudly a signature is asked for, rated from the payload's own bytes and the asking origin, with the contract and the address that gains power over the person's assets that a sheet rates by, and the data of a call no reader of the wallet claimed with the coin it sends (`call`), the one request whose function a Web3 Score provider may explain. `call-risk.ts` is the rule that gives such a call its risk label from the providers' facts (`riskOfCall`), lowering a High call to Medium or Low and no other. `reading-warnings.ts` is the one table of what the browser's own reading of a request warns of, by payload type: each coin's decoder declares its own when it loads and the screening reads the table, so it names no coin. The design is in
[`ADR-TBD`](../../docs/decisions/ADR-TBD-accounts-crypto-and-address-lists-are-three-layers-over-the-integration-registry.md).

**What it depends on.** [`src/contracts/`](../contracts/), [`src/integrations/`](../integrations/) (the registry's
rows), [`src/broker/policy/standard-code.ts`](../broker/policy/standard-code.ts) (the code grammar) and
[`src/standards/decoders/hidden-characters.ts`](../standards/decoders/hidden-characters.ts) (the list of characters that draw as blank, and how they are spelled). Nothing else,
except [`keys/`](keys/README.md), the key layer, [`nostr/`](nostr/README.md), [`eth/`](eth/README.md) and [`btc/`](btc/README.md), which also depend on the pinned noble and
scure packages (`btc/` on `@scure/btc-signer`, `eth/` on `viem`), `sign-payloads/nostr.ts` on the NIP-01 id of [`nostr/`](nostr/README.md), and `nostr/` and `eth/` on the
types of [`src/standards/`](../standards/README.md) (`BuiltinDecoder`, `ConformanceInvoke`).

**What it must never import.** `electron`, `node:*`, `src/main/`, `src/preload/`, `src/loader/`, or anything in
`src/broker/` but the code grammar named above. A principal is checked by a function main passes in
(`ParseOptions.acceptPrincipal`), because a principal is authority and only main builds one. A coin library (`viem`)
is imported only inside a coin's own folder (`src/wallet/eth/`), never in this layer; a coin's signing library (`@scure/btc-signer`) likewise stays inside its folder and `sign-payloads/`.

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

**No facts from the Crypto.** `prepare` returns `{ request, carry }` and nothing else. The facts a person confirms are
decoded from `request.payload` by the code's decoder, never taken from the Crypto.
