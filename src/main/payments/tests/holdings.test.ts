import { encodeAddress } from '../../../../test/support/recorded-coin-bytes.js'
import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../../../payments/assets.js'
import type { SpendableBitcoin } from '../../wallet/bitcoin-own-coins.js'
import { MNEMONIC, accountOffer, freshSources } from '../../../wallet/tests/fixtures.js'
import { createHoldings, mainAccountName, payingBalancesOf } from '../holdings.js'
import type { EthPort } from '../executors/ports.js'

const SITE = 'https://shop.eth'
function rig (over: { spendable?: bigint | Error | null | SpendableBitcoin, paying?: Record<string, Record<string, bigint> | undefined> | Error, testNetworks?: boolean } = {}) {
  const payings: string[] = []
  const spendables: string[] = []
  const logs: string[] = []
  const holdings = createHoldings({
    log: (message) => { logs.push(message) },
    testNetworks: () => over.testNetworks === true,
    bitcoinSpendable: async (origin) => { spendables.push(origin); if (over.spendable instanceof Error) throw over.spendable; return typeof over.spendable === 'bigint' ? { units: over.spendable, coins: [] } : over.spendable ?? undefined },
    ethereumPaying: async (origin, network) => { payings.push(`${origin} ${network}`); if (over.paying instanceof Error) throw over.paying; return over.paying?.[network] }
  })
  return { holdings, payings, spendables, logs }
}

