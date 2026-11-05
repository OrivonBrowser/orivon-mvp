import { describe, expect, it } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { BITCOIN_ASSET, ethereumAsset } from '../../../payments/assets.js'
import { emptyTriageState } from '../../../wallet/address-groups.js'
import type { BalanceQuery, BalanceSnapshot, ChainBalance } from '../../wallet/balances.js'
import { MNEMONIC, accountOffer, freshSources } from '../../../wallet/tests/fixtures.js'
import { createHoldings, mainAccountName } from '../holdings.js'

const SITE = 'https://shop.eth'
const ready = (units: bigint): ChainBalance => ({ state: 'ready', units, badge: { kind: 'verified' } })

function rig (over: { spendable?: bigint | Error | null, testNetworks?: boolean, account?: boolean, snapshots?: Record<string, Partial<BalanceSnapshot>>, tokens?: Record<string, Record<string, ChainBalance>> } = {}) {
  const queries: BalanceQuery[] = []
  const holdings = createHoldings({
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
    ...(over.spendable === undefined ? {} : { bitcoinSpendable: async () => { if (over.spendable instanceof Error) throw over.spendable; return over.spendable ?? undefined } })
  })
  return { holdings, queries }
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

  it('holds no Bitcoin when the coins a payment spends cannot be read, never a zero or the balance reader\'s total', async () => {
    const snapshots = { mainnet: { bitcoin: ready(50_000n) } }
    expect(await rig({ snapshots, spendable: new Error('no node') }).holdings(SITE)).toEqual([])
    expect(await rig({ snapshots, spendable: null }).holdings(SITE)).toEqual([])
    expect(await rig({ snapshots, spendable: 0n }).holdings(SITE)).toEqual([])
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
