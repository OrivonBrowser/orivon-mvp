// What can be held and paid with Bitcoin, as the Crypto's declaration lists it. Data only.
import type { CoinAsset } from '../../../../contracts/index.js'

export const BTC_ASSET = 'BTC'

export const BTC_ASSETS: readonly CoinAsset[] = [{ code: 'BTC_0_1', asset: BTC_ASSET, title: 'Bitcoin', decimals: 8, coinType: 0 }]
