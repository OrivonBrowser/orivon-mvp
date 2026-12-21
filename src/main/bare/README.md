# `src/main/bare/`: running a Pear desktop app's Bare worker as a process

**What lives here.** The main-process side of the Pear desktop apps feature: an app whose publisher's IPNS key is on an
allow-list, or a page on a loopback origin, may run its Bare worker as a process under Orivon's own pinned Bare runtime.

| File | Job |
|---|---|
| `allow-list-format.ts` | Pure: the allow-list file (`orivon-bare-allowlist/1`), its parser and the refusals, the compiled-in IPNS name of the list (`BARE_ALLOW_LIST_IPNS_NAME`, `null` while no list is published, and then no IPNS origin is listed), and the copy of it the profile keeps |
| `allow-list.ts` | Keeps the list: reads the kept copy at start, reads the list at once and then hourly (every ten minutes while a read fails), counts a copy as `expired` after 24 hours, and answers `listedKeyOf(origin)`. Electron-free over an injected read and store |
| `allow-list-runner.ts` | The real I/O: the read through `netFetchJson` (the https form `https://<key>.ipns.orivon/allowlist.json`, so the verifier's signature check and sequence floor apply), `bare-allow-list.json` under the profile, and the test-build seam `ORIVON_TEST_BARE_ALLOW_LIST` |

**Tied to Electron, in part.** `allow-list-format.ts` and `allow-list.ts` import no `electron` and run under plain
vitest; `allow-list-runner.ts` reaches Electron through `netFetchJson`. The allow-list is temporary: it goes the day a
WebAssembly worker is the default.

**What it depends on.** [`src/protocols/`](../../protocols/) (`builtin.ts`, `address.ts` and `ipfs/names.ts`, for the
one spelling of a key and the origin made from it), [`../browsing/score-provider-client.ts`](../browsing/score-provider-client.ts),
[`src/broker/adapters/atomic-write.ts`](../../broker/adapters/atomic-write.ts).

**What it must never import.** [`src/renderer/`](../../renderer/) code. No file here takes a value from a page: the list's
name is compiled in, and the test seam is honoured only in an end-to-end build.

## Design notes

**A list that cannot be read keeps its last good copy for 24 hours, and never longer.** A key removed from the list
loses its no-prompt grant at the next read that drops it; an install that cannot read keeps it until the copy is a day
old, and a copy older than that lists nothing.

**A list is refused whole.** One entry that is not an IPNS key, or a key listed twice, says the publisher did not mean
the rest, and the copy in hand stays.

**A key is compared in the one spelling its origin's label has** (`canonicalKey`, a CIDv1 libp2p-key in base36), so a
base58 peer ID in the list and the same key in a tab's address are one key.
