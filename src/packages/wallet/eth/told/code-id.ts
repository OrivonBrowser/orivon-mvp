// The `evmcode:` identifier of the contract a subject names, for the providers that file a per-person copy under its code. Only a proven answer names a copy: the node checks the code
// and then the ERC-1967 implementation and beacon slots at the block the code was read at; an answer from any node that cannot prove reads as none. A beacon proxy's logic is another
// contract's, which its code does not name, so it has no identifier.
import { openChain } from './chain.js'
import type { ChainCall, ProvenAnswer } from './chain.js'
import { codeShapeHash } from './code-shape.js'
import { ERC1967_BEACON_SLOT, ERC1967_IMPLEMENTATION_SLOT } from './code-walk.js'
import { contractOfSubject, evmcodeFor } from './evmcode.js'

/** The whole read, code and slots, must end before a confirmation's wait does, so that a bucket can still be asked. */
export const COPY_READ_MS = 1_200

const WORD_BYTES = 32

/** The slot word as the 32 bytes `evmcodeFor` takes: a node may leave a word's leading zeros out. Too long a word stays as it is, to be refused. */
function wordOf (value: Uint8Array): Uint8Array {
  if (value.length >= WORD_BYTES) return value
  const word = new Uint8Array(WORD_BYTES)
  word.set(value, WORD_BYTES - value.length)
  return word
}

const isBlock = (block: number | undefined): block is number => block !== undefined && Number.isSafeInteger(block) && block >= 0

const proven = (answer: ProvenAnswer | undefined): answer is ProvenAnswer & { readonly value: Uint8Array, readonly block: number } =>
  answer !== undefined && answer.proven === true && answer.value instanceof Uint8Array && isBlock(answer.block)

/** Never throws. Null for a subject that is no contract of a chain the browser reads, and for any answer that is not proven. */
export async function codeId (call: ChainCall, subject: unknown, deadlineMs: number = COPY_READ_MS): Promise<string | null> {
  const contract = contractOfSubject(subject)
  if (contract === undefined) return null
  const reading = openChain(call, contract.chainId, deadlineMs, 'only')
  try {
    const code = await reading.ask('getCode', [contract.address, 'latest'])
    if (!proven(code)) return null
    const shape = codeShapeHash(code.value)
    if (shape === undefined) return null
    const at = `0x${code.block.toString(16)}`
    const [slot, beacon] = await Promise.all([ERC1967_IMPLEMENTATION_SLOT, ERC1967_BEACON_SLOT].map(async (key) => await reading.ask('getStorageAt', [contract.address, key, at])))
    if (!proven(slot) || slot.block !== code.block || !proven(beacon) || beacon.block !== code.block || beacon.value.some((byte) => byte !== 0)) return null
    return evmcodeFor(contract.chainId, shape, wordOf(slot.value)) ?? null
  } finally {
    reading.close()
  }
}
