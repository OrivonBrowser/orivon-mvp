// The tokens the browser names by symbol, one table: chain, contract, symbol, decimals and where the address was taken from.
// This is the only source of a token. A token is never named by a symbol() or decimals() read from the chain, and a contract a
// page supplied is never trusted for its name: an unlisted contract is shown as its address with raw base units.
// Pure data, no imports: the decoder, the payment planner and the executors all read it.

export interface PinnedToken {
  readonly chainId: number
  /** EIP-55. */
  readonly contract: string
  readonly symbol: string
  readonly decimals: number
  /** Where the address was taken from, for whoever audits the table. */
  readonly source: string
}

export const MAINNET_CHAIN_ID = 1
export const SEPOLIA_CHAIN_ID = 11155111
export const HOODI_CHAIN_ID = 560_048

const CIRCLE = 'Circle, developers.circle.com/stablecoins/usdc-contract-addresses'

export const PINNED_TOKENS: readonly PinnedToken[] = [
  { chainId: MAINNET_CHAIN_ID, contract: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC', decimals: 6, source: CIRCLE },
  { chainId: MAINNET_CHAIN_ID, contract: '0xdAC17F958D2ee523a2206206994597C13D831ec7', symbol: 'USDT', decimals: 6, source: 'Tether, tether.to/en/supported-protocols' },
  { chainId: MAINNET_CHAIN_ID, contract: '0x6B175474E89094C44Da98b954EedeAC495271d0F', symbol: 'DAI', decimals: 18, source: 'Sky (MakerDAO), developers.sky.money, DAI contract' },
  { chainId: MAINNET_CHAIN_ID, contract: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', symbol: 'WETH', decimals: 18, source: 'WETH9, the canonical wrapped ether listed on etherscan.io' },
  { chainId: SEPOLIA_CHAIN_ID, contract: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238', symbol: 'USDC', decimals: 6, source: CIRCLE }
]

const BY_CONTRACT: ReadonlyMap<string, PinnedToken> = new Map(PINNED_TOKENS.map((token) => [`${String(token.chainId)}:${token.contract.toLowerCase()}`, token]))

/** The pinned token at `contract` on `chainId`, or undefined for every other contract (the case of the address does not matter). */
export function pinnedToken (chainId: number | bigint, contract: string): PinnedToken | undefined {
  return BY_CONTRACT.get(`${String(chainId)}:${contract.toLowerCase()}`)
}

/** The pinned token with `symbol` on `chainId`, or undefined: the only way a symbol becomes a contract. */
export function pinnedTokenBySymbol (chainId: number, symbol: string): PinnedToken | undefined {
  return PINNED_TOKENS.find((token) => token.chainId === chainId && token.symbol === symbol)
}

/** The pinned tokens of one chain, in table order. */
export function pinnedTokensOf (chainId: number): readonly PinnedToken[] {
  return PINNED_TOKENS.filter((token) => token.chainId === chainId)
}

/** Whether `address` is any pinned token's contract, on any chain: coins sent there cannot be taken back. */
export function isPinnedContract (address: string): boolean {
  const lower = address.toLowerCase()
  return PINNED_TOKENS.some((token) => token.contract.toLowerCase() === lower)
}
