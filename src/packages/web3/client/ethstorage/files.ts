// A file kept in EthStorage blob storage, read the way a FlatDirectory (ERC-5018) keeps it. Ethereum holds only the file's size, its number of
// pieces and the first 24 bytes of the hash of each piece; the bytes live in EthStorage, which an Ethereum node cannot read, so the directory's
// own manual-mode read reverts with `DecentralizedKV_GetMustBeCalledOnESNode()`. That revert, a directory that says the file is in blob mode,
// and an `EthStorage` that is on, are what it takes to read the pieces from the server, each checked against the hash Ethereum holds for it.
// Ethereum is read through the client's own pinned `Reader`, so the hashes are those of the block the whole page load reads.
import { AbiError, encodeCall } from '../abi.js'
import { decode } from '../abi-decode.js'
import { concat, strictText, toHex } from '../bytes.js'
import { Web3Error } from '../errors.js'
import type { Reader } from '../reader.js'
import { MAX_PIECE_BYTES } from './blob.js'
import { EthStorageError } from './errors.js'
import { ETHSTORAGE_LIMITS } from './limits.js'

/** What a blob-mode read says on a node that is not EthStorage's: the first four bytes of the revert. */
export const BLOB_REVERT = 'fbb51e04'

/** FlatDirectory's `getStorageMode`: 1 is calldata, 2 is blob. */
const STORAGE_BLOB = 2

/** The hashes of this many pieces are asked in one call; a directory that refuses the batch is asked piece by piece, this many at once. */
const HASH_GROUP = 8

/** One piece of a file, with the 24 bytes Ethereum holds for it. */
export interface PieceRequest {
  readonly address: string
  /** The file name's bytes, whatever they are. */
  readonly name: Uint8Array
  readonly chunk: number
  readonly held: Uint8Array
}

/** What the integration gives the client to read EthStorage files with. */
export interface EthStorage {
  /** Whether EthStorage files are on now. Read at each file, so a change takes effect on the next page. */
  readonly enabled: () => boolean
  /** The bytes of one piece, already checked against `held`. Rejects with an `EthStorageError`, or an `AbortError` when `signal` fires. */
  readonly piece: (request: PieceRequest, signal: AbortSignal) => Promise<Uint8Array>
}

/** What Ethereum says about a file. */
export interface FileInfo {
  readonly address: string
  /** The file name as text for display: hex when the bytes are not UTF-8. */
  readonly name: string
  readonly nameBytes: Uint8Array
  readonly size: number
  readonly chunks: number
}

export const isBlobRevert = (revert: Uint8Array): boolean => toHex(revert.subarray(0, 4)) === BLOB_REVERT

/** One view call on the directory; null when it reverts or answers something else, because the contract may not be a FlatDirectory. */
async function tryRead (reader: Reader, address: string, signature: string, args: readonly unknown[], outputs: readonly string[]): Promise<unknown[] | null> {
  const answer = await reader.call(address, encodeCall(signature, args))
  if (!('data' in answer)) return null
  try {
    return [...decode(outputs, answer.data)]
  } catch (error) {
    if (error instanceof AbiError) return null
    throw error
  }
}

function count (value: unknown): number {
  const number = Number(value)
  if (!Number.isSafeInteger(number)) throw new Web3Error('bad-answer', { reason: 'ethstorage-size', step: 'ethstorage' })
  return number
}

const nameTooLong = (): Web3Error => new Web3Error('too-large', { what: 'name', limit: ETHSTORAGE_LIMITS.nameBytes })

/** The name a FlatDirectory looks the request up under: the calldata without its leading slash, and `defaultFile` after it when it ends in one. The path is already at most `LIMITS.pathChars`, so only `defaultFile` can make a name past `nameBytes`, and that is refused before any call that carries the name. */
async function fileNameOf (reader: Reader, address: string, calldata: Uint8Array): Promise<Uint8Array | null> {
  if (calldata[0] !== 0x2f) return null
  const name = calldata.slice(1)
  if (calldata[calldata.length - 1] !== 0x2f) return name
  const fallback = await tryRead(reader, address, 'defaultFile()', [], ['bytes'])
  if (fallback === null) return null
  const whole = concat(name, fallback[0] as Uint8Array)
  if (whole.length > ETHSTORAGE_LIMITS.nameBytes) throw nameTooLong()
  return whole
}

/** The file a manual-mode request names, when the directory keeps it in blob storage; null when the contract is not a FlatDirectory or the file is not in blob mode. */
export async function describeBlobFile (reader: Reader, address: string, calldata: Uint8Array): Promise<FileInfo | null> {
  const nameBytes = await fileNameOf(reader, address, calldata)
  if (nameBytes === null) return null
  const mode = await tryRead(reader, address, 'getStorageMode(bytes)', [nameBytes], ['uint8'])
  if (mode === null || mode[0] !== BigInt(STORAGE_BLOB)) return null
  const size = await tryRead(reader, address, 'size(bytes)', [nameBytes], ['uint256', 'uint256'])
  if (size === null) return null
  return { address, name: strictText(nameBytes) ?? toHex(nameBytes), nameBytes, size: count(size[0]), chunks: count(size[1]) }
}

