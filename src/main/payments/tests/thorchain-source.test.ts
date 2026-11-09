import { BOLTZ_FACILITATOR_ID } from '../../../payments/facilitators/boltz.js'
import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { checkQuotedLeg } from '../../../payments/check-quote.js'
import { THORCHAIN_ID } from '../../../payments/facilitators/thorchain.js'
import { UNISWAP_ID } from '../../../payments/facilitators/uniswap.js'
import { emptyTriageState } from '../../../wallet/address-groups.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'
import { PAYMENT_KEY } from '../facilitator-registry.js'
import { createPaymentsServices } from '../payments-subsystem.js'
import type { PaymentsOptions } from '../payments-subsystem.js'

const SITE = 'https://shop.eth'
const thorchain: IntegrationEntry = { id: THORCHAIN_ID, type: 'payment', key: PAYMENT_KEY, builtIn: true, name: 'THORChain (built in)', scope: 'browser', state: 'on', order: 0, installedAt: 0 }
const BTC = { code: 'BTC_0_1', asset: 'BTC' }
const ETH = { code: 'ETH_0_1', asset: 'ETH' }
const BTC_VAULT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const ROUTER = '0xD37BbE5744D730a1d98d8DC97c42F0Ca46aD7146'

const vault = (chain: string, address: string, router: string | null): unknown => ({ chain, address, router, halted: false, globalTradingPaused: false, chainTradingPaused: false, chainLpActionsPaused: false, gasRate: '3', gasRateUnits: 'satsperbyte', outboundFee: '1000', dustThreshold: '1000', agreedBy: ['First', 'Second'] })

/** What the node standard answers, in the text form it uses on the wire: two units of Ether out for each unit of Bitcoin in. */
function node (asked: Array<{ principal: string, code: string, fn: string, args: readonly unknown[], onBehalfOf?: string }>) {
  return (async (principal: string, code: string, fn: string, args: readonly unknown[], options: { onBehalfOf?: string }) => {
    asked.push({ principal, code, fn, args, ...(options.onBehalfOf === undefined ? {} : { onBehalfOf: options.onBehalfOf }) })
    if (fn === 'chainId') return 1
    if (fn === 'estimateFees') return { fast: 5 }
    if (fn === 'inboundAddresses') return [vault('BTC', BTC_VAULT, null), vault('ETH', '0x4444444444444444444444444444444444444444', ROUTER)]
    if (fn === 'quote') {
      const amount = BigInt((args[0] as { amount: string }).amount)
      const out = amount * 2n
      return { expectedAmountOut: out.toString(), fees: { asset: 'ETH.ETH', affiliate: '0', outbound: '0', liquidity: '0', total: '1000', slippageBps: 1, totalBps: 2 }, expiresAt: 1_800_000_900_000, inboundAddress: BTC_VAULT, router: null, memo: null, dustThreshold: '1000', recommendedMinAmountIn: '2000', recommendedGasRate: '3', gasRateUnits: 'satsperbyte', inboundConfirmationSeconds: 600, outboundDelaySeconds: 24, totalSwapSeconds: 630 }
    }
    throw new Error('no')
  }) as never
}

function services (over: Partial<PaymentsOptions> = {}) {
  const asked: Parameters<typeof node>[0] = []
  const options: PaymentsOptions = {
    privateSession: false,
    entries: () => [thorchain],
    callInternal: () => node(asked),
    provenRead: () => undefined,
    readers: () => undefined,
    triage: emptyTriageState,
    testNetworks: () => false,
    receiptsProvable: () => true,
    now: () => 1_800_000_000_000,
    monotonic: () => 0,
    ...over
  }
  return { services: createPaymentsServices(options), asked }
}

