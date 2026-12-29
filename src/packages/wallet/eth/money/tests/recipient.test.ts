import { describe, expect, it } from 'vitest'
import { readCoinAssets } from '../../../../../loader/manifest/crypto-members.js'
import { directSupportedAssets } from '../../../../../payments/assets.js'
import { ETH_CRYPTO_DECLARATION } from '../../../integration/declaration.js'
import { ETH_ASSETS, ETH_VIEW_ASSETS } from '../assets.js'
import { chain, moneyOver, USDC, USDC_SEPOLIA } from './support.js'

const recipient = async (asset: string, text: string): Promise<{ ok: boolean, address?: string, id?: string, words?: string }> =>
  await moneyOver(chain())('recipient', 'ETH_0_1', asset, text) as { ok: boolean, address?: string, id?: string, words?: string }

const CHECKSUMMED = [
  '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
  '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359',
  '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB',
  '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb',
  '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
]
const MAINNET_CONTRACTS = [['USDC', USDC], ['USDT', '0xdAC17F958D2ee523a2206206994597C13D831ec7'], ['DAI', '0x6B175474E89094C44Da98b954EedeAC495271d0F'], ['WETH', '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2']] as const
const MAINNET_BITCOIN = ['bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH', '3CNHUhP3uyB9EUtRLsmvFUmvGdjGdkTxJw']
const TESTNET_BITCOIN = ['tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx', 'mrCDrCybB6J1vRfbwM5hemdJz73FwDBC8r', '2N3vVYSK5XRgVSGWy21PnsRmBUywSQNdCsf']
const ASSETS = ['ETH', 'USDC', 'ETH@sepolia', 'USDC@sepolia']
/** ENSIP-9 and ENSIP-11: Ethereum mainnet is 60, another EVM chain its id with the high bit set. */
const ETHEREUM_COIN = 60
const SEPOLIA_COIN = 0x80000000 + 11155111
const HOODI_COIN = 0x80000000 + 560048
const miscased = (text: string): string => {
  const at = text.slice(2).search(/[a-fA-F]/) + 2
  const letter = text.charAt(at)
  return `${text.slice(0, at)}${letter === letter.toUpperCase() ? letter.toLowerCase() : letter.toUpperCase()}${text.slice(at + 1)}`
}

describe('the assets the Ethereum Crypto lists', () => {
  const declared = ETH_ASSETS

  it('are the assets a direct transfer moves on Ethereum, with their decimals and in their order', () => {
    const today = directSupportedAssets(true).filter((each) => each.asset.code === 'ETH_0_1')
    expect(declared.map((each) => [each.asset, each.decimals])).toEqual(today.map((each) => [each.asset.asset, each.decimals]))
  })

  it('declare beside them the coin of Hoodi, shown and never offered by a transfer', () => {
    expect(ETH_CRYPTO_DECLARATION.assets).toEqual([...ETH_ASSETS, ...ETH_VIEW_ASSETS])
    expect(ETH_VIEW_ASSETS.map((each) => [each.asset, each.title, each.test, each.coinType])).toEqual([['ETH@hoodi', 'Hoodi', true, HOODI_COIN]])
  })

  it('name the coin type of their chain, mark Sepolia a test network and read as a manifest member', () => {
    for (const each of declared) {
      const test = each.asset.endsWith('@sepolia')
      expect(each.coinType, each.asset).toBe(test ? SEPOLIA_COIN : ETHEREUM_COIN)
      expect(each.test, each.asset).toBe(test ? true : undefined)
      expect(each.title, each.asset).toBe(test ? 'Sepolia' : 'Ethereum')
    }
    expect(readCoinAssets({ assets: declared }, 'crypto')).toHaveLength(declared.length)
  })
})

