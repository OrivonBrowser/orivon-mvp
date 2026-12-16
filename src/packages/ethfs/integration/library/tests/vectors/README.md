# Test vectors

`mainnet-files.json` holds three files read once from Ethereum mainnet. The tests read it from disk and never ask a node.

| | |
|---|---|
| Node | `https://ethereum-rpc.publicnode.com` |
| Chain | 1 |
| Block | 26350083, hash `0x492e92dd8be02aedb842d6465544eb13e64b0986b0b53a7f4eabb85e410488c3` |
| FileStore | `0xFe1411d6864592549AdE050215482e4385dFa0FB` |
| Files | `snake.svg` (1 chunk, base64 text), `duraris-zero.js.gz` (1 chunk, base64 of gzip), `absence-0.0.1.js.gz` (2 chunks, base64 of gzip) |

For each file the vector holds, all read at that block:

- `pointer`: the answer of `files(filename)`, and `storageWord` / `mappingSlot`, the word `eth_getStorageAt` gives at `keccak256(filename ++ 32 zero bytes)`.
- `fileCodeBase64`: `eth_getCode` of the pointer, the File's data contract.
- `sliceCodesBase64`: `eth_getCode` of each chunk's pointer.
- `readFileSha256` and `readFileLength`: the SHA-256 and byte length of the text the contract's own `readFile(filename)` returned through `eth_call`, which the chunks must reproduce.

To read them again: `eth_call` `files(filename)` at a block, `eth_getCode` of that pointer and of each slice in it, and `eth_call` `readFile(filename)`.

`gas.test.ts` compares its models with `eth_estimateGas` results taken from the same node at that block, on random content for a chunk and on `createFileFromPointers` over the pointer of `duraris-zero.js.gz` repeated.