describe('THORChain among the payment facilitators', () => {
  it('is a built-in row of the payment type, after the direct transfer, on from the first start', () => {
    const rows = describeBuiltins({ modules: [] }).filter((row) => row.type === 'payment')
    expect(rows.map((row) => row.id)).toEqual(['builtin:direct-transfer', BOLTZ_FACILITATOR_ID, THORCHAIN_ID, UNISWAP_ID])
    expect(rows[2]).toEqual({ builtIn: true, id: THORCHAIN_ID, type: 'payment', key: 'payment', name: 'THORChain (built in)', installedAt: 0, icon: 'thorchain', uses: expect.any(Array) })
  })

  it('quotes by reading the node standard as the payments principal for the paying site, and sends it neither a destination nor a refund address', async () => {
    const r = services()
    const [facilitator] = r.services.facilitators(SITE)
    expect(facilitator?.id).toBe(THORCHAIN_ID)
    const quoted = await facilitator?.quote({ from: BTC, to: ETH, amount: 10n ** 17n })
    expect(quoted).toHaveLength(1)
    // The deposit is a Bitcoin payment with a memo: the quote states the rate it is built at, the higher of the wallet's (5) and the vault's (3), and the memo's room.
    expect(quoted?.[0]).toMatchObject({ mechanism: 'swap', custody: 'network', network: { kind: 'bitcoin', rate: 5, dataBytes: 80 } })
    const reads = r.asked.filter((call) => call.code === 'THORNODE_NET_0_1')
    expect(reads.map((call) => call.fn)).toContain('quote')
    for (const call of reads) expect(call).toMatchObject({ principal: 'internal:payments', onBehalfOf: SITE })
    for (const call of reads.filter((entry) => entry.fn === 'quote')) {
      expect(Object.keys(call.args[0] as object).sort()).toEqual(['amount', 'fromAsset', 'toAsset'])
    }
  })

  it('reads the code of an Ether payout\'s destination through the light client as the paying site, and refuses a contract', async () => {
    const reads: Array<{ fn: string, args: readonly unknown[], onBehalfOf: string | undefined }> = []
    const r = services({ provenRead: () => async (fn, args, options) => { reads.push({ fn, args, onBehalfOf: options.onBehalfOf }); return { value: Uint8Array.of(0x60, 0x80), proven: true } } })
    const [facilitator] = r.services.facilitators(SITE)
    const request = { from: BTC, to: ETH, amount: 10n ** 17n }
    const [quoted] = (await facilitator?.quote(request)) ?? []
    const checked = quoted === undefined || facilitator === undefined ? undefined : checkQuotedLeg(quoted, request, facilitator, 1_800_000_000_000, { maxQuoteLifetimeMs: 1_200_000 })
    if (checked === undefined || !('leg' in checked)) throw new Error('the quote was dropped')
    const payee = '0x2222222222222222222222222222222222222222'
    await expect(facilitator?.prepare(checked.leg, { destination: payee })).rejects.toMatchObject({ reason: 'destination' })
    expect(reads).toEqual([{ fn: 'getCode', args: [payee, 'latest'], onBehalfOf: SITE }])
  })

  it('offers Bitcoin, Ether and USDC to start from, and an executor for its legs', () => {
    const r = services()
    expect(r.services.supportedAssets().map((entry) => entry.asset.asset)).toEqual(['BTC', 'ETH', 'USDC'])
    expect(r.services.executorFor(THORCHAIN_ID)?.id).toBe('thorchain')
    expect(r.services.executorFor('builtin:other')).toBeUndefined()
  })

  it('offers nothing while the light client is off, in a private session, or when the person turned it off', async () => {
    const off = services({ receiptsProvable: () => false })
    const [facilitator] = off.services.facilitators(SITE)
    await expect(facilitator?.quote({ from: BTC, to: ETH, amount: 10n ** 17n })).resolves.toEqual([])
    expect(off.asked.filter((call) => call.code === 'THORNODE_NET_0_1')).toEqual([])
    const privateSession = services({ privateSession: true })
    expect(privateSession.services.facilitators(SITE)).toEqual([])
    expect(privateSession.services.executorFor(THORCHAIN_ID)).toBeUndefined()
    expect(services({ entries: () => [{ ...thorchain, state: 'off' }] }).services.facilitators(SITE)).toEqual([])
  })
})
