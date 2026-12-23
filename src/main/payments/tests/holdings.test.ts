import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../../../payments/assets.js'
import { MNEMONIC, accountOffer, freshSources } from '../../../wallet/tests/fixtures.js'
import { createHoldings, mainAccountName, mostOf, payingBalancesOf, spendableAt } from '../holdings.js'
import type { PayingReads, Spendable } from '../holdings.js'
import type { CryptoMoney } from '../../wallet/crypto-money.js'
import type { PayingSource } from '../../wallet/paying-source.js'

const SITE = 'https://shop.eth'
const SOURCES = [{ path: 'm/1', address: 'one' }, { path: 'm/2', address: 'two' }]
function rig (over: { spendable?: bigint | Error | null | Spendable, paying?: Record<string, Record<string, bigint> | undefined> | Error, testNetworks?: boolean } = {}) {
  const payings: string[] = []
  const spendables: string[] = []
  const logs: string[] = []
  const holdings = createHoldings({
    log: (message) => { logs.push(message) },
    testNetworks: () => over.testNetworks === true,
    bitcoinSpendable: async (origin) => { spendables.push(origin); if (over.spendable instanceof Error) throw over.spendable; return typeof over.spendable === 'bigint' ? { units: over.spendable, sources: SOURCES } : over.spendable ?? undefined },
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
      { asset: BITCOIN_ASSET, balance: 57_000n, sources: SOURCES }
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

  describe('the Bitcoin a payment can spend, by the count of its Crypto', () => {
    const place = (address: string) => ({ path: 'm', address })
    const places = { paying: [place('paying'), place('change')], every: [place('paying'), place('change'), place('refund')] }
    const never = new AbortController().signal
    type Held = Awaited<ReturnType<CryptoMoney['holdings']>>
    const money = (answer: (addresses: string) => bigint | undefined | Promise<Held>) => ({
      holdings: async (sources: Parameters<CryptoMoney['holdings']>[0]): Promise<Held> => {
        const units = answer(sources.map((source) => source.address).join(' '))
        if (typeof units === 'object') return await units
        return units === undefined ? { ok: false, reason: 'unavailable' } : { ok: true, value: { reads: [], holdings: [{ asset: 'BTC', units: units + 5n, spendable: units, proven: false }] } }
      }
    })

    it('is what is spendable at every place, with the places the planner asks about again', async () => {
      expect(await spendableAt(money((at) => at === 'paying change refund' ? 90n : 40n), places, 'BTC', never)).toEqual({ units: 90n, sources: places.every })
    })

    it('is what the paying places hold when a receiving address cannot be read, or not before the budget ends, and nothing when they cannot', async () => {
      expect(await spendableAt(money((at) => at === 'paying change' ? 40n : undefined), places, 'BTC', never)).toEqual({ units: 40n, sources: places.paying })
      expect(await spendableAt(money((at) => at === 'paying change' ? 40n : new Promise(() => {})), places, 'BTC', AbortSignal.timeout(20))).toEqual({ units: 40n, sources: places.paying })
      expect(await spendableAt(money(() => undefined), places, 'BTC', never)).toBeUndefined()
    })

    it('asks what a payment can carry with the memo by its size, and a later one with what is on its way and the margin it is reserved at', async () => {
      const asked: unknown[] = []
      const cost = (answer: Awaited<ReturnType<CryptoMoney['cost']>>): Pick<CryptoMoney, 'cost'> => ({ cost: async (...given) => { asked.push(given); return await Promise.resolve(answer) } })
      const yes = cost({ ok: true, value: { ok: true, fee: 1n, reserve: 1n, most: 77n } })
      expect(await mostOf(yes, { asset: BITCOIN_ASSET, sources: SOURCES, feeRate: 12, memoBytes: 3 })).toBe(77n)
      expect(await mostOf(yes, { asset: BITCOIN_ASSET, sources: SOURCES, feeRate: 12, arriving: 500n })).toBe(77n)
      expect(asked).toEqual([
        [[{ kind: 'deposit', amount: '1', feeRate: '12', memo: 'xxx' }], SOURCES, undefined],
        [[{ kind: 'deposit', amount: '1', feeRate: '12' }], SOURCES, { arriving: 500n, margin: 50 }]
      ])
      asked.length = 0
      expect(await mostOf(yes, { asset: BITCOIN_ASSET, sources: SOURCES })).toBe(77n)
      expect(asked).toEqual([[[{ kind: 'deposit', amount: '1' }], SOURCES, undefined]])
      expect(await mostOf(cost({ ok: false, reason: 'unavailable' }), { asset: BITCOIN_ASSET, sources: SOURCES, feeRate: 12 })).toBeUndefined()
      expect(await mostOf(cost({ ok: true, value: { ok: false, reason: 'fee-unreadable' } }), { asset: BITCOIN_ASSET, sources: SOURCES, feeRate: 12 })).toBeUndefined()
      expect(await mostOf(cost({ ok: true, value: { ok: true, fee: 1n, reserve: 1n } }), { asset: BITCOIN_ASSET, sources: SOURCES, feeRate: 12 })).toBeUndefined()
    })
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
    const FROM: PayingSource = { path: 'm', scheme: 'ecdsa', address: PAYING, receive: [], key: async () => null }
    const HELD: Readonly<Record<string, bigint>> = { ETH: 10n ** 18n, USDC: 25_000_000n, USDT: 25_000_000n, DAI: 25_000_000n, WETH: 25_000_000n }
    const reads = (held: Readonly<Record<string, bigint>> = HELD, chain = 1): PayingReads & { readonly asked: unknown[] } => {
      const asked: unknown[] = []
      return {
        asked,
        chainId: async () => chain,
        source: async () => FROM,
        money: (code) => ({
          holdings: async (sources, assets) => {
            asked.push([code, sources.map((each) => each.address), assets])
            return { ok: true, value: { reads: [], holdings: assets.flatMap((asset) => held[asset] === undefined ? [] : [{ asset, units: held[asset], proven: true }]) } }
          }
        })
      }
    }
    const stop = new AbortController().signal

    it('asks the coin\'s Crypto for each asset by itself, at the address the wallet pays from and no other', async () => {
      const mainnet = reads()
      expect(await payingBalancesOf(mainnet, 'mainnet', stop)).toEqual(HELD)
      expect(mainnet.asked).toEqual(['ETH', 'USDC', 'USDT', 'DAI', 'WETH'].map((asset) => ['ETH_0_1', [PAYING], [asset]]))
      const sepolia = reads({ 'ETH@sepolia': 2n, 'USDC@sepolia': 3n }, 11155111)
      expect(await payingBalancesOf(sepolia, 'sepolia', stop)).toEqual({ ETH: 2n, USDC: 3n })
    })

    it('holds nothing while no Crypto of the coin is on', async () => {
      expect(await payingBalancesOf({ ...reads(), money: () => undefined }, 'mainnet', stop)).toBeUndefined()
    })

    it('leaves one line in constant words when the wallet\'s Ethereum reads answer on another chain, and no address or amount in it', async () => {
      const logs: string[] = []
      expect(await payingBalancesOf(reads(HELD, 11155111), 'mainnet', stop, (message) => { logs.push(message) })).toBeUndefined()
      expect(logs).toEqual(['[payments] the holdings on mainnet were not read: the wallet\'s Ethereum reads answer on another chain'])
    })

    it('reads mainnet and leaves Sepolia unread, with its line, when the node answers mainnet only and test networks are on', async () => {
      const logs: string[] = []
      const holdings = createHoldings({
        bitcoinSpendable: async () => undefined,
        testNetworks: () => true,
        log: (message) => { logs.push(message) },
        ethereumPaying: async (_origin, network) => await payingBalancesOf(reads(), network, stop, (message) => { logs.push(message) })
      })
      const held = await holdings(SITE)
      expect(held.filter((holding) => holding.asset.asset.endsWith('@sepolia'))).toEqual([])
      expect(held.map((holding) => holding.asset.asset)).toEqual(expect.arrayContaining(['ETH', 'USDC']))
      expect(logs).toEqual(['[payments] the holdings on sepolia were not read: the wallet\'s Ethereum reads answer on another chain'])
    })

    it('leaves one line when only some balances could not be read, however many, and keeps the ones that were', async () => {
      const logs: string[] = []
      const found = await payingBalancesOf(reads({ ETH: 10n ** 18n }), 'mainnet', stop, (message) => { logs.push(message) })
      expect(found).toEqual({ ETH: 10n ** 18n })
      expect(logs).toEqual(['[payments] some balances of the paying address on mainnet could not be read'])
    })

    it('leaves no line when every balance was read', async () => {
      const logs: string[] = []
      await payingBalancesOf(reads(), 'mainnet', stop, (message) => { logs.push(message) })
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
