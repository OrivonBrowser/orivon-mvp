// A fake QuoterV2 behind Multicall3 for the tests of the facilitator and of its executor: it decodes the batch the way the chain would and answers each quote from the pools a test sets.
import { bytesToHex, decodeFunctionData, encodeAbiParameters, encodeFunctionResult, hexToBytes, parseAbi } from 'viem'
import { expect } from 'vitest'
import type { UniswapDeps } from '../uniswap.js'

const quoterAbi = parseAbi([
  'function quoteExactOutputSingle((address tokenIn, address tokenOut, uint256 amount, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountIn, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
  'function quoteExactOutput(bytes path, uint256 amountOut) returns (uint256 amountIn, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList, uint256 gasEstimate)'
])
const multicallAbi = parseAbi(['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)'])

/** What a pool answers: the price of the quote for a single pool (`single:<in>:<out>:<fee>`) or a path (`path:<hex>`), or nothing where it has no pool. */
export type Pools = (key: string) => bigint | undefined

export interface Asked { readonly to: string, readonly targets: string[], readonly keys: string[] }

export function node (pools: Pools, asked: Asked[] = []): UniswapDeps['call'] {
  return async (to, data) => {
    const batch = decodeFunctionData({ abi: multicallAbi, data: bytesToHex(data) }).args[0] as readonly { target: string, allowFailure: boolean, callData: `0x${string}` }[]
    const keys: string[] = []
    const results = batch.map((entry) => {
      expect(entry.allowFailure, 'one pool without a quote must not stop the others').toBe(true)
      const call = decodeFunctionData({ abi: quoterAbi, data: entry.callData })
      let key: string
      if (call.functionName === 'quoteExactOutputSingle') {
        const params = call.args[0]
        key = `single:${params.tokenIn.toLowerCase()}:${params.tokenOut.toLowerCase()}:${String(params.fee)}`
      } else {
        key = `path:${call.args[0]}`
      }
      keys.push(key)
      const price = pools(key)
      return price === undefined ? { success: false, returnData: '0x' as const } : { success: true, returnData: encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }], [price, 0n, 0n, 0n]) }
    })
    asked.push({ to, targets: batch.map((entry) => entry.target), keys })
    return hexToBytes(encodeFunctionResult({ abi: multicallAbi, functionName: 'aggregate3', result: results }))
  }
}


export const single = (tokenIn: string, tokenOut: string, fee: number): string => `single:${tokenIn.toLowerCase()}:${tokenOut.toLowerCase()}:${String(fee)}`
