# `src/nostr/`: `window.nostr` (NIP-07)

**What lives here.** The NIP-07 injection, backed by the Account's Nostr keys
([`src/wallet/nostr/`](../wallet/nostr/README.md)): an npub must be the same on every client site, which a
per-origin app key cannot give ([`capability-api.md`](../../docs/architecture/capability-api.md) section Two kinds of identity).

**What it depends on.** [`src/contracts/`](../contracts/).

**What it must never import.** [`src/broker/`](../broker/) internals.

**Owner stream.** `broker`, as for [`src/wallet/`](../wallet/README.md).

**Scope of this folder.** In this build the page-side `window.nostr` shim is not built here; the Crypto, Account and
confirmation side it calls is, in [`src/wallet/nostr/`](../wallet/nostr/README.md).

**No raw signing oracle.** `signEvent` takes a structured object; the Account serialises it, computes the
NIP-01 id and signs ([`src/wallet/nostr/`](../wallet/nostr/README.md)). Every signature asks the person, kinds 1/6/7
included: the kind only sets the tone of the question (0, 3, 5, 10002, 22242, 27235 and any delegation high, 4 and 14 medium,
1/6/7 low). Check the injection against real clients before relying on it
([`open-questions.md`](../../docs/open-questions.md) C4).
