import { describe, expect, it } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { BITCOIN_ASSET, ethereumAsset } from '../../../payments/assets.js'
import { encodeAddress } from '../../../wallet/btc/btc-address.js'
import { MAX_ADDRESSES, emptyTriageState, takeUnusedIndex } from '../../../wallet/address-groups.js'
import type { TriageState } from '../../../wallet/address-groups.js'
import { createWalletBalances } from '../../wallet/balances.js'
import type { SpendableBitcoin } from '../../wallet/bitcoin-own-coins.js'
import type { BalanceDeps, BalanceQuery, BalanceSnapshot, ChainBalance } from '../../wallet/balances.js'
import { MNEMONIC, accountOffer, freshSources } from '../../../wallet/tests/fixtures.js'
import { createHoldings, mainAccountName, payingBalancesOf } from '../holdings.js'
import type { EthPort } from '../executors/ports.js'

const SITE = 'https://shop.eth'
const ready = (units: bigint): ChainBalance => ({ state: 'ready', units, badge: { kind: 'verified' } })

function rig (over: { spendable?: bigint | Error | null | SpendableBitcoin, paying?: Record<string, Record<string, bigint> | undefined> | Error, testNetworks?: boolean, account?: boolean, snapshots?: Record<string, Partial<BalanceSnapshot>>, tokens?: Record<string, Record<string, ChainBalance>> } = {}) {
  const queries: BalanceQuery[] = []
  const payings: string[] = []
  const logs: string[] = []
  const holdings = createHoldings({
    log: (message) => { logs.push(message) },
    balances: () => ({
      read: async (query) => {
        queries.push(query)
        return { ethereum: { state: 'none' }, bitcoin: { state: 'none' }, prices: {}, ...over.snapshots?.[query.network] }
      },
      peekTokens: (query) => over.tokens?.[query.network] ?? {}
    }),
    account: async () => over.account === false ? undefined : { accountKey: 'builtin\nmain', derive: async () => null },
    triage: emptyTriageState,
    testNetworks: () => over.testNetworks === true,
    ...(over.spendable === undefined ? {} : { bitcoinSpendable: async () => { if (over.spendable instanceof Error) throw over.spendable; return typeof over.spendable === 'bigint' ? { units: over.spendable, coins: [] } : over.spendable ?? undefined } }),
    ...(over.paying === undefined ? {} : { ethereumPaying: async (origin: string, network: string) => { payings.push(`${origin} ${network}`); if (over.paying instanceof Error) throw over.paying; return over.paying?.[network] } })
  })
  return { holdings, queries, payings, logs }
}

