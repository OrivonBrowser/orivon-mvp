import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, hexToBytes, bytesToHex } from 'viem'
import type { PlannedTransaction } from '../write.js'
import { encodeFile, type BytecodeSlice } from '../file.js'
import { FILE_STORE_ABI, FILE_STORE_ADDRESS, POINTER_SALT, SINGLETON_FACTORY } from '../file-store.js'
import { filenameSlot } from '../lookup.js'
import { initcodeOf, pointerOf } from '../pointer.js'
import type { EthfsReader } from '../reader.js'

const word = (address: string): Uint8Array => hexToBytes(encodeAbiParameters([{ type: 'address' }], [address as `0x${string}`]))

/**
 * A chain that holds code and a FileStore's `files`, answering the three reads and executing the transactions a plan names the way the
 * factory and the FileStore do (ordered, a pointer must have code, a filename is written once).
 */
export class FakeChain {
  readonly codes = new Map<string, Uint8Array>()
  readonly files = new Map<string, string>()
  readonly requests: string[] = []
  inFlight = 0
  maxInFlight = 0
  /** Milliseconds each getCode takes, so a bound on concurrency can be seen. */
  codeDelay = 0

  /** A data contract made as the FileStore makes it: through the factory, at the address its content names. */
  addContent (content: Uint8Array): string {
    const pointer = pointerOf(content)
    this.codes.set(pointer, new Uint8Array([0, ...content]))
    return pointer
  }

  /** A File over `slices`, stored under `filename`; the slices are not checked, so a test can build one no honest store would. */
  addFile (filename: string, slices: readonly BytecodeSlice[], size?: number): string {
    const total = size ?? slices.reduce((sum, slice) => sum + slice.end - slice.start, 0)
    const pointer = this.addContent(encodeFile({ size: total, slices }))
    this.files.set(filename, pointer)
    return pointer
  }

  /** `content` split into the chunks the FileStore writes, as a File under `filename`. */
  addText (filename: string, content: Uint8Array, chunkBytes = 0x6000 - 1): string {
    const slices: BytecodeSlice[] = []
    for (let at = 0; at < content.length; at += chunkBytes) {
      const chunk = content.subarray(at, at + chunkBytes)
      slices.push({ pointer: this.addContent(chunk), start: 1, end: chunk.length + 1 })
    }
    return this.addFile(filename, slices, content.length)
  }

  reader (): EthfsReader {
    return {
      call: async ({ to, data }) => {
        this.requests.push('call')
        if (to.toLowerCase() !== FILE_STORE_ADDRESS) return { data: null, revert: null }
        const decoded = decodeFunctionData({ abi: FILE_STORE_ABI, data: bytesToHex(data) })
        if (decoded.functionName === 'files') {
          const pointer = this.files.get(decoded.args[0]) ?? '0x0000000000000000000000000000000000000000'
          return { data: hexToBytes(encodeFunctionResult({ abi: FILE_STORE_ABI, functionName: 'files', result: pointer as `0x${string}` })), revert: null }
        }
        return { data: null, revert: null }
      },
      getCode: async address => {
        this.requests.push(`getCode ${address}`)
        this.inFlight++
        this.maxInFlight = Math.max(this.maxInFlight, this.inFlight)
        if (this.codeDelay > 0) await new Promise(resolve => setTimeout(resolve, this.codeDelay))
        this.inFlight--
        return this.codes.get(address.toLowerCase()) ?? new Uint8Array()
      },
      getStorageAt: async (_address, slot) => {
        this.requests.push('getStorageAt')
        for (const [filename, pointer] of this.files) if (filenameSlot(filename) === slot) return word(pointer)
        return new Uint8Array(32)
      }
    }
  }

  /** Runs one planned transaction. A transaction that would revert throws. */
  execute (tx: PlannedTransaction): void {
    if (tx.to === SINGLETON_FACTORY) return this.deploy(tx.data)
    if (tx.to !== FILE_STORE_ADDRESS) throw new Error(`nothing at ${tx.to}`)
    const call = decodeFunctionData({ abi: FILE_STORE_ABI, data: bytesToHex(tx.data) })
    if (call.functionName !== 'createFileFromPointers') throw new Error(`unexpected call ${call.functionName}`)
    const [filename, pointers] = call.args
    const slices = pointers.map(pointer => {
      const code = this.codes.get(pointer.toLowerCase())
      if (code === undefined || code[0] !== 0) throw new Error(`InvalidPointer ${pointer}`)
      return { pointer: pointer.toLowerCase(), start: 1, end: code.length }
    })
    const size = slices.reduce((sum, slice) => sum + slice.end - slice.start, 0)
    if (size === 0) throw new Error('FileEmpty')
    if (this.files.has(filename)) throw new Error(`FilenameExists ${filename}`)
    const file = encodeFile({ size, slices })
    this.deploy(new Uint8Array([...hexToBytes(POINTER_SALT), ...initcodeOf(file)]), true)
    this.files.set(filename, pointerOf(file))
  }

  private deploy (data: Uint8Array, mayExist = false): void {
    const initcode = data.subarray(32)
    const pointer = pointerOf(initcode.subarray(11))
    if (bytesToHex(data.subarray(0, 32)) !== POINTER_SALT) throw new Error('another salt')
    if (!bytesToHex(initcode).startsWith('0x61') || bytesToHex(initcode.subarray(3, 11)) !== '0x80600a3d393df300') throw new Error('not the data-contract constructor')
    if (new DataView(initcode.buffer, initcode.byteOffset).getUint16(1) !== initcode.length - 10) throw new Error('the constructor lengths disagree')
    if (this.codes.has(pointer) && !mayExist) throw new Error(`already deployed ${pointer}`)
    this.codes.set(pointer, initcode.subarray(10))
  }
}