describe('an address typed as the recipient', () => {
  it('is taken in EIP-55 case, from any one case or the right mixed case, with the id a score is looked up under', async () => {
    for (const checksummed of CHECKSUMMED) {
      for (const text of [checksummed, checksummed.toLowerCase(), `0x${checksummed.slice(2).toUpperCase()}`, `  ${checksummed.toLowerCase()}   `]) {
        for (const asset of ASSETS) {
          const chainId = asset.endsWith('@sepolia') ? 11155111 : 1
          expect(await recipient(asset, text), `${asset} ${text}`).toEqual({ ok: true, address: checksummed, id: `caip10:eip155:${String(chainId)}:${checksummed.toLowerCase()}` })
        }
      }
    }
  })

  it('is refused for capitals that do not match and for the zero address, in today\'s words', async () => {
    for (const checksummed of CHECKSUMMED) expect((await recipient('ETH', miscased(checksummed))).words).toBe('This address has a mistake in its capital letters (its checksum), so it may be mistyped. Check it, or paste it again.')
    for (const asset of ASSETS) expect(await recipient(asset, '0x0000000000000000000000000000000000000000')).toEqual({ ok: false, words: 'This is the zero address. Money sent there is lost to everyone, so Orivon does not send to it.' })
    expect((await recipient('USDC', miscased(USDC))).words).toContain('checksum')
  })

  it('is refused when it is the contract of a token pinned on the chain being sent on, whatever is sent there', async () => {
    for (const asset of ['ETH', 'USDC', 'USDT', 'WETH']) {
      for (const [symbol, contract] of MAINNET_CONTRACTS) {
        for (const text of [contract, contract.toLowerCase(), `0x${contract.slice(2).toUpperCase()}`]) expect((await recipient(asset, text)).words, `${asset} to ${text}`).toBe(`This is the address of the ${symbol} contract, not an account. Whatever is sent there cannot be taken back, so Orivon does not send to it.`)
      }
    }
    for (const asset of ['ETH@sepolia', 'USDC@sepolia']) expect((await recipient(asset, USDC_SEPOLIA)).words).toContain('USDC contract')
    expect((await recipient('ETH@sepolia', USDC)).ok).toBe(true)
    expect((await recipient('USDT', USDC_SEPOLIA)).ok).toBe(true)
  })

  it('is refused as another coin\'s when it is a Bitcoin address, and as a test network\'s when it is one', async () => {
    for (const text of MAINNET_BITCOIN) expect((await recipient('USDC', text)).words).toBe('This is a Bitcoin address, and you are sending USDC. Choose BTC, or type an Ethereum address.')
    for (const text of TESTNET_BITCOIN) expect((await recipient('ETH', text)).words).toBe('This is a Bitcoin test network address. Orivon pays Bitcoin on the main network only.')
  })

  it('refuses blank text and control characters, and says nothing of text that is none of Ethereum\'s, which the browser reads', async () => {
    for (const text of ['', '    ', 'a b.eth', 'a\tb.eth', 'alice\n.eth', 'alice.eth\n', '\u00a0alice.eth', 'alice\u2028.eth', 'alice\u007f.eth']) expect((await recipient('ETH', text)).words, JSON.stringify(text)).toBe('This is not an address or a name Orivon can read.')
    for (const text of ['alice.eth', 'bücher.eth', 'alice', '.eth', `${CHECKSUMMED[0] ?? ''}x`, '0xd8da6bf26964af9d7eed9e03e53415d37aa9604', '0Xd8da6bf26964af9d7eed9e03e53415d37aa96045', 'd8da6bf26964af9d7eed9e03e53415d37aa96045', '0x', '__proto__.eth']) expect(await recipient('ETH', text), text).toEqual({ ok: false })
  })

  it('reads no asset it does not list and no other coin', async () => {
    expect(await recipient('GOLD', CHECKSUMMED[0] ?? '')).toEqual({ ok: false })
    expect(await recipient('BTC', CHECKSUMMED[0] ?? '')).toEqual({ ok: false })
    expect(await moneyOver(chain())('recipient', 'BTC_0_1', 'ETH', CHECKSUMMED[0])).toEqual({ ok: false })
  })
})
