// Reads one file from a FileStore through a reader: filename (or pointer) -> File -> every chunk, each held against its pointer
// before any of it is used. Nothing here trusts a node beyond which pointer a filename maps to.

import { mapBounded } from '../../../../protocols/gateways/bounded.js'
import { decodeFile, type EthfsFile } from './file.js'
import { SINGLETON_FACTORY } from './file-store.js'
import { checkFilename } from './filename.js'
import { type EthfsLimits, withLimits } from './limits.js'
import { lookupPointer, type LookupOptions } from './lookup.js'
import type { EthfsReader } from './reader.js'
import { EthfsRefused } from './refused.js'
import { checkFileShape, checkSlice, type SliceCheck, verifyFileCode } from './verify.js'

export type ReadTarget = { readonly filename: string } | { readonly pointer: string }

export interface ReadOptions extends LookupOptions {
  /** Lower-case; the Safe Singleton Factory unless a chain's deployer is different. */
  readonly deployer?: string
  /** Accept a File with slices no pointer commits to. Off, such a File is refused: its bytes would be a node's word. */
  readonly allowUnverifiable?: boolean
  readonly limits?: Partial<EthfsLimits>
  readonly signal?: AbortSignal
}

export interface FileRead {
  readonly filePointer: string
  readonly file: EthfsFile
  /** The stored text: the chunks, concatenated. The encoding it carries is `decodeStored`'s to undo. */
  readonly bytes: Uint8Array
  readonly checks: readonly SliceCheck[]
  /** Every chunk recomputed its pointer, so only the filename lookup (when there was one) rests on the node. */
  readonly verified: boolean
}

const POINTER = /^0x[0-9a-fA-F]{40}$/

async function codeAt (reader: EthfsReader, address: string, options: ReadOptions, limits: EthfsLimits): Promise<Uint8Array> {
  options.signal?.throwIfAborted()
  const code = await reader.getCode(address, options.block)
  if (!(code instanceof Uint8Array)) throw new EthfsRefused('bad-answer', `getCode for ${address} did not answer with bytes`)
  if (code.length > limits.maxChunkBytes + 1) throw new EthfsRefused('bad-answer', `${address} was given ${String(code.length)} bytes of code, more than any contract can hold`)
  return code
}

async function filePointerOf (reader: EthfsReader, target: ReadTarget, options: ReadOptions): Promise<string> {
  if ('pointer' in target) {
    if (!POINTER.test(target.pointer)) throw new EthfsRefused('bad-name', 'a pointer is 0x and 40 hexadecimal digits')
    return target.pointer.toLowerCase()
  }
  checkFilename(target.filename, withLimits(options.limits))
  options.signal?.throwIfAborted()
  const pointer = await lookupPointer(reader, target.filename, options)
  if (pointer === undefined) throw new EthfsRefused('not-found', `no file is stored under ${JSON.stringify(target.filename)}`)
  return pointer
}

export async function readEthfsFile (reader: EthfsReader, target: ReadTarget, options: ReadOptions = {}): Promise<FileRead> {
  const limits = withLimits(options.limits)
  const deployer = (options.deployer ?? SINGLETON_FACTORY).toLowerCase()
  const filePointer = await filePointerOf(reader, target, options)

  const file = decodeFile(verifyFileCode(filePointer, await codeAt(reader, filePointer, options, limits), deployer))
  checkFileShape(file, limits)

  const codes = new Map<string, Uint8Array>()
  await mapBounded([...new Set(file.slices.map(slice => slice.pointer))], limits.readConcurrency, async pointer => {
    codes.set(pointer, await codeAt(reader, pointer, options, limits))
  })

  const bytes = new Uint8Array(file.size)
  const checks: SliceCheck[] = []
  let at = 0
  for (const [index, slice] of file.slices.entries()) {
    const code = codes.get(slice.pointer) as Uint8Array
    checks.push(checkSlice(slice, code, index, deployer))
    bytes.set(code.subarray(slice.start, slice.end), at)
    at += slice.end - slice.start
  }
  const verified = checks.every(check => check === 'verified')
  if (!verified && options.allowUnverifiable !== true) {
    throw new EthfsRefused('unverifiable', 'the File has a slice that takes part of a contract, which no pointer commits to')
  }
  return { filePointer, file, bytes, checks, verified }
}
