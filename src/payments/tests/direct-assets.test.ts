// Which assets a plain transfer moves: a coin or a pinned token by symbol, and nothing else.
import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, directSupportedAssets, ethereumAsset, readDirectAsset } from '../assets.js'

const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const ETH = ethereumAsset('mainnet', 'ETH')
const USDC_ASSET = ethereumAsset('mainnet', 'USDC')
const SEPOLIA_USDC_ASSET = ethereumAsset('sepolia', 'USDC')

describe('the assets a direct transfer moves', () => {
  it('reads a coin or a pinned token by symbol, and nothing else', () => {
    expect(readDirectAsset(ETH)).toMatchObject({ kind: 'ether', chainId: 1, test: false })
    expect(readDirectAsset(USDC_ASSET)).toMatchObject({ kind: 'token', chainId: 1 })
    expect(readDirectAsset(SEPOLIA_USDC_ASSET)).toMatchObject({ kind: 'token', chainId: 11155111, test: true })
    expect(readDirectAsset(BITCOIN_ASSET)).toEqual({ kind: 'bitcoin' })
  })

  it.each([
    ['a contract address', { code: 'ETH_0_1', asset: USDC }],
    ['a lower-case symbol', { code: 'ETH_0_1', asset: 'usdc' }],
    ['a symbol with a space', { code: 'ETH_0_1', asset: 'USDC ' }],
    ['a token of another network', { code: 'ETH_0_1', asset: 'USDT@sepolia' }],
    ['an unknown network', { code: 'ETH_0_1', asset: 'USDC@polygon' }],
    ['mainnet spelled out', { code: 'ETH_0_1', asset: 'USDC@mainnet' }],
    ['a token that is not pinned', { code: 'ETH_0_1', asset: 'SHIB' }],
    ['a Bitcoin that is not BTC', { code: 'BTC_0_1', asset: 'USDC' }],
    ['Lightning', { code: 'LN_0_1', asset: 'BTC' }]
  ])('reads %s as no asset', (_name, asset) => {
    expect(readDirectAsset(asset)).toBeUndefined()
  })

  it('lists a test network\'s assets only while test networks are on', () => {
    const off = directSupportedAssets(false).map((entry) => entry.asset.asset)
    const on = directSupportedAssets(true).map((entry) => entry.asset.asset)
    expect(off).toEqual(['ETH', 'USDC', 'USDT', 'DAI', 'WETH', 'BTC'])
    expect(on).toEqual([...off.slice(0, 5), 'ETH@sepolia', 'USDC@sepolia', 'BTC'])
    expect(directSupportedAssets(true).find((entry) => entry.asset.asset === 'USDC')?.decimals).toBe(6)
    expect(directSupportedAssets(true).find((entry) => entry.asset.asset === 'BTC')?.decimals).toBe(8)
  })
})
