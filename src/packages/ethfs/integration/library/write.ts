// Plans the transactions that store a file: one per chunk not yet on chain, then one that creates the File. Nothing is signed or
// sent here; `signable` of each transaction is the argument of `ETH_0_1.signTransaction`, to be signed and broadcast in order.

import { bytesToHex, encodeFunctionData, hexToBytes } from 'viem'
import { mapBounded } from '../../../../protocols/gateways/bounded.js'
import { encodeFile } from './file.js'
import { ETHFS_CHAIN_IDS, FILE_STORE_ABI, FILE_STORE_ADDRESS, POINTER_SALT, SINGLETON_FACTORY } from './file-store.js'
import { checkFilename } from './filename.js'
import { estimateChunkGas, estimateFileGas } from './gas.js'
import { type EthfsLimits, withLimits } from './limits.js'
import { lookupPointer } from './lookup.js'
import { initcodeOf, pointerOf } from './pointer.js'
import type { EthfsReader } from './reader.js'
import { EthfsRefused } from './refused.js'

export interface WriteRequest {
  readonly chainId: number
  readonly filename: string
  /** The text to store, exactly as it will read back; `encodeUpload` makes what the web uploader would store. */
  readonly content: Uint8Array
  /** Kept only in the creation event, never in storage. */
  readonly metadata?: Uint8Array
  readonly fileStore?: string
  readonly deployer?: string
  readonly block?: string
  readonly limits?: Partial<EthfsLimits>
  readonly signal?: AbortSignal
}

export interface PlannedTransaction {
  readonly step: 'chunk' | 'file'
  readonly to: string
  readonly data: Uint8Array
  readonly value: '0x0'
  readonly chainId: number
  /** What the fee is sized from. */
  readonly estimatedGas: number
  /** `estimatedGas` with a tenth added, since a transaction that runs out of gas still pays; unused gas is refunded. */
  readonly gas: number
  /** A chunk step: the data contract it deploys. The file step: the File it creates. */
  readonly pointer: string
}

/** The fields of a planned transaction that `ETH_0_1.signTransaction` accepts; the rest of the plan entry is for the person and the fee. */
export function signable (tx: PlannedTransaction): { readonly to: string, readonly data: Uint8Array, readonly value: '0x0', readonly chainId: number, readonly gas: number } {
  return { to: tx.to, data: tx.data, value: tx.value, chainId: tx.chainId, gas: tx.gas }
}

export interface WritePlan {
  readonly filename: string
  /** The pointer of the File the last step creates, known before anything is sent: `eth://` names it. */
  readonly filePointer: string
  readonly size: number
  readonly chunks: number
  /** Chunks whose pointer already has the right code: content addressing makes writing them again unnecessary. */
  readonly existingChunks: readonly string[]
  /** The filename already holds this very File: nothing to send. */
  readonly alreadyPublished: boolean
  readonly transactions: readonly PlannedTransaction[]
  readonly estimatedGas: number
}

const GAS_MARGIN_PERCENT = 10
const SALT_BYTES = 32

function planned (step: 'chunk' | 'file', to: string, data: Uint8Array, chainId: number, pointer: string, estimatedGas: number, limits: EthfsLimits): PlannedTransaction {
  if (data.length > limits.maxTransactionDataBytes) throw new EthfsRefused('too-large', `a ${step} transaction would carry ${String(data.length)} bytes, more than ${String(limits.maxTransactionDataBytes)}`)
  return { step, to, data, value: '0x0', chainId, estimatedGas, gas: Math.ceil((estimatedGas * (100 + GAS_MARGIN_PERCENT)) / 100), pointer }
}

function chunksOf (content: Uint8Array, limits: EthfsLimits): Uint8Array[] {
  const chunks: Uint8Array[] = []
  for (let at = 0; at < content.length; at += limits.maxChunkBytes) chunks.push(content.subarray(at, at + limits.maxChunkBytes))
  return chunks
}

/** The factory's calldata: the salt, then the creation code. */
function chunkCall (chunk: Uint8Array): Uint8Array {
  const initcode = initcodeOf(chunk)
  const data = new Uint8Array(SALT_BYTES + initcode.length)
  data.set(hexToBytes(POINTER_SALT))
  data.set(initcode, SALT_BYTES)
  return data
}

function equal (a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i])
}

