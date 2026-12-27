# `src/packages/wei/integration/`: the `.wei` resolver

**What lives here.** The reads of the contract and the script the browser runs as a Worker with no document, storage or network of its own. It only reads: no key, no signing, no broadcast.

| File | What it is |
|---|---|
| `declaration.ts` | The `name-resolution` declaration, the gateway and the manifest of the site |
| `host.ts`, `pages.ts` | The script that provides `NAMES_0_1` through `self.orivonIntegration`, and the icon |
| `resolver.ts` | `NAMES_0_1` over the read below, with the answer's proof word |
| `records.ts` | The one Multicall3 call on the contract, and what its reply holds |
| `records-answer.ts` | The records as `NAMES_0_1` writes them |
| `use-chain.ts` | The newest block and one call at it, through the person's nodes |
| `name.ts` | The name a host stands for, in ENSIP-15 form |

**The contract.** `NameNFT` at `0x0000000000696760E15f265e828DB644A0c242EB` on Ethereum, one contract with no proxy: a name's node is the ENS namehash of the whole name under `.wei`, and `contenthash(bytes32)` and `text(bytes32,string)` answer empty for a name nobody holds, one that expired and a sub-name whose parent changed hands. So there is nothing to check but the reply.

**Records.** The contenthash is read as `.eth` contenthashes are (`src/standards/record-reading.ts`), and `records-answer.ts` writes the answer. It is a copy of the `.eth` package's writer: a package imports no other package, and core may name no protocol (`check:integration-code`).

**Not tied to Electron.** Durable. **What it must never import.** `electron`, `node:*`, `src/main/` or another package.
