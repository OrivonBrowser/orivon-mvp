// The codes the Crypto reads a chain through, one for each network the browser runs a node for. A code the Crypto was not declared to use, or that no node answers, reads as unread.

export const CHAIN_READ_CODES: readonly { readonly chainId: number, readonly code: string }[] = [
  { chainId: 1, code: 'ETH_NET_0_1_READONLY' },
  { chainId: 11_155_111, code: 'SEPOLIA_NET_0_1_READONLY' },
  { chainId: 560_048, code: 'HOODI_NET_0_1_READONLY' }
]

export const readCodeOf = (chainId: number): string | undefined => CHAIN_READ_CODES.find((each) => each.chainId === chainId)?.code
