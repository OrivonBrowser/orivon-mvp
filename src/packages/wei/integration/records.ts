// What a `.wei` name holds, read from the Wei Name Service contract (NameNFT, immutable, no proxy): its contenthash (ENSIP-7 bytes) and the text records
// `NAMES_0_1` lists, in one call through Multicall3, so every record is of one block and a read that fails leaves no partial answer. The contract answers empty
// for a name nobody holds, one that expired and a stale sub-name alike.

import { decodeFunctionResult, encodeFunctionData, hexToBytes, parseAbi } from 'viem'
import type { Address, Hex } from 'viem'
import { namehash } from 'viem/ens'
import { RECORD_KEYS, TEXT_RECORD_TYPES } from '../../../protocols/resolution/record-keys.js'
import type { TextRecordType } from '../../../protocols/resolution/record-keys.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import type { AnsweredBy, NameRecord } from '../../../protocols/resolution/records.js'
import { readContenthash, readText } from '../../../standards/record-reading.js'

export const WEI_CONTRACT: Address = '0x0000000000696760e15f265e828db644a0c242eb'
export const MULTICALL3: Address = '0xca11bde05977b3631167028862be2a173976ca11'

/** A link is shown and never listed by `NAMES_0_1`, so it is not read. */
export const READ_TYPES: readonly TextRecordType[] = TEXT_RECORD_TYPES.filter((type) => type !== 'link')

const weiAbi = parseAbi([
  'function contenthash(bytes32 node) view returns (bytes)',
  'function text(bytes32 node, string key) view returns (string)'
])
const multicallAbi = parseAbi(['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)'])

/** The one call that reads every record of `name`: any failure inside it reverts the whole. */
export function recordsCall (name: string): { readonly to: Address, readonly data: Hex } {
  const node = namehash(name)
  const calls = [
    encodeFunctionData({ abi: weiAbi, functionName: 'contenthash', args: [node] }),
    ...READ_TYPES.map((type) => encodeFunctionData({ abi: weiAbi, functionName: 'text', args: [node, RECORD_KEYS[type]] }))
  ].map((callData) => ({ target: WEI_CONTRACT, allowFailure: false, callData }))
  return { to: MULTICALL3, data: encodeFunctionData({ abi: multicallAbi, functionName: 'aggregate3', args: [calls] }) }
}

/** The records in the reply to `recordsCall`, read at `block` by `answeredBy`; a reply that is not one answer for each read throws `unavailable`. */
export function recordsIn (reply: Hex, block: number, answeredBy: AnsweredBy): NameRecord[] {
  const provenance = { via: 'chain', block, offchain: false, answeredBy } as const
  const records: NameRecord[] = []
  try {
    const answers = decodeFunctionResult({ abi: multicallAbi, functionName: 'aggregate3', data: reply })
    if (answers.length !== READ_TYPES.length + 1) throw new Error('another number of answers')
    const [first, ...texts] = answers
    const hash = decodeFunctionResult({ abi: weiAbi, functionName: 'contenthash', data: first!.returnData })
    const pointer = readContenthash(hexToBytes(hash))
    if (pointer !== undefined) records.push({ type: 'contenthash', pointer, provenance })
    READ_TYPES.forEach((type, index) => {
      const value = decodeFunctionResult({ abi: weiAbi, functionName: 'text', data: texts[index]!.returnData })
      const read = value === '' ? undefined : readText(type, value)
      if (read !== undefined) records.push({ type, key: RECORD_KEYS[type], pointer: read, provenance })
    })
  } catch {
    throw new ResolutionError('unavailable', 'the Wei Name Service contract answered something Orivon cannot read')
  }
  return records
}
