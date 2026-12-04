// The widest range of blocks one `eth_getLogs` of an Ethereum server may name, which the answer of the light client that refuses a wider range as `limit` and the reader that
// pages old history in windows of that size both go by: one number, so a reader that narrows its window on `limit` is never asked for more than it was told is answered.
// Pure: no I/O.

/** Under the 10,000 blocks the widest of the servers answers. */
export const SERVER_LOG_BLOCKS = 9_000
