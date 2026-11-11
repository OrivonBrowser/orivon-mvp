# `src/wallet/eth/decoders/`: the readers of the contracts a person signs a call to

**What lives here.** One reader for each contract whose calls the browser names beyond the token functions of `../eth-calldata.ts`. `universal-router.ts`
(`readUniversalRouterCall`) reads a call to Uniswap's Universal Router: every command of the call, its recipients and its limits, written as the plain
facts of an `EthReading`. `universal-router-parse.ts` parses the call's bytes (canonical encodings only) into commands. `thorchain-router.ts`
(`readThorchainRouterCall`) reads a call to THORChain's router, the one pinned for the chain, and its memo, as a deposit to THORChain. `ethfs.ts` (`readEthfsCall`) reads the two calls the browser's EthFS upload makes, a chunk deployed through the Safe Singleton Factory and `createFileFromPointers` on the FileStore, and
refuses any other shape. A reader returns null for a call it
does not own, so `../eth-decoder.ts` goes on to the next reader and then to the known token functions. `ens-resolver.ts` (`readNameRecordCall`) reads a resolver's `setContenthash`, the call that points an ENS name at a site, in either of its two shapes (`setContenthash(bytes32,bytes)` by the name's node, and `setContenthash(bytes,bytes)` with the name in the DNS wire format, which ENSv2's resolvers take), and is tried before the routers.

**What it depends on.** `../eth-calldata.ts`, `../eth-facts.ts`, `../eth-known.ts`, `../tokens.ts`, `../uniswap-contracts.ts` and `../../sign-payloads/eth-address.ts`, and the noble packages. Nothing else.

**What it must never import.** `viem`, `electron`, `node:*`, anything in `src/main/` or `src/payments/`. The main process loads these files in the decoder's
import graph, which holds nothing but the noble packages (`../tests/eth-imports.test.ts` reads every import), so the call the executor writes with viem
(`../uniswap-calls.ts`) is checked against the parser here by a test, not by sharing code.

**Tied to Electron?** No: pure functions over bytes.

## Design notes

**A name change is read from its bytes, and told its name only by a context that fits.** The new value is spelled from the call's own bytes (`../eth-contenthash.ts`: an `ipfs://`, `ipns://` or `bzz://` address, or the start of the bytes when it is none). The name, the value the name held, whether that was checked by the node and the addresses this browser published for the caller come from the wallet as a `NameChangeContext`, and the reader uses it only when the call proves it fits: the call's node must be the hash of the context's name, or the call's name must be the context's name written in the DNS wire format and equal to it byte for byte (it is never read back into a name and compared as text), and the call must go to the resolver the context read. The name form must be exactly the canonical encoding of a whole DNS name: each label 1 to 63 bytes, the zero that ends it, a total of at most 255 bytes and nothing after it; anything else is not a name change at all. A context that does not fit is dropped and the reading says the browser cannot tell which name this changes, with the node or the bytes of the name as the call spells it. When the context says the change would end the name's other records (a name with no record of its own on a resolver that serves a default one, or a resolver that does not say), the reading carries a fixed warning to that effect. A call that sends coin, or whose data is not the canonical encoding, is not a name change at all. An address this browser did not publish is a warning, never a refusal. A resolver is called directly: `multicall` is not needed, because one record changes at a time.

**The reader never trusts the call to be a swap.** The headline is built from the commands in order, whatever the first one is, and every address a command
pays is named. See the design note on the router in [`../README.md`](../README.md).
