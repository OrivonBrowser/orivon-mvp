# `src/wallet/compat/`: what a wallet global's request asks for

**What lives here.** [`eip1193.ts`](eip1193.ts): the mapping of one `window.ethereum` request (EIP-1193, with EIP-2255 permissions
and the EIP-3326 chain switch) to a plan, and the errors a dApp's library reads (`ProviderRpcError`: 3 with the revert's data, 4001, 4100, 4200, 4900, 4902,
-32005, -32601, -32602, -32603). A plan names the work in the wallet's own terms (an accounts read, a connect, a revoke, a message
or typed-data signature, a send); `src/main/wallet/compat-ethereum.ts` carries it out as the page's own code calls. Everything the
page controls (method, parameters, an address, a transaction's fields and sizes) is checked here, before any of that runs.

**What it depends on.** Nothing: no I/O, no clock, no key, no other directory.

**What it must never import.** `electron`, `node:*`, `src/main/`, `src/broker/`, `src/preload/`, or anything that can read an account,
a grant or a network. A mapping that needed one belongs in `src/main/wallet/`.

**Tied to Electron?** No: pure functions over plain data.

**Owner stream.** `broker`, as for [`src/wallet/`](../README.md).

## Design notes

**A read is a plan too.** The thirteen reads (`eth_getBalance`, `eth_call`, `eth_getLogs`, ...) become a call of a function of the
network module, with its arguments in the module's form (a block as a tag, a number or a hash, `pending` as `latest`, calldata as
bytes, a log filter with one topic or none at each position), and `readResult` writes the answer back as a node would. The mapping
never decides that a read is allowed: it is made only once the origin is connected.

**Events are named here and decided elsewhere.** `EthereumEvent` is what `on('accountsChanged' | 'chainChanged' | 'connect' |
'disconnect')` hears; when one is owed is `src/main/wallet/compat-events.ts`'s to say.

**A plan, not a call.** The mapping answers what a request means, never whether it is allowed: an address the page names is
carried in the plan to be held against the address the origin was given, a `value` plan is the only one answered with no grant,
and a method the mapping knows and will not serve (4200) is told apart from one it does not know (-32601).

**The chain is mainnet.** `planRequest` takes the chains the browser can serve (`[MAINNET]`); a switch to another is 4902. The
codes name no network, so no other chain is served from a page.
