// filename -> the pointer of its File: the one step of a read that is a node's word (or a proof's), not the bytes' own.

import { bytesToHex, encodeFunctionData, hexToBytes, keccak256, stringToBytes } from 'viem'
import { FILE_STORE_ABI, FILE_STORE_ADDRESS } from './file-store.js'
import type { EthfsReader } from './reader.js'
import { EthfsRefused } from './refused.js'

const WORD = 32
const ADDRESS_BYTES = 20
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'

/** `files` is the contract's only storage variable, so a filename's pointer sits at keccak256(filename ++ slot 0). */
export function filenameSlot (filename: string): string {
  const name = stringToBytes(filename)
  const key = new Uint8Array(name.length + WORD)
  key.set(name)
  return keccak256(key)
}

function addressOfWord (word: Uint8Array | null, what: string): string {
  if (!(word instanceof Uint8Array) || word.length !== WORD) throw new EthfsRefused('bad-answer', `${what} did not answer with one 32-byte word`)
  for (let i = 0; i < WORD - ADDRESS_BYTES; i++) if (word[i] !== 0) throw new EthfsRefused('bad-answer', `${what} answered a word that is not an address`)
  return bytesToHex(word.subarray(WORD - ADDRESS_BYTES))
}

export interface LookupOptions {
  readonly fileStore?: string
  readonly block?: string | undefined
  /** `call` asks the contract's `files(filename)`; `storage` reads the mapping's slot, which runs no contract code. */
  readonly via?: 'call' | 'storage'
}

/** The pointer of the File stored under `filename`, or `undefined` when nothing is. */
export async function lookupPointer (reader: EthfsReader, filename: string, options: LookupOptions = {}): Promise<string | undefined> {
  const store = options.fileStore ?? FILE_STORE_ADDRESS
  let pointer: string
  if (options.via === 'storage') {
    pointer = addressOfWord(await reader.getStorageAt(store, filenameSlot(filename), options.block), 'getStorageAt')
  } else {
    const data = encodeFunctionData({ abi: FILE_STORE_ABI, functionName: 'files', args: [filename] })
    const answer = await reader.call({ to: store, data: hexToBytes(data) }, options.block)
    pointer = addressOfWord(answer.data, 'call')
  }
  return pointer === ZERO_ADDRESS ? undefined : pointer
}
