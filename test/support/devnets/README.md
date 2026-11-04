# `test/support/devnets/` -- local chains for the specs that send a transaction

**What lives here.** A real chain for a spec to talk to, started from a Docker image and stopped when the spec ends, so
a transaction a spec signs is mined, answered a receipt and spent, which a table of canned answers
([`eth-rpc-fixture.ts`](../eth-rpc-fixture.ts)) cannot show. A spec that needs one asks for it here and skips, naming
the reason, when it cannot have it. A mock that runs in the spec's own process, such as the THORNode or the Boltz one, is no devnet and is not opt-in.

| File | What it starts |
|---|---|
| [`anvil.ts`](anvil.ts) | Foundry's `anvil`: one Ethereum node on `127.0.0.1`, chain id 31337, ten funded accounts, every transaction mined at once. `startAnvil({ forkUrl })` forks a live chain instead, for a spec that needs a contract that is deployed there |
| [`bitcoind-esplora.ts`](bitcoind-esplora.ts) | A Bitcoin regtest node with the Esplora explorer's REST API on `127.0.0.1` (Blockstream's all-in-one image; `ORIVON_ESPLORA_IMAGE` names another): `mine`, `fund` and the node's `cli` |
| [`boltz-regtest.ts`](boltz-regtest.ts) | Boltz's own regtest (an image that serves the Boltz API beside the nodes, named by `ORIVON_BOLTZ_REGTEST_IMAGE`; the pinned `boltz/regtest` digest in `NODES_ONLY_IMAGE` has the nodes and no backend, so it is not enough): the Bitcoin node, two Lightning nodes and the Boltz API on `127.0.0.1`. `startBoltzRegtest` answers the API address, `mine`, the node's `cli`, a new `invoice` of the second Lightning node and the `preimageOf` a paid one |
| [`boltz-mock.ts`](boltz-mock.ts) | A Boltz API on loopback that answers the three routes the Boltz node asks (the submarine pair, the making of a swap, a swap's status) with a well formed swap and nothing more; it records every request with its body and can refuse swaps or be down. A mock in the process of the spec: no Docker, not opt-in |
| [`thorchain-mock.ts`](thorchain-mock.ts) | A THORNode on loopback that prices a swap by a fixed rate and answers the three routes the THORChain node asks (`quote/swap`, `inbound_addresses`, `tx/status`); it records every request and can halt a chain or be down. A mock in the process of the spec: no Docker, not opt-in |

**What it depends on.** The `docker` command and Docker's daemon; `viem` for a spec that signs. Nothing from `src/`. A mock that runs in the spec's own process needs only `node:http`.

**What it must never do.** Reach anything but `127.0.0.1` and, once, the image registry on the first pull. The container publishes
its port on loopback only. A devnet is for the specs of `test/integrations/` (the impact map runs only them for a change here), and
a spec outside that folder that wants one adds its area to the rule in `test/impact-map.json` first.

## Running a spec that uses one

A devnet spec is opt-in: it does nothing unless `ORIVON_DEVNETS=1` is set, and it prints why when it skips.

```bash
node scripts/build-e2e.mjs
ORIVON_DEVNETS=1 node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-eth-net-anvil.test.ts
```

The image is `ghcr.io/foundry-rs/foundry:stable`; `ORIVON_ANVIL_IMAGE` names another (pin a version to repeat a run exactly).
Pull it once beforehand (`docker pull`), so the spec's clock is not spent on a download.

## Rules for a new devnet

- Stop it in the spec's `afterAll`, and name the container after the process (`anvil.ts` does), so a crashed run leaves one
  container that `docker ps --filter name=orivon-devnet` finds and `docker rm -f` removes.
- Bind the published port to `127.0.0.1` and read the port Docker chose; never a fixed one.
- Give `skipReason()` the one place that decides whether the devnet can run, so the skip says the same thing everywhere.
