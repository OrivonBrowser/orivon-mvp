# `test/support/devnets/`: real chains on loopback, for the specs that opt in

**What lives here.** One file for each chain a spec can run against instead of a fixture. A devnet starts in a short-lived Docker
container and is removed when the test ends; nothing stays installed. Every devnet is opt-in: a spec that uses one runs only with
`ORIVON_DEVNETS=1` and Docker present, and skips with the reason otherwise.

| File | What it runs |
|---|---|
| [`bitcoind-esplora.ts`](bitcoind-esplora.ts) | A Bitcoin regtest node with the Esplora explorer's REST API (Blockstream's all-in-one image, `ORIVON_ESPLORA_IMAGE` to change it): `mine`, `fund` and the node's `cli` |

**What it depends on.** Docker, and `node:child_process`.

**What it must never import.** Anything under `src/`. It is a harness; the code under test never sees it.
