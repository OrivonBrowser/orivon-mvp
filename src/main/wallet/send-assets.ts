// The assets the wallet's send form offers: those a direct transfer can move, each with the coin type a name is paid on (ENSIP-9,
// ENSIP-11) so that the form knows, before it asks anything, which account of a name it would pay.
import { directSupportedAssets, readDirectAsset } from '../../payments/assets.js'
import type { DirectAsset } from '../../payments/assets.js'
import type { AssetRef } from '../../payments/types.js'
import { coinTypeOfChain } from '../../protocols/resolution/coin-types.js'

/** Bitcoin is paid on coin type 0 because the payment gate takes a main network Bitcoin address only, so a name's testnet coin is never asked. */
const BITCOIN_COIN_TYPE = 0

export type SendChain = 'Ethereum' | 'Sepolia' | 'Bitcoin'

export interface SendAsset {
  /** What the asset is to a direct transfer: the chain's own coin, a pinned token, or Bitcoin. It decides which addresses the asset takes. */
  readonly kind: DirectAsset['kind']
  /** The ref the payment planner and the payment gate read. */
  readonly ref: AssetRef
  /** The ref's asset text: `ETH`, `USDC`, `BTC`, `ETH@sepolia`. */
  readonly id: string
  readonly unit: string
  readonly decimals: number
  /** What the form's list shows: `ETH · Ethereum`, `ETH · Sepolia (test)`, `BTC · Bitcoin`. */
  readonly label: string
  readonly chain: SendChain
  /** The EVM chain the asset lives on (1, 11155111), or undefined for Bitcoin. A contract the wallet pins is judged on this chain. */
  readonly chainId: number | undefined
  /** The coin type a name is looked up on for this asset, or undefined for an asset a name cannot be paid in: it then takes an address only. */
  readonly coinType: number | undefined
  /** The pinned contract of a token, in EIP-55 case; a token is never named by anything else. */
  readonly contract?: string
}

function entryOf (ref: AssetRef, decimals: number): SendAsset | undefined {
  const direct = readDirectAsset(ref)
  if (direct === undefined) return undefined
  if (direct.kind === 'bitcoin') {
    return { kind: 'bitcoin', ref, id: ref.asset, unit: 'BTC', decimals, label: 'BTC · Bitcoin', chain: 'Bitcoin', chainId: undefined, coinType: BITCOIN_COIN_TYPE }
  }
  const chain: SendChain = direct.test ? 'Sepolia' : 'Ethereum'
  const unit = direct.kind === 'token' ? direct.token.symbol : 'ETH'
  const named = { kind: direct.kind, ref, id: ref.asset, unit, decimals, label: `${unit} · ${chain}${direct.test ? ' (test)' : ''}`, chain, chainId: direct.chainId, coinType: coinTypeOfChain(direct.chainId) }
  return direct.kind === 'token' ? { ...named, contract: direct.token.contract } : named
}

/** The assets of a direct transfer, in the order the payments list them: the coins and pinned tokens of mainnet, then Sepolia's while test networks are on, then Bitcoin. */
export function sendAssets (testNetworks: boolean): SendAsset[] {
  const out: SendAsset[] = []
  for (const supported of directSupportedAssets(testNetworks)) {
    const entry = entryOf(supported.asset, supported.decimals)
    if (entry !== undefined) out.push(entry)
  }
  return out
}
