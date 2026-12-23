// The addresses and words a payment is judged by, as literal data, and the one call read without a coin library. The coin library's own tests
// compare these with its readers.

export const MAINNET_CHAIN_ID = 1
export const SEPOLIA_CHAIN_ID = 11155111
export const HOODI_CHAIN_ID = 560_048

/** One address on every chain it is deployed on. */
export const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3'
export const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11'

/** The first topic of a token's transfer log: keccak-256 of `Transfer(address,address,uint256)`. */
export const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'

/** Lower case: the contracts of the tokens a payment is offered in, on any chain. Coins sent to one cannot be taken back. */
export const TOKEN_CONTRACTS: ReadonlySet<string> = new Set([
  '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', '0xdac17f958d2ee523a2206206994597c13d831ec7', '0x6b175474e89094c44da98b954eedeac495271d0f',
  '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', '0x1c7d4b196cb0c7b01d743fbc6116a902379c7238'
])

export const isTokenContract = (address: string): boolean => TOKEN_CONTRACTS.has(address.toLowerCase())

const APPROVE_SELECTOR = [0x09, 0x5e, 0xa7, 0xb3]

const hexOf = (bytes: Uint8Array): string => `0x${[...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`

/** The spender and amount of `approve(address,uint256)` calldata; null for any other bytes, and for a spender word with a byte above its 20. */
export function decodeApprove (data: Uint8Array): { readonly spender: string, readonly amount: bigint } | null {
  if (data.length !== 4 + 64 || APPROVE_SELECTOR.some((byte, at) => data[at] !== byte) || data.subarray(4, 16).some((byte) => byte !== 0)) return null
  return { spender: hexOf(data.subarray(16, 36)), amount: BigInt(hexOf(data.subarray(36, 68))) }
}
