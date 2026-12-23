// The send form's assets and recipient judgement as the wallet's own Cryptos give them, for the tests of the form and of a send.
import type { CoinAsset } from '../../../contracts/index.js'
import type { Recipient } from '../crypto-money.js'
import { BTC_ASSETS } from '../../../packages/wallet/btc/money/assets.js'
import { btcRecipient } from '../../../packages/wallet/btc/money/recipient.js'
import { ethAsset, ETH_ASSETS } from '../../../packages/wallet/eth/money/assets.js'
import { readRecipient as ethRecipient } from '../../../packages/wallet/eth/money/recipient.js'
import { sendAssets } from '../send-assets.js'
import type { SendAsset } from '../send-assets.js'
import type { JudgeRecipient } from '../send-recipient.js'

export const DECLARED: readonly CoinAsset[] = [...ETH_ASSETS, ...BTC_ASSETS]

export const offeredAssets = (testNetworks: boolean): SendAsset[] => sendAssets(DECLARED, testNetworks)

export const judgeRecipient: JudgeRecipient = async (asset, text) => {
  const listed = ethAsset(asset.id)
  const value = listed === undefined ? btcRecipient(text) : ethRecipient(listed, text)
  return await Promise.resolve({ ok: true, value: value as Recipient })
}
