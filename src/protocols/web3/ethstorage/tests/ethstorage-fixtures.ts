// What the specs that read a file from EthStorage share: pieces made of known bytes, the hash Ethereum would hold for each under a committer that
// is quick (the real one is the KZG commitment, which has its own specs), a server that answers `readChunk` from a table, and the setups.
import { createHash } from 'node:crypto'
import { encode } from '../../abi.js'
import { toHex } from '../../bytes.js'
import { createWeb3Client } from '../../client.js'
import type { Web3Client } from '../../client.js'
import { fakeChain, fakeNames } from '../../tests/chain.test-helpers.js'
import type { FakeChain } from '../../tests/chain.test-helpers.js'
import { checkedPiece, pieceHash } from '../commit.js'
import type { Committer } from '../commit.js'
import type { EthStorage, PieceRequest } from '../files.js'
import { createPieceSource } from '../pieces.js'
import type { Fetch } from '../pieces.js'
import { flatDirectory } from './flat-directory.js'
import type { BlobFile } from './flat-directory.js'

export const STORE = '0x3333333333333333333333333333333333333333'

/** A commitment that depends on every byte of the blob and costs nothing. */
export const quickCommit: Committer = (blob) => Uint8Array.of(...createHash('sha384').update(blob).digest())

/** `length` bytes that differ from each other, from a seed. */
export const bytesOf = (length: number, seed = 1): Uint8Array => Uint8Array.from({ length }, (_, index) => (index * 31 + seed * 7 + (index >> 8)) & 255)

/** The 24 bytes Ethereum would hold for a piece under the quick committer. */
export const heldFor = (piece: Uint8Array): Uint8Array => pieceHash(piece, quickCommit).subarray(0, 24)

export interface Stored {
  readonly pieces: readonly Uint8Array[]
  readonly file: BlobFile
}

/** A file kept as these pieces: the directory's record of it. */
export function stored (pieces: readonly Uint8Array[], extra: Partial<BlobFile> = {}): Stored {
  return { pieces, file: { size: pieces.reduce((sum, piece) => sum + piece.length, 0), held: pieces.map(heldFor), ...extra } }
}

/** The ABI answer EthStorage's server gives for a piece, as `readChunk` returns it. */
export const readChunkAnswer = (piece: Uint8Array, exist = true): string => `0x${toHex(encode(['bytes', 'bool'], [piece, exist]))}`

export const rpcResult = (result: string): string => JSON.stringify({ jsonrpc: '2.0', id: 1, result })

export interface Asked { readonly name: string, readonly chunk: number, readonly to: string }

/** A `fetch` that answers EthStorage's JSON-RPC from the pieces of each file, and records what it was asked. */
export function serverOf (files: Readonly<Record<string, readonly Uint8Array[]>>, asked: Asked[] = []): Fetch {
  return (_url, init) => {
    const call = (JSON.parse(String(init.body)) as { params: [{ to: string, data: string }] }).params[0]
    const args = call.data.slice(10)
    // readChunk(bytes name, uint256 chunk): two head words, then the name's length and its bytes.
    const chunk = Number(BigInt(`0x${args.slice(64, 128)}`))
    const length = Number(BigInt(`0x${args.slice(128, 192)}`))
    const name = Buffer.from(args.slice(192, 192 + length * 2), 'hex').toString()
    asked.push({ name, chunk, to: call.to })
    const piece = files[name]?.[chunk]
    return Promise.resolve(new Response(rpcResult(readChunkAnswer(piece ?? new Uint8Array(0), piece !== undefined)), { status: 200 }))
  }
}

/** An EthStorage that is on, asks `send` for each piece and checks it with the quick committer against what Ethereum held. */
export function ethstorageOver (send: Fetch, options: { readonly on?: boolean, readonly commit?: Committer } = {}): EthStorage & { readonly requests: PieceRequest[] } {
  const requests: PieceRequest[] = []
  return {
    requests,
    enabled: () => options.on !== false,
    piece: async (request, signal) => {
      requests.push(request)
      const piece = await createPieceSource({ fetch: send })(request.address, request.name, request.chunk, signal)
      return checkedPiece(piece, request.held, options.commit ?? quickCommit)
    }
  }
}

export interface Setup {
  readonly chain: FakeChain
  readonly client: Web3Client
  readonly seen: string[]
}

/** A client over a chain with one FlatDirectory at `STORE`. */
export function setupFiles (files: Readonly<Record<string, Stored>>, ethstorage: EthStorage | undefined, directory: { readonly defaultFile?: string, readonly noBatch?: boolean, readonly graceMs?: number } = {}): Setup {
  const seen: string[] = []
  const { graceMs, ...kept } = directory
  const chain = fakeChain({ contracts: { [STORE]: flatDirectory({ files: Object.fromEntries(Object.entries(files).map(([name, one]) => [name, one.file])), ...kept }, seen) } })
  return { chain, seen, client: createWeb3Client({ chain, names: fakeNames({}), ...(ethstorage === undefined ? {} : { ethstorage }), ...(graceMs === undefined ? {} : { graceMs }) }) }
}
