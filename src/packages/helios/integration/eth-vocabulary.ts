// The bounds of an Ethereum read and the networks one may name, as the light client's reads take them: what a page's request may carry, and the largest answer the client sends back.

/** The longest method name and the most parameters an Ethereum read may carry. */
export const MAX_ETH_METHOD = 64
export const MAX_ETH_PARAMS = 8
/** The most JSON nodes an Ethereum read's answer may hold, and its deepest nesting: the client refuses an answer beyond either rather than send it. */
export const MAX_ETH_RESULT_NODES = 100_000
export const MAX_ETH_RESULT_DEPTH = 16

/** The Ethereum networks a read may name. Mainnet is the default; each network's light client is the package's page's. */
export const ETH_NETWORKS = ['mainnet', 'sepolia', 'hoodi'] as const
export type EthNetwork = typeof ETH_NETWORKS[number]
export type EthTestNetwork = Exclude<EthNetwork, 'mainnet'>
