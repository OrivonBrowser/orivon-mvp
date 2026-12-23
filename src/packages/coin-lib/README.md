# `src/packages/coin-lib/`: the coin library of the packages

**What lives here.** Code that reads and writes the bytes of the three coins the browser ships: it is no package, has no name under `orivon.`, no manifest and no door. Several packages need it (the wallet,
Swarm, eth://, Uniswap, THORChain and Boltz) and no package may import another, so it stands beside them.

| Folder | What it is |
|---|---|
| [`btc/`](btc/README.md) | Bitcoin: addresses, PSBTs, message and swap signing |
| [`eth/`](eth/README.md) | Ethereum: calls, typed data, names and what a person is told of them |
| [`nostr/`](nostr/README.md) | Nostr: events, keys as text, the NIP-44 cipher |
| [`keys/`](keys/README.md) | Recovery phrases, hierarchical derivation and secp256k1 |
| `sign-payloads/` | What each payload type signs, byte for byte |

**May depend on** its own folders, the pinned `@noble` and `@scure` packages (`viem` in `eth/` alone), and core's plain types and tables (`src/wallet/`, `src/standards/`, `src/contracts/`).

**Its code must never import** a package, `src/main/` or Electron. **Core's code never imports it**, and a test of core only if `src/packages/tests/boundary.test.ts` lists it, in a list that only shrinks: the test fails on any other such import.
