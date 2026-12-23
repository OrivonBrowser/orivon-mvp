// What the light client answers for a transaction it cannot show, as it said it: Helios 0.12.0 over Ethereum mainnet, asked on 2026-12-23. `live-receipt.test.ts` beside this folder asks the same of
// the real servers and holds these to it. The fake nodes of the payments' tests, and the endpoint of the end-to-end suite, answer with them.

/** The failure of `eth_getTransactionReceipt` for a hash no server has a receipt of: a transaction that is pending, that was dropped or that never was. It never answers null. */
export const NO_RECEIPT_WORDS = 'Error: receipt not found'

/** What `eth_getTransactionByHash` answers for a hash no server knows. */
export const NO_TRANSACTION = null

/** The failure of both reads for a transaction of a block older than the 8,191 it can prove. */
export const TOO_OLD_WORDS = 'Error: block 26674015 is outside EIP-2935 ring buffer range (latest: 26694014, buffer size: 8191)'
