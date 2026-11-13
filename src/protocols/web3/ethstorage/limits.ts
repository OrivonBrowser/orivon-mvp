// Every bound the EthStorage reader keeps, in one place. A request or an answer past one is an error that names it, never a silent cut.
import { MAX_PIECE_BYTES } from './blob.js'

export const ETHSTORAGE_LIMITS = Object.freeze({
  /** Milliseconds for one request to the server, its answer read in full. */
  timeoutMs: 30_000,
  /** Bytes of an answer: a hex ABI `(bytes, bool)` holding a full piece, and the JSON around it. */
  answerBytes: 2 * (96 + Math.ceil(MAX_PIECE_BYTES / 32) * 32) + 1024,
  /** Bytes of an error answer read for its words. */
  errorBytes: 1024,
  /** Pieces one file may have (about 31 MiB) and the bytes it may come to. */
  fileChunks: 256,
  fileBytes: 16 * 1_048_576,
  /** Pieces asked of the server for one file at once, and the checks that run at once. */
  chunksAtOnce: 4,
  workers: 3,
  /** Milliseconds the checker's workers stay when nothing is asked of them. */
  idleMs: 30_000
})
