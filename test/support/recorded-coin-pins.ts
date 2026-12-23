// The contracts a test of core names, written down here so that no test of core reads them from the coin library.
export const UNISWAP_DEPLOYMENTS = [{ router: '0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af' }] as const

export const THORCHAIN_ROUTERS = [{ contract: '0xD37BbE5744D730a1d98d8DC97c42F0Ca46aD7146' }] as const

export const PINNED_TOKENS = [
  { chainId: 1, contract: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC', decimals: 6 },
  { chainId: 1, contract: '0xdAC17F958D2ee523a2206206994597C13D831ec7', symbol: 'USDT', decimals: 6 },
  { chainId: 1, contract: '0x6B175474E89094C44Da98b954EedeAC495271d0F', symbol: 'DAI', decimals: 18 },
  { chainId: 1, contract: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', symbol: 'WETH', decimals: 18 },
  { chainId: 11155111, contract: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238', symbol: 'USDC', decimals: 6 }
] as const
