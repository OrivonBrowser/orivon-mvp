// The assets the send form offers from what the wallet's own Cryptos declare.
import { describe, expect, it } from 'vitest'
import { sendAssets } from '../../../main/wallet/send-assets.js'
import type { SendAsset } from '../../../main/wallet/send-assets.js'
import { directSupportedAssets, readDirectAsset } from '../../../payments/assets.js'
import { isPayableCoinType } from '../../../protocols/resolution/coin-types.js'
import { pinnedToken } from '../../../wallet/eth/tokens.js'
import { BTC_ASSETS } from '../btc/money/assets.js'
import { ETH_ASSETS } from '../eth/money/assets.js'

const SEPOLIA_COIN = 0x80aa36a7
const USDC_MAINNET = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const USDC_SEPOLIA = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238'

/** The form's whole row for an asset, so that a change to any word, number or id of one shows as one failure. */
const row = (asset: SendAsset): unknown[] => [asset.id, asset.ref.code, asset.unit, asset.decimals, asset.label, asset.chain, asset.coinType, asset.contract, asset.chainId]

const offered = (testNetworks: boolean): SendAsset[] => sendAssets([...ETH_ASSETS, ...BTC_ASSETS], testNetworks)

describe('the assets the send form offers', () => {
  it('lists ether, the four pinned tokens and Bitcoin when test networks are off, each on the coin its name is paid on', () => {
    expect(offered(false).map(row)).toEqual([
      ['ETH', 'ETH_0_1', 'ETH', 18, 'ETH · Ethereum', 'Ethereum', 60, undefined, 1],
      ['USDC', 'ETH_0_1', 'USDC', 6, 'USDC · Ethereum', 'Ethereum', 60, USDC_MAINNET, 1],
      ['USDT', 'ETH_0_1', 'USDT', 6, 'USDT · Ethereum', 'Ethereum', 60, '0xdAC17F958D2ee523a2206206994597C13D831ec7', 1],
      ['DAI', 'ETH_0_1', 'DAI', 18, 'DAI · Ethereum', 'Ethereum', 60, '0x6B175474E89094C44Da98b954EedeAC495271d0F', 1],
      ['WETH', 'ETH_0_1', 'WETH', 18, 'WETH · Ethereum', 'Ethereum', 60, '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', 1],
      ['BTC', 'BTC_0_1', 'BTC', 8, 'BTC · Bitcoin', 'Bitcoin', 0, undefined, undefined]
    ])
  })

  it('adds ether and USDC on Sepolia, named as a test network, when test networks are on', () => {
    const all = offered(true)
    expect(all.map((asset) => asset.id)).toEqual(['ETH', 'USDC', 'USDT', 'DAI', 'WETH', 'ETH@sepolia', 'USDC@sepolia', 'BTC'])
    expect(all.filter((asset) => asset.chain === 'Sepolia').map(row)).toEqual([
      ['ETH@sepolia', 'ETH_0_1', 'ETH', 18, 'ETH · Sepolia (test)', 'Sepolia', SEPOLIA_COIN, undefined, 11155111],
      ['USDC@sepolia', 'ETH_0_1', 'USDC', 6, 'USDC · Sepolia (test)', 'Sepolia', SEPOLIA_COIN, USDC_SEPOLIA, 11155111]
    ])
  })

  it('keeps every mainnet entry the same whether or not test networks are on', () => {
    expect(offered(true).filter((asset) => asset.chain !== 'Sepolia')).toEqual(offered(false))
  })

  it('offers exactly the assets of the direct transfer, with its decimals, and no id twice', () => {
    for (const testNetworks of [false, true]) {
      const listed = offered(testNetworks)
      expect(listed.map((asset) => ({ asset: asset.ref, decimals: asset.decimals }))).toEqual(directSupportedAssets(testNetworks))
      expect(new Set(listed.map((asset) => asset.id)).size).toBe(listed.length)
    }
  })

  it('names each asset by the ref the payments read, and its id is the ref text', () => {
    for (const asset of offered(true)) {
      expect(asset.id, asset.label).toBe(asset.ref.asset)
      expect(readDirectAsset(asset.ref)?.kind, asset.label).toBe(asset.kind)
    }
  })

  it('carries the pinned contract of a token and none for ether or Bitcoin', () => {
    for (const asset of offered(true)) {
      if (asset.kind !== 'token') {
        expect(asset.contract, asset.label).toBeUndefined()
        expect('contract' in asset, asset.label).toBe(false)
        continue
      }
      const direct = readDirectAsset(asset.ref)
      const chainId = direct !== undefined && direct.kind === 'token' ? direct.chainId : -1
      expect(asset.contract, asset.label).toBeDefined()
      expect(pinnedToken(chainId, asset.contract ?? '')?.symbol, asset.label).toBe(asset.unit)
    }
  })

  it('gives every offered asset a coin type a name can be paid on', () => {
    for (const asset of offered(true)) expect(isPayableCoinType(asset.coinType), asset.label).toBe(true)
  })

  it('pays Ethereum on 60 and never on the coin type of chain id 1', () => {
    expect(offered(false).filter((asset) => asset.chain === 'Ethereum').every((asset) => asset.coinType === 60)).toBe(true)
  })

  it('offers nothing of a Crypto that declares nothing, and leaves the other coin as it was', () => {
    expect(sendAssets([], true)).toEqual([])
    expect(sendAssets(BTC_ASSETS, true).map((asset) => asset.id)).toEqual(['BTC'])
  })

  it('answers a list the caller may keep: a change to one answer is not seen in the next', () => {
    const first = offered(false)
    ;(first as SendAsset[]).pop()
    expect(offered(false)).toHaveLength(6)
  })
})
