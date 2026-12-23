// The calls a swap through Uniswap makes: QuoterV2 prices (batched through Multicall3 so one read asks for every route), the Universal Router's
// `execute`, and the two approvals an ERC-20 input needs (the token's own for Permit2, and Permit2's for the router). Pure functions over bytes;
// whoever holds an Ethereum node makes the calls. `viem` is used in this folder only. The decoder reads what these write with its own
// parser (`decoders/universal-router-parse.ts`), and a test holds the two to each other.

import { bytesToHex, decodeAbiParameters, decodeFunctionResult, encodeAbiParameters, encodeFunctionData, hexToBytes, parseAbi } from 'viem'

/** Routes priced in one batch at most. */
export const MAX_QUOTES = 16

const quoter = parseAbi([
  'function quoteExactOutputSingle((address tokenIn, address tokenOut, uint256 amount, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountIn, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
  'function quoteExactOutput(bytes path, uint256 amountOut) returns (uint256 amountIn, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList, uint256 gasEstimate)'
])
const multicall = parseAbi(['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)'])
const router = parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline) payable'])
const erc20 = parseAbi(['function approve(address spender, uint256 amount) returns (bool)', 'function allowance(address owner, address spender) view returns (uint256)'])
const permit2 = parseAbi([
  'function approve(address token, address spender, uint160 amount, uint48 expiration)',
  'function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)'
])

const hex = (address: string): `0x${string}` => address as `0x${string}`

/** The commands of the Universal Router a payment writes. */
export const ROUTER_COMMAND = { V3_SWAP_EXACT_OUT: 0x01, WRAP_ETH: 0x0b, UNWRAP_WETH: 0x0c } as const

/**
 * A V3 path: each token, and between two of them the fee of their pool in three bytes. An exact-output swap reads its path from the token
 * that comes out back to the one that goes in, for the quoter and for the router alike: `exactOutputPath` takes the tokens in the order
 * the swap goes (in first) and writes them that way.
 */
export function exactOutputPath (tokens: readonly string[], fees: readonly number[]): Uint8Array {
  if (tokens.length < 2 || fees.length !== tokens.length - 1) throw new Error('a path has one fee between two tokens')
  const parts: string[] = []
  const reversed = tokens.slice().reverse()
  const reversedFees = fees.slice().reverse()
  for (const [index, token] of reversed.entries()) {
    parts.push(token.slice(2))
    const fee = reversedFees[index]
    if (fee !== undefined) parts.push(fee.toString(16).padStart(6, '0'))
  }
  return hexToBytes(`0x${parts.join('')}`)
}

export function encodeQuoteSingle (tokenIn: string, tokenOut: string, amountOut: bigint, fee: number): Uint8Array {
  return hexToBytes(encodeFunctionData({ abi: quoter, functionName: 'quoteExactOutputSingle', args: [{ tokenIn: hex(tokenIn), tokenOut: hex(tokenOut), amount: amountOut, fee, sqrtPriceLimitX96: 0n }] }))
}

export function encodeQuotePath (path: Uint8Array, amountOut: bigint): Uint8Array {
  return hexToBytes(encodeFunctionData({ abi: quoter, functionName: 'quoteExactOutput', args: [bytesToHex(path), amountOut] }))
}

/** `aggregate3` asking `target` each of `calls`, none of which may stop the others; null for no call or more than `MAX_QUOTES`. */
export function encodeQuoteBatch (target: string, calls: readonly Uint8Array[]): Uint8Array | null {
  if (calls.length === 0 || calls.length > MAX_QUOTES) return null
  const batch = calls.map((callData) => ({ target: hex(target), allowFailure: true, callData: bytesToHex(callData) }))
  return hexToBytes(encodeFunctionData({ abi: multicall, functionName: 'aggregate3', args: [batch] }))
}

/** The `amountIn` each quote of a batch answered, or null where that quote failed or answered less than a word; null for an answer that is not `count` results. */
export function decodeQuoteBatch (data: Uint8Array, count: number): readonly (bigint | null)[] | null {
  try {
    const results = decodeFunctionResult({ abi: multicall, functionName: 'aggregate3', data: bytesToHex(data) })
    if (results.length !== count) return null
    return results.map((result) => result.success && (result.returnData.length - 2) / 2 >= 32 ? BigInt(result.returnData.slice(0, 66)) : null)
  } catch {
    return null
  }
}

/** One input of `execute` per command, each the ABI encoding of that command's arguments. */
export const inputs = {
  wrapEth: (recipient: string, amount: bigint): Uint8Array => hexToBytes(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [hex(recipient), amount])),
  unwrapWeth: (recipient: string, amountMin: bigint): Uint8Array => hexToBytes(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [hex(recipient), amountMin])),
  swapExactOut: (recipient: string, amountOut: bigint, amountInMax: bigint, path: Uint8Array, payerIsUser: boolean): Uint8Array =>
    hexToBytes(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'bytes' }, { type: 'bool' }], [hex(recipient), amountOut, amountInMax, bytesToHex(path), payerIsUser]))
}

export function encodeExecute (commands: readonly number[], commandInputs: readonly Uint8Array[], deadline: bigint): Uint8Array {
  return hexToBytes(encodeFunctionData({ abi: router, functionName: 'execute', args: [bytesToHex(Uint8Array.from(commands)), commandInputs.map((input) => bytesToHex(input)), deadline] }))
}

export const encodeApprove = (spender: string, amount: bigint): Uint8Array => hexToBytes(encodeFunctionData({ abi: erc20, functionName: 'approve', args: [hex(spender), amount] }))
export const encodeAllowance = (owner: string, spender: string): Uint8Array => hexToBytes(encodeFunctionData({ abi: erc20, functionName: 'allowance', args: [hex(owner), hex(spender)] }))
export const encodePermit2Approve = (token: string, spender: string, amount: bigint, expiration: bigint): Uint8Array =>
  hexToBytes(encodeFunctionData({ abi: permit2, functionName: 'approve', args: [hex(token), hex(spender), amount, Number(expiration)] }))
export const encodePermit2Allowance = (owner: string, token: string, spender: string): Uint8Array =>
  hexToBytes(encodeFunctionData({ abi: permit2, functionName: 'allowance', args: [hex(owner), hex(token), hex(spender)] }))

/** The first word of an answer as a number, or null when the answer is shorter. */
export function firstWord (data: Uint8Array): bigint | null {
  return data.length < 32 ? null : BigInt(bytesToHex(data.subarray(0, 32)))
}

/** The amount and the expiry (seconds) of what Permit2 lets `spender` take of `token` from `owner`, or null for an answer that is not Permit2's. */
export function decodePermit2Allowance (data: Uint8Array): { readonly amount: bigint, readonly expiration: bigint } | null {
  try {
    const [amount, expiration] = decodeAbiParameters([{ type: 'uint160' }, { type: 'uint48' }, { type: 'uint48' }], bytesToHex(data))
    return { amount, expiration: BigInt(expiration) }
  } catch {
    return null
  }
}
