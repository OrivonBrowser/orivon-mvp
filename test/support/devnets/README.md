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
its port on loopback only. A devnet is for the specs of `test/integrations/` (the impact map runs only them for a change here), and
a spec outside that folder that wants one adds its area to the rule in `test/impact-map.json` first.

## Running a spec that uses one

A devnet spec is opt-in: it does nothing unless `ORIVON_DEVNETS=1` is set, and it prints why when it skips.

```bash
node scripts/build/build-e2e.mjs
ORIVON_DEVNETS=1 node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-eth-net-anvil.test.ts
```

The image is `ghcr.io/foundry-rs/foundry:stable`; `ORIVON_ANVIL_IMAGE` names another (pin a version to repeat a run exactly).
Pull it once beforehand (`docker pull`), so the spec's clock is not spent on a download.

## The payment routes on local chains

[`e2e-pay-routes-devnets.test.ts`](../../integrations/e2e-pay-routes-devnets.test.ts) runs a payment of each built-in route from the
confirmed payment to the paid payee, through the real runner, the real executors and the real facilitators. The chains are these devnets;
the spec's helpers sit beside it in `test/integrations/` (`pay-route-*.ts`), so this folder keeps importing nothing from `src/`.

| Route | Chains | What stands in for the rest |
|---|---|---|
| Ether into USDC, then a direct transfer to the payee (Uniswap, then the transfer) | `anvil` forked from Ethereum mainnet (`ORIVON_DEVNET_FORK_RPC` names the endpoint to fork), where Uniswap and USDC are deployed | Nothing: the swap and the transfer are mined by the fork. A second test stops the runner between the legs and resumes the payment, which has to spend what the first leg delivered |
| Bitcoin into Ether through THORChain, then a direct transfer to the payee | `bitcoind-esplora` for the deposit, `anvil` (chain id 1) for the payout | `thorchain-mock` prices the swap and, through both of its operators, names the vault; the network's own part, the payout, is a stand-in contract at the router's pinned address that sends the Ether and logs `TransferOut` with the memo the real router writes |
| Bitcoin into a Lightning invoice through Boltz | `bitcoind-esplora` | A model of Boltz in the process of the spec: it makes a swap with a real taproot lockup, and claims it with a real signature once it is confirmed (or sleeps, for the refund test, which mines to the swap's timeout and watches the refund confirm) |

Boltz's own regtest cannot carry this route. No public image that serves its API is known to this repository (`ORIVON_BOLTZ_REGTEST_IMAGE` names one when there is one), and the pinned `boltz/regtest` has the nodes and no explorer for the executors to read the lockup from. The model is
honest about what Boltz does on chain; the Boltz API's own answers stay covered by
[`e2e-pay-boltz-regtest.test.ts`](../../integrations/e2e-pay-boltz-regtest.test.ts), which runs against the real image when it is given.

Each test skips, naming the reason, when `ORIVON_DEVNETS` is unset or Docker is missing; the Ethereum fork route skips by itself when
`ORIVON_DEVNET_FORK_RPC` is unset. To run it:

```bash
ORIVON_DEVNETS=1 ORIVON_DEVNET_FORK_RPC=https://ethereum-rpc.publicnode.com node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-pay-routes-devnets.test.ts
```

Pull `blockstream/esplora` (or the image `ORIVON_ESPLORA_IMAGE` names) and the Foundry image once beforehand, so the clock of the spec is not spent on a download.

## Rules for a new devnet

- Stop it in the spec's `afterAll`, and name the container after the process (`anvil.ts` does), so a crashed run leaves one
  container that `docker ps --filter name=orivon-devnet` finds and `docker rm -f` removes.
- Bind the published port to `127.0.0.1` and read the port Docker chose; never a fixed one.
- Give `skipReason()` the one place that decides whether the devnet can run, so the skip says the same thing everywhere.
