// The calls a payment makes of a token and the one contract that batches reads: ERC-20 `transfer` and `balanceOf`, the Multicall3
// `aggregate3` that asks many balances in one `eth_call`, and the check that a transfer log is the payment. Pure functions over
// bytes; whoever holds an Ethereum node makes the calls. `viem` is used in this folder only: here and in `eth-crypto.ts`, `eth-signed.ts` and `chainlink.ts`.

import { bytesToHex, decodeFunctionResult, encodeFunctionData, hexToBytes, parseAbi } from 'viem'

/**
 * Multicall3, deployed at one address on Ethereum mainnet and on Sepolia: github.com/mds1/multicall3 lists it in its deployments.
 * It is only read through, never paid, so a wrong answer from it can show a balance wrongly and move nothing.
 */
export const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11'

/** Balances asked in one batch at most, so one call cannot be made to carry an unbounded list. */
export const MAX_BATCH = 64

const erc20 = parseAbi(['function transfer(address to, uint256 amount) returns (bool)', 'function balanceOf(address owner) view returns (uint256)'])
const multicall = parseAbi(['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)'])

/** keccak-256 of `Transfer(address,address,uint256)`, the first topic of an ERC-20 transfer log. */
export const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'

const ADDRESS = /^0x[0-9a-fA-F]{40}$/
const WORD = /^0x[0-9a-fA-F]{64}$/

const asHex = (address: string): `0x${string}` => address as `0x${string}`

/** The calldata of `transfer(to, amount)`. */
export function encodeTransfer (to: string, amount: bigint): Uint8Array {
  return hexToBytes(encodeFunctionData({ abi: erc20, functionName: 'transfer', args: [asHex(to), amount] }))
}

/** The calldata of `balanceOf(owner)`. */
export function encodeBalanceOf (owner: string): Uint8Array {
  return hexToBytes(encodeFunctionData({ abi: erc20, functionName: 'balanceOf', args: [asHex(owner)] }))
}

/** The calldata that asks `token` for the balance of each of `owners` through Multicall3; null when the list is empty or too long. */
export function encodeBalancesOf (token: string, owners: readonly string[]): Uint8Array | null {
  if (owners.length === 0 || owners.length > MAX_BATCH || !ADDRESS.test(token) || !owners.every((owner) => ADDRESS.test(owner))) return null
  const calls = owners.map((owner) => ({ target: asHex(token), allowFailure: false, callData: bytesToHex(encodeBalanceOf(owner)) }))
  return hexToBytes(encodeFunctionData({ abi: multicall, functionName: 'aggregate3', args: [calls] }))
}

/** The `count` balances an `aggregate3` answered, or null when the answer is not exactly that many successful 32-byte words. */
export function decodeBalancesOf (data: Uint8Array, count: number): bigint[] | null {
  try {
    const results = decodeFunctionResult({ abi: multicall, functionName: 'aggregate3', data: bytesToHex(data) })
    if (results.length !== count) return null
    const out: bigint[] = []
    for (const result of results) {
      if (!result.success || (result.returnData.length - 2) / 2 !== 32) return null
      out.push(BigInt(result.returnData))
    }
    return out
  } catch {
    return null
  }
}

/** The recipient and amount of a `transfer` call, or null for any other calldata (a shorter, longer or different call). */
export function decodeTransfer (data: Uint8Array): { readonly to: string, readonly amount: bigint } | null {
  if (data.length !== 4 + 64 || bytesToHex(data.subarray(0, 4)) !== '0xa9059cbb') return null
  const high = data.subarray(4, 4 + 12)
  if (high.some((byte) => byte !== 0)) return null
  return { to: `0x${bytesToHex(data.subarray(4 + 12, 4 + 32)).slice(2)}`, amount: BigInt(bytesToHex(data.subarray(4 + 32))) }
}

export interface TransferLog {
  readonly address: string
  readonly topics: readonly string[]
  readonly data: Uint8Array
}

/**
 * Whether `log` is `token` moving exactly `amount` to `to`: the token's own address, the Transfer topic, the recipient as the
 * third topic and the amount as the whole of the data. A token that answers `false` without reverting still leaves a status 1
 * receipt, so this log, and not the status, says the money moved.
 */
export function isTransferTo (log: TransferLog, token: string, to: string, amount: bigint): boolean {
  if (log.address.toLowerCase() !== token.toLowerCase() || log.topics.length !== 3 || log.data.length !== 32) return false
  const [topic, , recipient] = log.topics
  if (topic?.toLowerCase() !== TRANSFER_TOPIC || recipient === undefined || !WORD.test(recipient)) return false
  if (recipient.slice(2, 26) !== '0'.repeat(24) || `0x${recipient.slice(26)}`.toLowerCase() !== to.toLowerCase()) return false
  return BigInt(bytesToHex(log.data)) === amount
}
