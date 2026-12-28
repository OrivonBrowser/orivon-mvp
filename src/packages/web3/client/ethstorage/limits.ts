// Every bound the EthStorage reader keeps, in one place. A request or an answer past one is an error that names it, never a silent cut.
import { MAX_PIECE_BYTES } from './blob.js'

export const ETHSTORAGE_LIMITS = Object.freeze({
  /** Milliseconds for one request to the server, its answer read in full. */
  timeoutMs: 30_000,
  /** Bytes of an answer: a hex ABI `(bytes, bool)` holding a full piece, and the JSON around it. */
  answerBytes: 2 * (96 + Math.ceil(MAX_PIECE_BYTES / 32) * 32) + 1024,
  /** Bytes of an error answer read for its words. */
  errorBytes: 1024,
  /**
   * Pieces one file may have and the bytes it may come to. `fileBytes` bounds the size Ethereum gives and the bytes fetched: the pieces are added up as
   * they arrive and the file ends at the one that passes the size, so no more than the size and the few pieces in flight are ever held, whatever
   * the directory says of its pieces. `fileChunks` alone would allow 256 full pieces, about 31 MiB.
   */
  fileChunks: 256,
  fileBytes: 16 * 1_048_576,
  /** Bytes of a file's name: a path is at most `LIMITS.pathChars` (1024) and the name is sent with every piece asked, so a `defaultFile` that makes it longer is refused. */
  nameBytes: 1024,
  /** Pieces asked of the server for one file at once, and the checks that run at once. */
  chunksAtOnce: 4,
  workers: 3,
  /**
   * Pieces fetched and waiting for a worker, in all the files of a row. A row has at most eight calls in flight (`CALLS_AT_ONCE`), each asking at most
   * `chunksAtOnce` pieces, so 32 is the most that honest reads wait; twice that leaves room for the pieces of a call that was just cancelled. Past it a
   * piece is refused as busy at once, so one page cannot keep every other tab's pieces waiting behind a long queue of its own.
   */
  queued: 64,
  /** Milliseconds the checker's workers stay when nothing is asked of them. */
  idleMs: 30_000
})
