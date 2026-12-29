// The Uniswap contracts a swap goes to, pinned by chain: the Universal Router a swap is sent to and the QuoterV2 a price is read from. Pure data, no imports.

export interface UniswapDeployment {
  readonly chainId: number
  /** The router a swap is sent to. */
  readonly router: string
  /** Routers an older deployment used, which no payee may be. */
  readonly olderRouters: readonly string[]
  readonly quoter: string
}

/** Uniswap, docs.uniswap.org/contracts/v4/deployments (Universal Router) and docs.uniswap.org/contracts/v3/reference/deployments/ethereum-deployments (QuoterV2). */
export const MAINNET: UniswapDeployment = {
  chainId: 1,
  router: '0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af',
  olderRouters: ['0x3fC91A3afd70395Cd496C647d5a6CC9D4B2b7FAD'],
  quoter: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e'
}

/** The pool fees a swap may route through, in hundredths of a basis point: 0.05%, 0.3% and 1%. */
export const FEE_TIERS: readonly number[] = [500, 3000, 10000]

/** What a recipient of the router's commands may be besides an address: the caller of `execute`, and the router itself. */
export const MSG_SENDER = '0x0000000000000000000000000000000000000001'
export const ADDRESS_THIS = '0x0000000000000000000000000000000000000002'
