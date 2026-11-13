// Every bound the web3 client keeps, in one place. A bound is checked before the work it limits; an answer past one is a
// `too-large` or `invalid-url` error that names it, never a silent cut.

export const MIB = 1_048_576

export const LIMITS = Object.freeze({
  /** Characters in a web3:// URL, such as the one a next-chunk header carries. */
  urlLength: 65_536,
  /** The written part of an address after the scheme: a name of at most 253 characters, a colon and a chain. */
  writtenChars: 270,
  /** The path and the query a read is asked for. */
  pathChars: 1024,
  queryChars: 2048,
  /** Bytes of calldata one call may carry. */
  calldataBytes: 131_072,
  /** Bytes one call may return. */
  returnBytes: MIB,
  /** Bytes one read may hand back. */
  readBytes: MIB,
  /** Chunks a body may follow (ERC-7617), the first included. */
  chunks: 512,
  /** Bytes of a body that arrives in chunks: it has no length until its last chunk, so the host holds it whole. */
  chunkedBytes: 16 * MIB,
  /** Members, counted over the whole text, in a `returns=` attribute. */
  returnsMembers: 256,
  /** The headers an answer may carry once the client's own are taken out, and the size of each. */
  headers: 32,
  headerNameChars: 64,
  headerValueChars: 1024,
  /** Encodings listed in one Content-Encoding value. */
  encodings: 4,
  /** The text of a `returns=` answer: JSON writes a return of the widest integers in about 2.2 times its bytes, and one of control characters in 6 times, which is refused. */
  jsonBytes: 3 * MIB,
  /** What one mount keeps: answers and the bytes in them, the contracts a body's chunks name, and the chunk bodies held for the next read. */
  cacheEntries: 64,
  cacheBytes: 8 * MIB,
  windowBytes: 2 * MIB,
  /** What an entry of those caches costs besides its value and its key, for the objects around it: about 1.5 KiB measured, 1 KiB counted. */
  entryBytes: 1024,
  /** What all the mounts of a client keep together, the one used longest ago going first: eight full mounts or four of the largest EthStorage files, a small share of a page's memory. */
  keptBytes: 64 * MIB
})