describe('what the person holds, for the planner', () => {
  it('asks both readers about the paying site, and lists the Ether, the tokens and the Bitcoin they answered', async () => {
    const r = rig({ paying: { mainnet: { ETH: 3n * 10n ** 15n, USDC: 7n, DAI: 9n, WETH: 0n } }, spendable: 57_000n })
    expect(await r.holdings(SITE)).toEqual([
      { asset: ethereumAsset('mainnet', 'ETH'), balance: 3n * 10n ** 15n },
      { asset: ethereumAsset('mainnet', 'USDC'), balance: 7n },
      { asset: ethereumAsset('mainnet', 'DAI'), balance: 9n },
      { asset: BITCOIN_ASSET, balance: 57_000n }
    ])
    expect(r.payings).toEqual([SITE + ' mainnet'])
    expect(r.spendables).toEqual([SITE])
  })

  it('reads Sepolia only while test networks are on, and holds no Bitcoin there', async () => {
    const paying = { mainnet: { ETH: 1n }, sepolia: { ETH: 2n, USDC: 3n } }
    const off = rig({ paying, spendable: 1n })
    expect((await off.holdings(SITE)).map((holding) => holding.asset.asset)).toEqual(['ETH', 'BTC'])
    expect(off.payings).toEqual([SITE + ' mainnet'])
    const on = rig({ paying, spendable: 1n, testNetworks: true })
    expect((await on.holdings(SITE)).map((holding) => holding.asset.asset)).toEqual(['ETH', 'BTC', 'ETH@sepolia', 'USDC@sepolia'])
    expect(on.payings).toEqual([SITE + ' mainnet', SITE + ' sepolia'])
    expect(on.spendables).toEqual([SITE])
  })

  it('holds no Bitcoin when the coins a payment spends cannot be read, never a zero', async () => {
    expect(await rig({ spendable: new Error('no node') }).holdings(SITE)).toEqual([])
    expect(await rig({ spendable: null }).holdings(SITE)).toEqual([])
    expect(await rig({ spendable: 0n }).holdings(SITE)).toEqual([])
  })

  it('carries the coins a payment would spend, so the planner can price its inputs, and holds none of a set the wallet\'s build would refuse', async () => {
    const segwit = encodeAddress(Uint8Array.from([0x00, 0x14, ...new Array<number>(20).fill(1)]), 'mainnet') ?? ''
    const taproot = encodeAddress(Uint8Array.from([0x51, 0x20, ...new Array<number>(32).fill(2)]), 'mainnet') ?? ''
    const coin = (sats: number, address: string) => ({ txid: 'aa'.repeat(32), index: sats, sats, address })
    const same = await rig({ spendable: { units: 30_000n, coins: [coin(20_000, segwit), coin(10_000, segwit)] } }).holdings(SITE)
    expect(same).toEqual([{ asset: BITCOIN_ASSET, balance: 30_000n, coins: { sats: [20_000, 10_000], kind: 'p2wpkh' } }])
    const tapped = await rig({ spendable: { units: 5_000n, coins: [coin(5_000, taproot)] } }).holdings(SITE)
    expect(tapped).toEqual([{ asset: BITCOIN_ASSET, balance: 5_000n, coins: { sats: [5_000], kind: 'p2tr' } }])
    // Coins of two kinds are no holding: the wallet's build spends only from addresses of the kind of the one it pays from, and refuses a mix.
    const mixed = await rig({ spendable: { units: 30_000n, coins: [coin(20_000, segwit), coin(10_000, taproot)] } }).holdings(SITE)
    expect(mixed).toEqual([])
  })

  describe('the Ether and the tokens of the address a payment is paid from', () => {
    it('hold nothing as nothing, and a symbol that could not be read as no holding, never zero', async () => {
      const zero = rig({ paying: { mainnet: { ETH: 0n, USDC: 5n } } })
      expect((await zero.holdings(SITE)).map((holding) => holding.asset.asset)).toEqual(['USDC'])
      const unreadable = rig({ paying: { mainnet: { USDC: 5n } } })
      expect((await unreadable.holdings(SITE)).map((holding) => holding.asset.asset)).toEqual(['USDC'])
    })

    it('are no holding when the address cannot be read or the wallet is not on the network, and the Bitcoin is still held', async () => {
      expect((await rig({ paying: new Error('no node'), spendable: 1n }).holdings(SITE)).map((holding) => holding.asset.asset)).toEqual(['BTC'])
      expect((await rig({ paying: {}, spendable: 1n }).holdings(SITE)).map((holding) => holding.asset.asset)).toEqual(['BTC'])
    })
  })

  describe('the lines that say why a holding was not read', () => {
    const PAYING = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
    const port = (over: Partial<Pick<EthPort, 'chainId' | 'balance' | 'tokenBalance'>> = {}): Pick<EthPort, 'chainId' | 'address' | 'balance' | 'tokenBalance'> => ({
      chainId: async () => 1,
      address: async () => PAYING,
      balance: async () => 10n ** 18n,
      tokenBalance: async () => 25_000_000n,
      ...over
    })
    const stop = new AbortController().signal

    it('leaves one line in constant words when the wallet\'s Ethereum reads answer on another chain, and no address or amount in it', async () => {
      const logs: string[] = []
      expect(await payingBalancesOf(port({ chainId: async () => 11155111 }), SITE, 'mainnet', stop, (message) => { logs.push(message) })).toBeUndefined()
      expect(logs).toEqual(['[payments] the holdings on mainnet were not read: the wallet\'s Ethereum reads answer on another chain'])
    })

    it('reads mainnet and leaves Sepolia unread, with its line, when the node answers mainnet only and test networks are on', async () => {
      const logs: string[] = []
      const holdings = createHoldings({
        bitcoinSpendable: async () => undefined,
        testNetworks: () => true,
        log: (message) => { logs.push(message) },
        ethereumPaying: async (origin, network) => await payingBalancesOf(port(), origin, network, stop, (message) => { logs.push(message) })
      })
      const held = await holdings(SITE)
      expect(held.filter((holding) => holding.asset.asset.endsWith('@sepolia'))).toEqual([])
      expect(held.map((holding) => holding.asset.asset)).toEqual(expect.arrayContaining(['ETH', 'USDC']))
      expect(logs).toEqual(['[payments] the holdings on sepolia were not read: the wallet\'s Ethereum reads answer on another chain'])
    })

    it('leaves one line when only some balances could not be read, however many, and keeps the ones that were', async () => {
      const logs: string[] = []
      const found = await payingBalancesOf(port({ tokenBalance: async () => { throw new Error('no node') } }), SITE, 'mainnet', stop, (message) => { logs.push(message) })
      expect(found).toEqual({ ETH: 10n ** 18n })
      expect(logs).toEqual(['[payments] some balances of the paying address on mainnet could not be read'])
    })

    it('leaves no line when every balance was read', async () => {
      const logs: string[] = []
      await payingBalancesOf(port(), SITE, 'mainnet', stop, (message) => { logs.push(message) })
      expect(logs).toEqual([])
    })

    it('leaves one line in constant words when the read of the paying address failed outright, and holds no Ether for it', async () => {
      const r = rig({ paying: new Error('no node') })
      expect((await r.holdings(SITE)).map((holding) => holding.asset.asset)).toEqual([])
      expect(r.logs).toEqual(['[payments] the paying address\'s holdings on mainnet could not be read'])
    })

    it('leaves no line when the address was read and holds nothing', async () => {
      const r = rig({ paying: { mainnet: { ETH: 0n } } })
      await r.holdings(SITE)
      expect(r.logs).toEqual([])
    })
  })
})

describe('the name of the Account that answers for a code', () => {
  const serviceOf = (accounts: ReturnType<typeof freshSources>['accounts']) => ({ sources: async () => freshSources({ accounts }) })

  it('is the first Account that can serve it, named as the wallet\'s pages name it', async () => {
    const service = serviceOf([accountOffer('first', MNEMONIC, 'builtin:mnemonic', { label: 'Savings' }), accountOffer('second', MNEMONIC, 'builtin:mnemonic', { label: 'Spending', createdAt: 2 })])
    expect(await mainAccountName(service, 'BTC_0_1')).toBe('Savings')
  })

  it('names the place of an Account an installed Account keeps, and none when no Account can serve the code', async () => {
    const installed = serviceOf([accountOffer('a', MNEMONIC, 'builtin:mnemonic', { label: 'Vault', providerOrigin: 'https://vault.example' })])
    expect(await mainAccountName(installed, 'BTC_0_1')).toBe('Vault from vault.example')
    expect(await mainAccountName(serviceOf([]), 'BTC_0_1')).toBeUndefined()
  })
})
