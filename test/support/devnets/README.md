# `test/support/devnets/`: real chains on loopback, for the specs that opt in

**What lives here.** One file for each chain a spec can run against instead of a fixture. A devnet starts in a short-lived Docker
container and is removed when the test ends; nothing stays installed. Every devnet is opt-in: a spec that uses one runs only with
`ORIVON_DEVNETS=1` and Docker present, and skips with the reason otherwise. A mock that runs in the spec's own process, such as the
THORNode one, is no devnet and always runs.

| File | What it runs |
|---|---|
| [`bitcoind-esplora.ts`](bitcoind-esplora.ts) | A Bitcoin regtest node with the Esplora explorer's REST API (Blockstream's all-in-one image, `ORIVON_ESPLORA_IMAGE` to change it): `mine`, `fund` and the node's `cli` |
| [`thorchain-mock.ts`](thorchain-mock.ts) | A THORNode on loopback that prices a swap by a fixed rate and answers the three routes the THORChain node asks (`quote/swap`, `inbound_addresses`, `tx/status`); it records every request and can halt a chain or be down. A mock in the process of the spec: no Docker, not opt-in |

**What it depends on.** Docker and `node:child_process` for a devnet, `node:http` for a mock.

**What it must never import.** Anything under `src/`. It is a harness; the code under test never sees it.
