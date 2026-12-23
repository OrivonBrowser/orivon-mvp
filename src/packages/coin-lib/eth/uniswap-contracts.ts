// The Uniswap contracts the browser names, pinned by chain: the Universal Router a swap is sent to and the QuoterV2 a price is read
// from. This is the only source of either address, for the decoder, the payment planner and the executor. Pure data, no imports.

export interface UniswapDeployment {
  readonly chainId: number
  /** The chain's own coin, which the router wraps into the pinned WETH of the token table. */
  readonly nativeSymbol: string
  /** The router a swap is sent to. */
  readonly router: string
  /** Routers the decoder also names as Uniswap's, for a request another interface built. */
  readonly olderRouters: readonly string[]
  readonly quoter: string
  /** Where the addresses were taken from, for whoever audits the table. */
  readonly source: string
}

export const UNISWAP_DEPLOYMENTS: readonly UniswapDeployment[] = [
  {
    chainId: 1,
    nativeSymbol: 'ETH',
    router: '0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af',
    olderRouters: ['0x3fC91A3afd70395Cd496C647d5a6CC9D4B2b7FAD'],
    quoter: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
    source: 'Uniswap, docs.uniswap.org/contracts/v4/deployments (Universal Router) and docs.uniswap.org/contracts/v3/reference/deployments/ethereum-deployments (QuoterV2)'
  }
]

/** The pool fees a swap may route through, in hundredths of a basis point: 0.05%, 0.3% and 1%. */
export const FEE_TIERS: readonly number[] = [500, 3000, 10000]

/** What a recipient of the router's commands may be besides an address: the caller of `execute`, and the router itself. */
export const MSG_SENDER = '0x0000000000000000000000000000000000000001'
export const ADDRESS_THIS = '0x0000000000000000000000000000000000000002'

/** The Universal Router's amount for "whatever the router holds of this token". */
export const CONTRACT_BALANCE = 1n << 255n

export function uniswapDeployment (chainId: number | bigint): UniswapDeployment | undefined {
  return UNISWAP_DEPLOYMENTS.find((deployment) => BigInt(deployment.chainId) === BigInt(chainId))
}

/** Whether `address` is a Universal Router the table names for `chainId`, the one a swap is sent to or an older one. */
export function isUniswapRouter (chainId: number | bigint, address: string): boolean {
  const deployment = uniswapDeployment(chainId)
  const lower = address.toLowerCase()
  return deployment !== undefined && [deployment.router, ...deployment.olderRouters].some((router) => router.toLowerCase() === lower)
}
