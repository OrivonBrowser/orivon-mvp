# `src/nostr/`: `window.nostr` (NIP-07)

**What lives here.** The NIP-07 mapping behind `window.nostr`, backed by the Account's Nostr keys
([`src/wallet/nostr/`](../wallet/nostr/README.md)): an npub must be the same on every client site, which a
per-origin app key cannot give ([`capability-api.md`](../../docs/architecture/capability-api.md) section Two kinds of identity).
`nip07.ts` is pure: it turns a request of the page into a plan, and checks that what the Account signed is the event that was asked
about, under the key the origin was given. `nip01.ts` holds the event rules and `kind-screening.ts` the tone of a signature's question.

**What it depends on.** [`src/contracts/`](../contracts/).

**What it must never import.** [`src/broker/`](../broker/) internals.

**Owner stream.** `broker`, as for [`src/wallet/`](../wallet/README.md).

**Scope of this folder.** No I/O, no key and no grant. The page-side installer is
[`src/preload/surface/nostr.ts`](../preload/surface/nostr.ts), the handler that carries a plan out as the origin's own `NOSTR_0_1` calls is
[`src/main/wallet/compat-nostr.ts`](../main/wallet/compat-nostr.ts), and the Crypto, Account and confirmation side is in
[`src/wallet/nostr/`](../wallet/nostr/README.md). `orivon.id.requestIdentity` asks for the same code, so the two share their rows.

**No raw signing oracle.** `signEvent` takes a structured object; the Account serialises it, computes the
NIP-01 id and signs ([`src/wallet/nostr/`](../wallet/nostr/README.md)). Every signature asks the person, kinds 1/6/7
included: the kind only sets the tone of the question (0, 3, 5, 10002, 22242, 27235 and any delegation high, 4 and 14 medium,
1/6/7 low). Check the injection against real clients before relying on it
([`open-questions.md`](../../docs/open-questions.md) C4).
