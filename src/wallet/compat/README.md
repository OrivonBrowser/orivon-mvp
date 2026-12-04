# `src/wallet/compat/`: what a wallet global's request asks for

**What lives here.** [`sats-connect.ts`](sats-connect.ts): the mapping of one request of the Bitcoin provider that sats-connect dApps
discover (`OrivonProviders.BitcoinProvider`, WBIP-004) to a plan, the JSON-RPC errors the library reads (`SatsRpcError`: -32000 user
rejection, -32001, -32002 access denied, -32601 for every method it does not serve, -32602, -32603), and the shapes of the answers
(`getInfo`, the address objects, the connection, the balance). Which inputs of a PSBT are signed is decided in
[`../btc/psbt-screen.ts`](../btc/psbt-screen.ts), which needs the PSBT library. [`eip1193.ts`](eip1193.ts): the mapping of one `window.ethereum` request (EIP-1193, with EIP-2255 permissions,
the EIP-3326 chain switch and EIP-5792's batches of calls) to a plan, and the errors a dApp's library reads (`ProviderRpcError`: 3 with the revert's data, 4001, 4100, 4200, 4900, 4902,
5700, 5710, 5720, 5730, 5740, 5760, -32005, -32601, -32602, -32603). [`nip07.ts`](nip07.ts): the mapping of one `window.nostr` request (NIP-07 and its `nip44`) to a plan, and the check that what the Account signed is the event that was asked about, under the key the origin was given. [`eip1193-reads.ts`](eip1193-reads.ts) writes a read's answer back as a node would, and
[`eip5792.ts`](eip5792.ts) the id and the status of a batch. A plan names the work in the wallet's own terms (an accounts read, a connect, a revoke, a message
or typed-data signature, a send); `src/main/wallet/compat-ethereum.ts`, `compat-bitcoin.ts` and `compat-nostr.ts` carry it out as the page's own code calls. Everything the
page controls (method, parameters, an address, a transaction's fields and sizes) is checked here, before any of that runs.

**What it depends on.** Nothing: no I/O, no clock, no key, no other directory.

**What it must never import.** `electron`, `node:*`, `src/main/`, `src/broker/`, `src/preload/`, or anything that can read an account,
a grant or a network. A mapping that needed one belongs in `src/main/wallet/`.

**Tied to Electron?** No: pure functions over plain data.

**Owner stream.** `broker`, as for [`src/wallet/`](../README.md).

## Design notes

**A read is a plan too.** The thirteen reads (`eth_getBalance`, `eth_call`, `eth_getLogs`, ...) become a call of a function of the
network module, with its arguments in the module's form (a block as a tag, a number or a hash, `pending` as `latest`, calldata as
bytes, a log filter with one topic or none at each position), and `readResult` (`eip1193-reads.ts`) writes the answer back as a node would. The mapping
never decides that a read is allowed: it is made only once the origin is connected.

**A batch of calls is a series, never atomic.** `wallet_sendCalls` becomes the argument of `ETH_0_1.sendSeries`: each call's `to`, `data` and `value`, no condition,
no gas and no label, since EIP-5792 has none of them. Whatever the series cannot do is refused with the EIP's own code before anything is asked: atomicity is 5760, a chain
other than the browser's 5710, a capability not marked `optional` 5700 (an optional one is left out), more than eight calls 5740, and a malformed request -32602,
which comes first. `wallet_getCapabilities` says `atomic` is `unsupported` and never `supported` or `ready`. The id a site is given is the series' own id written as
hexadecimal (`callsIdOf`), or the one the site chose, which the handler keeps for its origin; `wallet_getCallsStatus` reads the series through `seriesStatus`, which answers
the caller that started it alone, and writes its steps as the EIP's status codes (`callsStatusOf`): pending while it goes on, confirmed when every call succeeded, 500 or 600
when a call reverted, 600 when it stopped after calls that succeeded and 400 when it stopped with none in a block. The receipts are the node's, read by the handler.

**Events are named here and decided elsewhere.** `EthereumEvent` is what `on('accountsChanged' | 'chainChanged' | 'connect' |
'disconnect')` hears; when one is owed is `src/main/wallet/compat-events.ts`'s to say.

**A plan, not a call.** The mapping answers what a request means, never whether it is allowed: an address the page names is
carried in the plan to be held against the address the origin was given, a `value` plan is the only one answered with no grant,
and a method the mapping knows and will not serve (4200) is told apart from one it does not know (-32601).

**One chain, the wallet's.** `planRequest` takes the one chain the page is told it is on (mainnet when the caller names none): `eth_chainId` and `net_version` answer it,
a switch to it is `null` and changes nothing, a switch to any other chain is 4902, and the chain named by `wallet_sendCalls` (5710 when it differs), `wallet_getCapabilities` (a chain
it is not for is left out) is held against it. The `chainId` field of an `eth_call` or `eth_estimateGas` is carried in the plan, for the caller to hold against it once the
origin is connected. The caller reads that chain, for the requests `asksChain` lists and no other, because this directory reads no network: `src/main/wallet/wallet-chain.ts` reads what the wallet's Ethereum reads answer to `chainId`, the chain the Account signs for
and the transaction is sent on. A site never changes it: which network the wallet is on is the person's, so a switch the wallet is not already on is 4902, with no question.

**Two purposes, one index.** A sats-connect `payment` address is the site's index on the list it chose (native SegWit unless the
person picked another) and its `ordinals` address is the same index on the Taproot list beside it, so nothing new is stored and a
separate address for the site moves both. A purpose for another chain (`stacks`, `starknet`, `spark`) is left out of the answer, and
a request that names nothing else is refused: the mapping never pretends to give an address it does not hold.
