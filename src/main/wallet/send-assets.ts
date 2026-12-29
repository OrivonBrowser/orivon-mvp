// The assets the wallet's send form offers: what the installed Cryptos declare (`assets`), of those a direct transfer can move. The declaration says the title, the decimals and the coin type a
// name is paid on, so the form knows, before it asks anything, which account of a name it would pay. A Crypto that is removed or off takes its rows with it.
import type { CoinAsset } from '../../contracts/index.js'
import { readDirectAsset } from '../../payments/assets.js'
import type { DirectAsset } from '../../payments/assets.js'
import type { AssetRef } from '../../payments/types.js'

export interface SendAsset {
  /** What the asset is to a direct transfer: the chain's own coin, a pinned token, or a coin of its own. */
  readonly kind: DirectAsset['kind']
  /** The ref the payment planner and the payment gate read. */
  readonly ref: AssetRef
  /** The ref's asset text, as the Crypto lists it. */
  readonly id: string
  /** The asset text without the network an `@` names. */
  readonly unit: string
  readonly decimals: number
  /** What the form's list shows: the unit, the declared title, and `(test)` for an asset of a test network. */
  readonly label: string
  /** The declared title: the name the sentences of the form give the coin's network. */
  readonly chain: string
  /** The EVM chain the asset lives on, or undefined for a coin that is on none. A contract the wallet pins is judged on this chain. */
  readonly chainId: number | undefined
  /** The coin type a name is looked up on for this asset, or undefined for an asset a name cannot be paid in: it then takes an address only. */
  readonly coinType: number | undefined
  /** The pinned contract of a token, in EIP-55 case; a token is never named by anything else. */
  readonly contract?: string
}

function entryOf (declared: CoinAsset): SendAsset | undefined {
  const ref = { code: declared.code, asset: declared.asset }
  const direct = readDirectAsset(ref)
  if (direct === undefined) return undefined
  const unit = declared.asset.split('@')[0] as string
  const named = {
    kind: direct.kind,
    ref,
    id: declared.asset,
    unit,
    decimals: declared.decimals,
    label: `${unit} · ${declared.title}${declared.test === true ? ' (test)' : ''}`,
    chain: declared.title,
    chainId: 'chainId' in direct ? direct.chainId : undefined,
    coinType: declared.coinType
  }
  return direct.kind === 'token' ? { ...named, contract: direct.token.contract } : named
}

/** The declared assets the form can send, in the order they are listed: those of a test network only while test networks are on. */
export function sendAssets (declared: readonly CoinAsset[], testNetworks: boolean): SendAsset[] {
  return declared.flatMap((asset) => (asset.test === true && !testNetworks ? [] : entryOf(asset) ?? []))
}
