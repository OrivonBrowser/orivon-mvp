// What can be held and paid with Ether's coin: Ether and the pinned tokens of mainnet and of Sepolia, and Ether of Hoodi, which is only shown. The declaration lists them and the money functions find a
// move's asset here, so no symbol or contract a page supplied ever becomes one. An asset of a test network is its symbol, `@` and the network. The title is the
// network's name, which a list draws beside the symbol. Pure data.
import type { CoinAsset } from '../../../../contracts/index.js'
import { ETH_CODE } from '../../../../wallet/eth/eth-code.js'
import { HOODI_CHAIN_ID, MAINNET_CHAIN_ID, pinnedTokensOf, SEPOLIA_CHAIN_ID } from '../../../../wallet/eth/tokens.js'
import type { PinnedToken } from '../../../../wallet/eth/tokens.js'

const NATIVE_SYMBOL = 'ETH'
const NATIVE_DECIMALS = 18

/** The coin type a name is asked for on an EVM chain: 60 for mainnet (ENSIP-9), else the chain id with the high bit set (ENSIP-11). */
const coinTypeOf = (chainId: number): number => chainId === MAINNET_CHAIN_ID ? 60 : (0x80000000 | chainId) >>> 0

const NETWORKS = [
  { chainId: MAINNET_CHAIN_ID, suffix: '', title: 'Ethereum' },
  { chainId: SEPOLIA_CHAIN_ID, suffix: '@sepolia', title: 'Sepolia', test: true }
] as const

export interface EthAsset {
  /** `ETH`, `USDC`, `ETH@sepolia`. */
  readonly id: string
  readonly unit: string
  readonly chainId: number
  /** Absent for Ether itself. */
  readonly token?: PinnedToken
}

interface Network { readonly chainId: number, readonly suffix: string, readonly title: string, readonly test?: true }

const listOf = (networks: readonly Network[]) => networks.flatMap((network) => [undefined, ...pinnedTokensOf(network.chainId)].map((token) => {
  const unit = token?.symbol ?? NATIVE_SYMBOL
  const id = `${unit}${network.suffix}`
  const asset: EthAsset = { id, unit, chainId: network.chainId, ...(token === undefined ? {} : { token }) }
  const declared: CoinAsset = { code: ETH_CODE, asset: id, title: network.title, decimals: token?.decimals ?? NATIVE_DECIMALS, coinType: coinTypeOf(network.chainId), ...(network.test === true ? { test: true as const } : {}) }
  return { asset, declared }
}))

const listed = listOf(NETWORKS)
/** Networks whose coin is shown and never offered by a payment. */
const viewed = listOf([{ chainId: HOODI_CHAIN_ID, suffix: '@hoodi', title: 'Hoodi', test: true }])

export const ETH_ASSETS: readonly CoinAsset[] = listed.map((each) => each.declared)
/** Held and shown, never paid: a test network the payments do not read. */
export const ETH_VIEW_ASSETS: readonly CoinAsset[] = viewed.map((each) => each.declared)

const BY_ID: ReadonlyMap<string, EthAsset> = new Map([...listed, ...viewed].map((each) => [each.asset.id, each.asset]))

export const ethAsset = (id: unknown): EthAsset | undefined => typeof id === 'string' ? BY_ID.get(id) : undefined
