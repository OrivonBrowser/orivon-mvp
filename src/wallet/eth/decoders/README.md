# `src/wallet/eth/decoders/`: the readers of the contracts a person signs a call to

**What lives here.** One reader for each contract whose calls the browser names beyond the token functions of `../eth-calldata.ts`. `universal-router.ts`
(`readUniversalRouterCall`) reads a call to Uniswap's Universal Router: every command of the call, its recipients and its limits, written as the plain
facts of an `EthReading`. `universal-router-parse.ts` parses the call's bytes (canonical encodings only) into commands. `thorchain-router.ts`
(`readThorchainRouterCall`) reads a call to THORChain's router, the one pinned for the chain, and its memo, as a deposit to THORChain. `ethfs.ts` (`readEthfsCall`) reads the two calls the browser's EthFS upload makes, a chunk deployed through the Safe Singleton Factory and `createFileFromPointers` on the FileStore, and
refuses any other shape. A reader returns null for a call it
does not own, so `../eth-decoder.ts` goes on to the next reader and then to the known token functions.

**What it depends on.** `../eth-calldata.ts`, `../eth-facts.ts`, `../eth-known.ts`, `../tokens.ts`, `../uniswap-contracts.ts` and `../../sign-payloads/eth-address.ts`, and the noble packages. Nothing else.

**What it must never import.** `viem`, `electron`, `node:*`, anything in `src/main/` or `src/payments/`. The main process loads these files in the decoder's
import graph, which holds nothing but the noble packages (`../tests/eth-imports.test.ts` reads every import), so the call the executor writes with viem
(`../uniswap-calls.ts`) is checked against the parser here by a test, not by sharing code.

**Tied to Electron?** No: pure functions over bytes.

## Design notes

**The reader never trusts the call to be a swap.** The headline is built from the commands in order, whatever the first one is, and every address a command
pays is named. See the design note on the router in [`../README.md`](../README.md).