describe('what the person holds, for the planner', () => {
  it('reads as the payments principal for the paying site, with the tokens, and lists what each node answered', async () => {
    const r = rig({
      snapshots: { mainnet: { ethereum: ready(10n ** 18n), bitcoin: ready(50_000n) } },
      tokens: { mainnet: { USDC: ready(25_000_000n), USDT: { state: 'none' }, DAI: ready(0n), WETH: { state: 'pending' } } }
    })
    expect(await r.holdings(SITE)).toEqual([
      { asset: ethereumAsset('mainnet', 'ETH'), balance: 10n ** 18n },
      { asset: ethereumAsset('mainnet', 'USDC'), balance: 25_000_000n },
      { asset: BITCOIN_ASSET, balance: 50_000n }
    ])
    expect(r.queries).toHaveLength(1)
    expect(r.queries[0]).toMatchObject({ principal: PAYMENTS_PRINCIPAL, onBehalfOf: SITE, network: 'mainnet', tokens: true, accountKey: 'builtin\nmain' })
  })

  it('reads Sepolia only while test networks are on, and holds no Bitcoin there', async () => {
    const snapshots = { mainnet: { bitcoin: ready(1n) }, sepolia: { ethereum: ready(5n), bitcoin: ready(9n) } }
    const tokens = { sepolia: { USDC: ready(3n) } }
    const off = rig({ snapshots, tokens })
    expect((await off.holdings(SITE)).map((holding) => holding.asset.asset)).toEqual(['BTC'])
    expect(off.queries.map((query) => query.network)).toEqual(['mainnet'])
    const on = rig({ snapshots, tokens, testNetworks: true })
    expect((await on.holdings(SITE)).map((holding) => holding.asset.asset)).toEqual(['BTC', 'ETH@sepolia', 'USDC@sepolia'])
    expect(on.queries.map((query) => query.network)).toEqual(['mainnet', 'sepolia'])
  })

  it('holds as Bitcoin what a payment can spend, and not what the balance reader shows beyond it: a refund at an address of the person\'s own is in the popover\'s total and not here', async () => {
    const popover = { mainnet: { bitcoin: ready(50_000n + 900_000n) } }
    expect(await rig({ snapshots: popover, spendable: 57_000n }).holdings(SITE)).toEqual([{ asset: BITCOIN_ASSET, balance: 57_000n }])
    expect((await rig({ snapshots: popover }).holdings(SITE)).find((holding) => holding.asset.asset === 'BTC')?.balance).toBe(950_000n)
  })

  it('leaves the Bitcoin chain out of the balance read while the spendable reader answers for Bitcoin, and reads it when nothing else does', async () => {
    const wired = rig({ spendable: 1n })
    await wired.holdings(SITE)
    expect(wired.queries[0]?.chains).toEqual(['ethereum'])
    const bare = rig()
    await bare.holdings(SITE)
    expect(bare.queries[0]?.chains).toBeUndefined()
  })

  it('sends no Bitcoin read of the balance reader on a cold read, however many addresses were taken for refunds, and asks the spendable reader once', async () => {
    let triage: TriageState = { ...emptyTriageState(), next: { BTC_0_1: MAX_ADDRESSES } }
    for (let taken = 0; taken < 40; taken++) {
      const made = takeUnusedIndex(triage, 'BTC_0_1')
      if (!made.ok) throw new Error(made.reason)
      triage = made.state
    }
    const routed: string[] = []
    const derived: string[] = []
    const balances = createWalletBalances({
      nodesFor: (code) => code === 'ETH_NET_0_1' ? [{ id: 'node', name: 'A node' }] : [{ id: 'esplora', name: 'Esplora' }],
      lightClientId: 'light-client',
      callInternal: (async (_principal: string, code: string, fn: string) => {
        routed.push(`${code}:${fn}`)
        if (fn === 'getBalance') return '0x1'
        if (fn === 'getUTXOs') return [{ txid: 'a', index: 0, sats: 1, height: 1 }]
        throw new Error('not answered')
      }) as BalanceDeps['callInternal'],
      provenRead: async () => { throw new Error('the light client is not among the nodes') },
      levelOf: () => null,
      track: () => ({ id: 1, end: () => {} }),
      waitWords: () => 'Asking the node',
      now: () => 1_000_000
    })
    const spendable: string[] = []
    const holdings = createHoldings({
      balances: () => balances,
      account: async () => ({ accountKey: 'builtin\nmain', derive: async (code, index) => { derived.push(`${code}:${String(index)}`); return `${code}${String(index)}` } }),
      triage: () => triage,
      testNetworks: () => false,
      bitcoinSpendable: async (origin) => { spendable.push(origin); return { units: 5_000n, coins: [] } }
    })
    expect(await holdings(SITE)).toEqual([{ asset: ethereumAsset('mainnet', 'ETH'), balance: BigInt(MAX_ADDRESSES) }, { asset: BITCOIN_ASSET, balance: 5_000n }])
    expect(routed.filter((call) => call.startsWith('BTC'))).toEqual([])
    expect(derived.filter((call) => call.startsWith('BTC'))).toEqual([])
    expect(routed.filter((call) => call === 'ETH_NET_0_1_READONLY:getBalance')).toHaveLength(MAX_ADDRESSES)
    expect(spendable).toEqual([SITE])
  })

  it('holds no Bitcoin when the coins a payment spends cannot be read, never a zero or the balance reader\'s total', async () => {
    const snapshots = { mainnet: { bitcoin: ready(50_000n) } }
    expect(await rig({ snapshots, spendable: new Error('no node') }).holdings(SITE)).toEqual([])
    expect(await rig({ snapshots, spendable: null }).holdings(SITE)).toEqual([])
    expect(await rig({ snapshots, spendable: 0n }).holdings(SITE)).toEqual([])
  })

  it('carries the coins a payment would spend, so the planner can price its inputs, and holds none of a set the wallet\'s build would refuse', async () => {
    const snapshots = { mainnet: { bitcoin: ready(50_000n) } }
    const segwit = encodeAddress(Uint8Array.from([0x00, 0x14, ...new Array<number>(20).fill(1)]), 'mainnet') ?? ''
    const taproot = encodeAddress(Uint8Array.from([0x51, 0x20, ...new Array<number>(32).fill(2)]), 'mainnet') ?? ''
    const coin = (sats: number, address: string) => ({ txid: 'aa'.repeat(32), index: sats, sats, address })
    const same = await rig({ snapshots, spendable: { units: 30_000n, coins: [coin(20_000, segwit), coin(10_000, segwit)] } }).holdings(SITE)
    expect(same).toEqual([{ asset: BITCOIN_ASSET, balance: 30_000n, coins: { sats: [20_000, 10_000], kind: 'p2wpkh' } }])
    const tapped = await rig({ snapshots, spendable: { units: 5_000n, coins: [coin(5_000, taproot)] } }).holdings(SITE)
    expect(tapped).toEqual([{ asset: BITCOIN_ASSET, balance: 5_000n, coins: { sats: [5_000], kind: 'p2tr' } }])
    // Coins of two kinds are no holding: the wallet's build spends only from addresses of the kind of the one it pays from, and refuses a mix.
    const mixed = await rig({ snapshots, spendable: { units: 30_000n, coins: [coin(20_000, segwit), coin(10_000, taproot)] } }).holdings(SITE)
    expect(mixed).toEqual([])
  })

  describe('the Ether and the tokens of the address a payment is paid from', () => {
    const popover = { mainnet: { ethereum: ready(10n ** 18n), bitcoin: ready(50_000n) } }
    const tokens = { mainnet: { USDC: ready(25_000_000n) } }

    it('are those of that address alone: what the balance reader sums over the main addresses is not held, since no payment is paid from the others', async () => {
      const r = rig({ snapshots: popover, tokens, paying: { mainnet: { ETH: 3n * 10n ** 15n, USDC: 7n, DAI: 9n } } })
      expect(await r.holdings(SITE)).toEqual([
        { asset: ethereumAsset('mainnet', 'ETH'), balance: 3n * 10n ** 15n },
        { asset: ethereumAsset('mainnet', 'USDC'), balance: 7n },
        { asset: ethereumAsset('mainnet', 'DAI'), balance: 9n },
        { asset: BITCOIN_ASSET, balance: 50_000n }
      ])
      expect(r.payings).toEqual([SITE + ' mainnet'])
      expect(r.queries[0]?.chains).toEqual(['bitcoin'])
    })

    it('hold Ether at no address of the person\'s but the paying one as nothing, and a symbol that could not be read as no holding, never zero', async () => {
      const second = rig({ snapshots: popover, tokens, paying: { mainnet: { ETH: 0n, USDC: 5n } } })
      expect((await second.holdings(SITE)).map((holding) => holding.asset.asset)).toEqual(['USDC', 'BTC'])
      const unreadable = rig({ snapshots: popover, tokens, paying: { mainnet: { USDC: 5n } } })
      expect((await unreadable.holdings(SITE)).map((holding) => holding.asset.asset)).toEqual(['USDC', 'BTC'])
    })

    it('are no holding when the address cannot be read or the wallet is not on the network, and the balance reader\'s sum is not put in their place', async () => {
      expect((await rig({ snapshots: popover, tokens, paying: new Error('no node') }).holdings(SITE)).map((holding) => holding.asset.asset)).toEqual(['BTC'])
      expect((await rig({ snapshots: popover, tokens, paying: {} }).holdings(SITE)).map((holding) => holding.asset.asset)).toEqual(['BTC'])
    })

    it('are asked for Sepolia only while test networks are on', async () => {
      const paying = { mainnet: { ETH: 1n }, sepolia: { ETH: 2n } }
      const off = rig({ paying })
      expect((await off.holdings(SITE)).map((holding) => holding.asset.asset)).toEqual(['ETH'])
      expect(off.payings).toEqual([SITE + ' mainnet'])
      const on = rig({ paying, testNetworks: true })
      expect((await on.holdings(SITE)).map((holding) => holding.asset.asset)).toEqual(['ETH', 'ETH@sepolia'])
    })

    it('send no balance read at all when the spendable reader answers for Bitcoin as well, and read Bitcoin alone when it does not', async () => {
      const both = rig({ paying: { mainnet: { ETH: 1n } }, spendable: 5_000n })
      await both.holdings(SITE)
      expect(both.queries).toEqual([])
      const bitcoinFromReader = rig({ paying: { mainnet: { ETH: 1n } }, snapshots: popover })
      await bitcoinFromReader.holdings(SITE)
      expect(bitcoinFromReader.queries[0]?.chains).toEqual(['bitcoin'])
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
        balances: () => ({ read: async () => ({ ethereum: { state: 'none' }, bitcoin: { state: 'none' }, prices: {} }), peekTokens: () => ({}) }),
        account: async () => ({ accountKey: 'builtin\nmain', derive: async () => null }),
        triage: emptyTriageState,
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

  it('holds nothing when the wallet has no account to read', async () => {
    const r = rig({ account: false })
    expect(await r.holdings(SITE)).toEqual([])
    expect(r.queries).toEqual([])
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