/** The first 24 bytes of the hash of each of the `wanted` pieces of a file: one batch call, or `getChunkHash` for each when the directory refuses the batch. */
async function readChunkHashes (reader: Reader, info: FileInfo): Promise<Uint8Array[]> {
  const ids = Array.from({ length: info.chunks }, (_, index) => index)
  const batch = await tryRead(reader, info.address, 'getChunkHashesBatch((bytes,uint256[])[])', [[[info.nameBytes, ids]]], ['bytes32[]'])
  const hashes = batch?.[0] as Uint8Array[] | undefined
  if (hashes !== undefined && hashes.length === info.chunks) return hashes.map((hash) => hash.slice(0, 24))
  const found: Uint8Array[] = []
  let next = 0
  let stopped = false
  const worker = async (): Promise<void> => {
    try {
      while (!stopped && next < info.chunks) {
        const id = next++
        const one = await tryRead(reader, info.address, 'getChunkHash(bytes,uint256)', [info.nameBytes, id], ['bytes32'])
        if (one === null) throw new Web3Error('bad-answer', { reason: 'ethstorage-hash', step: 'ethstorage', address: info.address })
        found[id] = (one[0] as Uint8Array).slice(0, 24)
      }
    } catch (error) {
      stopped = true
      throw error
    }
  }
  await Promise.all(Array.from({ length: Math.min(HASH_GROUP, info.chunks) }, worker))
  return found
}

/** The reasons a piece is `unavailable` for that are the browser's, not the server's: the check could not run, its checker was closed, or too many pieces wait for it. */
const BROWSER_SIDE: ReadonlySet<string> = new Set(['checker', 'closed', 'busy'])

/** What a failure of a piece means to a page: a bad answer, too much, or EthStorage's server not answering. */
function webErrorOf (error: unknown, chunk: number): Web3Error {
  if (error instanceof Web3Error) return error
  if (!(error instanceof EthStorageError)) return new Web3Error('bad-answer', { reason: 'ethstorage-piece', step: 'ethstorage', chunk }, error)
  switch (error.code) {
    case 'off':
      return new Web3Error('ethstorage-off', {}, error)
    case 'mismatch':
      return new Web3Error('bad-answer', { reason: 'ethstorage-mismatch', step: 'ethstorage', chunk }, error)
    case 'tooLarge':
      return new Web3Error('too-large', { what: 'piece' }, error)
    case 'timeout':
    case 'unavailable':
      return new Web3Error('ethstorage-unavailable', { chunk, ...(typeof error.facts['status'] === 'number' ? { status: error.facts['status'] } : {}), ...(BROWSER_SIDE.has(String(error.facts['reason'])) ? { reason: error.facts['reason'] } : {}) }, error)
  }
}

/**
 * The file's bytes, piece by piece, each checked against the hash Ethereum holds for it. The assembled length must be the size Ethereum reports.
 * The pieces of one file share an `AbortController`: the first that fails, and the mount's own signal, abort it, and a piece in flight stops with it.
 * The pieces are added up as they arrive: the one that takes them past the size ends the file, so what is fetched and held is the size and the pieces in
 * flight, whatever the directory says of its pieces, and a size its pieces cannot hold is refused before any is asked for.
 * `Web3Error('ethstorage-off')` when EthStorage files are not on, with what Ethereum says about the file and no request to any server.
 */
export async function readBlobFile (reader: Reader, info: FileInfo, ethstorage: EthStorage | undefined, signal: AbortSignal | undefined): Promise<Uint8Array> {
  if (ethstorage === undefined || !ethstorage.enabled()) throw new Web3Error('ethstorage-off', { address: info.address, name: info.name, size: info.size, chunks: info.chunks })
  if (info.chunks > ETHSTORAGE_LIMITS.fileChunks) throw new Web3Error('too-large', { what: 'chunks', limit: ETHSTORAGE_LIMITS.fileChunks })
  if (info.size > ETHSTORAGE_LIMITS.fileBytes) throw new Web3Error('too-large', { what: 'total', limit: ETHSTORAGE_LIMITS.fileBytes })
  if (info.size > info.chunks * MAX_PIECE_BYTES) throw new Web3Error('bad-answer', { reason: 'ethstorage-size', step: 'ethstorage', expected: info.size, most: info.chunks * MAX_PIECE_BYTES })
  const hashes = await readChunkHashes(reader, info)
  const file = new AbortController()
  const cancel = (): void => { file.abort() }
  if (signal?.aborted === true) throw new Web3Error('aborted')
  signal?.addEventListener('abort', cancel, { once: true })
  const parts: Uint8Array[] = []
  let next = 0
  let received = 0
  const worker = async (): Promise<void> => {
    try {
      while (next < info.chunks) {
        if (file.signal.aborted) throw new Web3Error('aborted')
        const chunk = next++
        const held = hashes[chunk]
        if (held === undefined) throw new Web3Error('bad-answer', { reason: 'ethstorage-hash', step: 'ethstorage', chunk })
        let piece: Uint8Array
        try {
          piece = await ethstorage.piece({ address: info.address, name: info.nameBytes, chunk, held }, file.signal)
        } catch (error) {
          if (file.signal.aborted) throw new Web3Error('aborted')
          throw webErrorOf(error, chunk)
        }
        received += piece.length
        if (received > info.size) throw new Web3Error('bad-answer', { reason: 'ethstorage-size', step: 'ethstorage', expected: info.size, got: received })
        parts[chunk] = piece
      }
    } catch (error) {
      file.abort()
      throw error
    }
  }
  try {
    const started = await Promise.allSettled(Array.from({ length: Math.min(ETHSTORAGE_LIMITS.chunksAtOnce, info.chunks) }, worker))
    // The first real failure is the file's: the others only stopped because it aborted the rest.
    const failures = started.flatMap((outcome) => outcome.status === 'rejected' ? [outcome.reason as unknown] : [])
    const failure = failures.find((error) => !(error instanceof Web3Error && error.code === 'aborted')) ?? failures[0]
    if (failure !== undefined) throw failure
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
  const body = concat(...parts)
  if (body.length !== info.size) throw new Web3Error('bad-answer', { reason: 'ethstorage-size', step: 'ethstorage', expected: info.size, got: body.length })
  return body
}