function checkRequest (request: WriteRequest, limits: EthfsLimits): void {
  if (request.fileStore === undefined && !ETHFS_CHAIN_IDS.has(request.chainId)) throw new EthfsRefused('unsupported-chain', `chain ${String(request.chainId)} has no FileStore at the known address`)
  checkFilename(request.filename, limits)
  if (request.content.length === 0) throw new EthfsRefused('empty', 'a file cannot be empty')
  if (request.content.length > limits.maxFileBytes) throw new EthfsRefused('too-large', `${String(request.content.length)} bytes are more than ${String(limits.maxFileBytes)}`)
  if ((request.metadata?.length ?? 0) > limits.maxMetadataBytes) throw new EthfsRefused('too-large', `metadata is at most ${String(limits.maxMetadataBytes)} bytes`)
}

/** The chunks of `content`, the pointer of each, and the pointer of the File that lists them: all known before anything is sent, since a pointer commits to its bytes. */
export function describeFile (content: Uint8Array, options: { readonly deployer?: string, readonly limits?: EthfsLimits } = {}): { readonly chunks: readonly Uint8Array[], readonly pointers: readonly string[], readonly filePointer: string } {
  const limits = options.limits ?? withLimits(undefined)
  const deployer = (options.deployer ?? SINGLETON_FACTORY).toLowerCase()
  const chunks = chunksOf(content, limits)
  if (chunks.length > limits.maxSlices) throw new EthfsRefused('too-large', `${String(chunks.length)} chunks are more than the ${String(limits.maxSlices)} a File lists`)
  const pointers = chunks.map(chunk => pointerOf(chunk, deployer))
  const filePointer = pointerOf(encodeFile({
    size: content.length,
    slices: chunks.map((chunk, i) => ({ pointer: pointers[i] as string, start: 1, end: chunk.length + 1 }))
  }), deployer)
  return { chunks, pointers, filePointer }
}

export async function planWrite (reader: EthfsReader, request: WriteRequest): Promise<WritePlan> {
  const limits = withLimits(request.limits)
  checkRequest(request, limits)
  const store = (request.fileStore ?? FILE_STORE_ADDRESS).toLowerCase()
  const deployer = (request.deployer ?? SINGLETON_FACTORY).toLowerCase()

  const { chunks, pointers, filePointer } = describeFile(request.content, { deployer, limits })
  const contentOf = new Map(pointers.map((pointer, i) => [pointer, chunks[i] as Uint8Array]))
  const distinct = [...contentOf.keys()]
  const summary = { filename: request.filename, filePointer, size: request.content.length, chunks: chunks.length }

  request.signal?.throwIfAborted()
  const taken = await lookupPointer(reader, request.filename, { fileStore: store, block: request.block })
  if (taken !== undefined) {
    if (taken !== filePointer) throw new EthfsRefused('taken', `${JSON.stringify(request.filename)} already holds another file (${taken})`)
    return { ...summary, existingChunks: distinct, alreadyPublished: true, transactions: [], estimatedGas: 0 }
  }

  const present = await mapBounded(distinct, limits.readConcurrency, async pointer => {
    request.signal?.throwIfAborted()
    const code = await reader.getCode(pointer, request.block)
    if (code.length === 0) return false
    const expected = contentOf.get(pointer) as Uint8Array
    if (code.length !== expected.length + 1 || code[0] !== 0 || !equal(code.subarray(1), expected)) {
      throw new EthfsRefused('mismatch', `${pointer} holds code other than the chunk it is the address of`)
    }
    return true
  })

  const transactions: PlannedTransaction[] = []
  for (const [i, pointer] of distinct.entries()) {
    if (present[i] === true) continue
    const bytes = chunkCall(contentOf.get(pointer) as Uint8Array)
    transactions.push(planned('chunk', deployer, bytes, request.chainId, pointer, estimateChunkGas(bytes), limits))
  }
  const metadata = request.metadata !== undefined && request.metadata.length > 0 ? bytesToHex(request.metadata) : undefined
  const names = pointers as `0x${string}`[]
  const fileData = hexToBytes(metadata === undefined
    ? encodeFunctionData({ abi: FILE_STORE_ABI, functionName: 'createFileFromPointers', args: [request.filename, names] })
    : encodeFunctionData({ abi: FILE_STORE_ABI, functionName: 'createFileFromPointers', args: [request.filename, names, metadata] }))
  transactions.push(planned('file', store, fileData, request.chainId, filePointer, estimateFileGas(fileData, pointers.length, distinct.length, { filenameBytes: new TextEncoder().encode(request.filename).length, metadataBytes: request.metadata?.length ?? 0 }), limits))

  return {
    ...summary,
    existingChunks: distinct.filter((_, i) => present[i]),
    alreadyPublished: false,
    transactions,
    estimatedGas: transactions.reduce((sum, tx) => sum + tx.estimatedGas, 0)
  }
}
