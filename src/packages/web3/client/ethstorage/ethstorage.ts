// The `EthStorage` a client reads files with, put together from what a page hands it: whether EthStorage files are on, the `fetch` that sends a
// request to EthStorage's server, and a way to start the workers that make a piece's hash. A piece is asked of the server, never larger than a
// piece can be, hashed off the page's thread, and returned only when its versioned hash starts with the 24 bytes Ethereum holds for it.
import { MAX_PIECE_BYTES } from './blob.js'
import { createChecker } from './checker.js'
import type { WorkerLike } from './checker.js'
import { checkHash } from './commit.js'
import { EthStorageError } from './errors.js'
import type { EthStorage } from './files.js'
import { createPieceSource } from './pieces.js'
import type { PieceSourceOptions } from './pieces.js'

export interface EthStorageParts {
  /** Whether EthStorage files are on now; asked at each file. */
  readonly enabled: () => boolean
  readonly fetch: PieceSourceOptions['fetch']
  readonly makeWorker: () => WorkerLike
  readonly rpc?: string
  readonly limits?: PieceSourceOptions['limits']
}

export interface CheckedEthStorage extends EthStorage {
  /** Ends the workers and rejects what is waiting for one. */
  readonly close: () => void
}

export function createEthStorage (parts: EthStorageParts): CheckedEthStorage {
  const source = createPieceSource({ fetch: parts.fetch, ...(parts.rpc === undefined ? {} : { rpc: parts.rpc }), ...(parts.limits === undefined ? {} : { limits: parts.limits }) })
  const checker = createChecker({ makeWorker: parts.makeWorker })
  return {
    enabled: parts.enabled,
    piece: async (request, signal) => {
      const piece = await source(request.address, request.name, request.chunk, signal)
      if (piece.length > MAX_PIECE_BYTES) throw new EthStorageError('tooLarge', { what: 'piece', limit: MAX_PIECE_BYTES })
      return checkHash(piece, await checker.pieceHash(piece, signal), request.held)
    },
    close: checker.close
  }
}
