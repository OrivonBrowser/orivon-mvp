# `test/support/devnets/` -- local chains for the specs that send a transaction

**What lives here.** A real chain for a spec to talk to, started from a Docker image and stopped when the spec ends, so
a transaction a spec signs is mined, answered a receipt and spent, which a table of canned answers
([`eth-rpc-fixture.ts`](../eth-rpc-fixture.ts)) cannot show. A spec that needs one asks for it here and skips, naming
the reason, when it cannot have it. A mock that runs in the spec's own process, such as the THORNode or the Boltz one, is no devnet and is not opt-in.

| File | What it starts |
|---|---|
| [`anvil.ts`](anvil.ts) | Foundry's `anvil`: one Ethereum node on `127.0.0.1`, chain id 31337, ten funded accounts, every transaction mined at once. `startAnvil({ forkUrl })` forks a live chain instead, for a spec that needs a contract that is deployed there |
| [`ethfs.ts`](ethfs.ts), [`ethfs-bytecode.json`](ethfs-bytecode.json) | The EthFS contracts on an anvil: `installEthfs(url)` puts the FileStore and the Safe Singleton Factory at their addresses with the bytecode they have on Ethereum mainnet (read once; the file says from which block), `fund` gives an address a balance and `storedText` asks the FileStore's own `readFile`. Used on `startAnvil({ chainId: 1 })`, since the FileStore is on the chains `ETHFS_CHAIN_IDS` names |
| [`web3-sites.ts`](web3-sites.ts), [`web3-sites/`](web3-sites/) | Two `web3://` sites on an anvil, as contracts put at fixed addresses with `anvil_setCode`: one in manual mode (ERC-6860) and one in resource-request mode (ERC-5219, a 404, a 418 and a body in three chunks of ERC-7617). `installWeb3Sites(url)` installs both; the Solidity sits beside the bytecode it compiled to, with the compiler and flags in `bytecode.json` |
| [`bitcoind-esplora.ts`](bitcoind-esplora.ts) | A Bitcoin regtest node with the Esplora explorer's REST API on `127.0.0.1` (Blockstream's all-in-one image; `ORIVON_ESPLORA_IMAGE` names another): `mine`, `fund`, `seedFees` (a fresh chain has no fee history to estimate from) and the node's `cli` |
| [`boltz-regtest.ts`](boltz-regtest.ts) | Boltz's own regtest (an image that serves the Boltz API beside the nodes, named by `ORIVON_BOLTZ_REGTEST_IMAGE`; the pinned `boltz/regtest` digest in `NODES_ONLY_IMAGE` has the nodes and no backend, so it is not enough): the Bitcoin node, two Lightning nodes and the Boltz API on `127.0.0.1`. `startBoltzRegtest` answers the API address, `mine`, the node's `cli`, a new `invoice` of the second Lightning node and the `preimageOf` a paid one |
| [`boltz-mock.ts`](boltz-mock.ts) | A Boltz API on loopback that answers the three routes the Boltz node asks (the submarine pair, the making of a swap, a swap's status) with a well formed swap and nothing more; it records every request with its body and can refuse swaps or be down. Given a certificate it speaks https, answering for `api.boltz.exchange` through the integration test seam ([`../integration-servers.ts`](../integration-servers.ts)). A mock in the process of the spec: no Docker, not opt-in |
| [`thorchain-mock.ts`](thorchain-mock.ts) | Two THORNode operators on loopback that price a swap by a fixed rate and answer the three routes the THORChain node asks (`quote/swap`, `inbound_addresses`, `tx/status`); they record every request, and each can halt a chain, name another vault or router, or be down, so a spec can make the operators agree or disagree. Plain HTTP for a spec that asks them itself, and, through `startThorchainNames`, HTTPS under the names the node declares (`thornode.ninerealms.com`, `gateway.liquify.com`), reached by the launch environment of `../integration-servers.ts`. A mock in the process of the spec: no Docker, not opt-in |

**What it depends on.** The `docker` command and Docker's daemon; `viem` for a spec that signs. Nothing from `src/`. A mock that runs in the spec's own process needs only `node:http`.

**What it must never do.** Reach anything but `127.0.0.1` and, once, the image registry on the first pull. The container publishes
its port on loopback only. A devnet is for the specs of `test/integrations/` and of the payment packages (the impact map runs only those for a change
here), and a spec outside them that wants one adds its area to the rule in `test/impact-map.json` first.

## Running a spec that uses one

A devnet spec is opt-in: it does nothing unless `ORIVON_DEVNETS=1` is set, and it prints why when it skips.

```bash
node scripts/build/build-e2e.mjs
ORIVON_DEVNETS=1 node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-eth-net-anvil.test.ts
```

The image is `ghcr.io/foundry-rs/foundry:stable`; `ORIVON_ANVIL_IMAGE` names another (pin a version to repeat a run exactly).
Pull it once beforehand (`docker pull`), so the spec's clock is not spent on a download.

## Payments on local chains

The specs of each payment service live in its package. [`e2e-pay-boltz-regtest.test.ts`](../../../src/packages/boltz/e2e/e2e-pay-boltz-regtest.test.ts) proves the refund height on a
real Bitcoin chain, and, when `ORIVON_BOLTZ_REGTEST_IMAGE` names an image that serves Boltz's API (no public image known to this repository does), a swap made by Boltz's own
regtest. The route specs carry a payment through the planner, the runner and the package's own swap, hosted as the browser hosts it
([`../pay-channel-support.ts`](../pay-channel-support.ts)): Bitcoin into a Lightning invoice through a model of Boltz
([boltz](../../../src/packages/boltz/e2e/e2e-pay-boltz-route-devnets.test.ts)), Bitcoin into Ether through the THORNode mock
([thorchain](../../../src/packages/thorchain/e2e/e2e-pay-thorchain-route-devnets.test.ts)), and, on a fork of Ethereum mainnet named by `ORIVON_DEVNET_FORK_RPC`, Ether into
USDC ([uniswap](../../../src/packages/uniswap/e2e/e2e-pay-uniswap-route-devnets.test.ts), with the swap alone in
[`e2e-pay-uniswap-fork.test.ts`](../../../src/packages/uniswap/e2e/e2e-pay-uniswap-fork.test.ts)).

## Rules for a new devnet

- Stop it in the spec's `afterAll`, and name the container after the process (`anvil.ts` does), so a crashed run leaves one
  container that `docker ps --filter name=orivon-devnet` finds and `docker rm -f` removes.
- Bind the published port to `127.0.0.1` and read the port Docker chose; never a fixed one.
- Give `skipReason()` the one place that decides whether the devnet can run, so the skip says the same thing everywhere.
