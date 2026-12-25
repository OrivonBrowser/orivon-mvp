// The payment sheet over the facilitators the browser makes of installed integrations: what the person reads of the cost, and when the sheet they pressed Pay on is not the
// payment that would be made and is drawn again.
import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { NO_RULES } from '../../../payments/rules.js'
import type { PaymentRules } from '../../../payments/rules.js'
import type { Facilitator } from '../../../payments/facilitator.js'
import type { Route } from '../../../payments/types.js'
import { AMOUNTS_CHANGED_WORDS, PRICE_CHANGED_WORDS } from '../ask-payment.js'
import { createChannelFacilitator, createChannelMemory } from '../facilitator-channel.js'
import { ATTACKER, channelRig, CONTRACT, DAI as DAI_CONTRACT, preparedFor, quoteFor, ROW, wireAsset } from '../executors/tests/channel-rig.js'
import { ETH, hop, NOW, setup } from './ask-payment-rig.js'
import { pricesOver } from './prices.js'
import { PAYEES } from './payees.js'
import { heldCoins } from '../../../packages/wallet/btc/money/tests/held-coins.js'
import type { Ready } from './ask-payment-rig.js'

const BTC = { code: 'BTC_0_1', asset: 'BTC' }
const BTC_WIRE = { standard: 'BTC_0_1', asset: 'BTC' }
const ADDRESS = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
/** Fees are priced as the shipped build prices them: nothing but a fee of nothing. */
const unpriced = (made: Ready, rules: PaymentRules = NO_RULES): void => {
  Object.assign(made.plan, {
    supportedAssets: () => [{ asset: ETH, decimals: 18 }, { asset: { code: 'ETH_0_1', asset: 'USDC' }, decimals: 6 }, { asset: { code: 'ETH_0_1', asset: 'DAI' }, decimals: 18 }, { asset: BTC, decimals: 8 }],
    rules: () => ({ rules: () => rules, ruleContext: (unit: { symbol: string, decimals: number }) => ({ unit, priceFee: (fee: { amount: bigint }) => fee.amount === 0n ? 0n : undefined }) })
  })
}

/** Pay pressed on the row that is selected in the sheet drawn last, until the next sheet is drawn or the payment begins. */
async function press (made: Ready): Promise<void> {
  const at = made.opens.length
  const sheet = made.opens[at - 1]
  sheet?.payment.pay(made.bodyOf().selected ?? '')
  sheet?.answer('confirm')
  await made.until(() => made.opens.length > at || made.begun.length > 0)
}

/** A facilitator paid by a Bitcoin deposit, priced at 12 sat/vB, whose page answers `prepare` as it is told. */
function deposits (prepare: (leg: Record<string, string>) => Record<string, unknown>) {
  const world = { strikes: [] as string[], prepared: 0 }
  const row: IntegrationEntry = { ...ROW, declaration: { id: 'testswap', name: 'Test Swap', type: 'payment', legs: ['swap:BTC>USDC'] } }
  const facilitator = createChannelFacilitator({
    entry: () => row,
    call: async (fn, args) => {
      if (fn === 'prepare') { world.prepared += 1; return prepare(args[0] as Record<string, string>) }
      const { amount } = args[0] as { amount: string }
      return { legs: [{
        from: BTC_WIRE, to: wireAsset('USDC'), mechanism: 'swap', input: '100000', output: amount, fee: { asset: BTC_WIRE, amount: '500' }, expiresAt: NOW + 120_000, duration: { expected: 600, worst: 7_200 },
        custody: 'network', whoCanStop: ['network'], ifItFails: 'The vault sends it back.', contracts: [], steps: 1, shape: 'deposit', memoBytes: 40, feeRate: 12
      }] }
    },
    payee: PAYEES,
    memory: createChannelMemory(() => NOW),
    now: () => NOW,
    strike: (reason) => { world.strikes.push(reason) },
    price: pricesOver({ bitcoinFeeRate: async () => 4 })('https://shop.eth')
  })
  return { world, facilitator }
}
const depositAt = (leg: Record<string, unknown>, feeRate: number): Record<string, unknown> => ({ input: leg['input'], output: leg['output'], fee: leg['fee'], target: ADDRESS, steps: [{ kind: 'deposit', to: ADDRESS, amount: leg['input'], memo: '=:ETH.USDC:0xabc', feeRate }] })

const sheetOf = (facilitators: Facilitator[], rules?: PaymentRules) => {
  const made = setup({ held: [{ asset: ETH, balance: 10n ** 22n }, heldCoins([10 ** 8])], only: () => facilitators })
  unpriced(made, rules)
  return made
}

describe('what a way to pay through an installed facilitator costs', () => {
  const free = () => {
    const r = channelRig()
    r.world.quote = () => [quoteFor('ETH', { fee: { asset: wireAsset('ETH'), amount: '0' } })]
    return r
  }

  it('is the network cost of its transactions when the facilitator says its own fee is none', async () => {
    const made = sheetOf([free().facilitator])
    const result = made.shown()
    await made.until(() => made.opens.length > 0)
    // 700,000 gas at 30 gwei.
    expect(made.bodyOf().routes.map((row) => row.fee)).toEqual(['fee 0.021 ETH'])
    made.opens[0]?.answer('reject')
    await result
  })

  it('is the facilitator\'s own fee and the network cost together, each in the coin it is paid in', async () => {
    const swap = channelRig()
    const made = sheetOf([swap.facilitator, deposits((leg) => depositAt(leg, 12)).facilitator])
    const result = made.shown()
    await made.until(() => made.opens.length > 0)
    // 12 sat/vB over the allowance of 200 vB and a data output of 40 bytes (51 vB with its value and its length), beside 500 sats of the facilitator's.
    expect(made.bodyOf().routes.map((row) => row.fee).sort()).toEqual(['fee 0.00003512 BTC', 'fee 0.9 USDC + 0.021 ETH'])
    made.opens[0]?.answer('reject')
    await result
  })

  it('is held to a max-fee rule even when the facilitator says none, and a cost that cannot be priced breaks it', async () => {
    const made = sheetOf([free().facilitator], { ...NO_RULES, ethereum: [{ kind: 'max-fee', limit: '5.00' }] })
    const result = made.shown()
    await made.until(() => made.opens.length > 0)
    expect(made.bodyOf().routes).toMatchObject([{ broken: 'breaks your rule: fee at most 5.00' }])
    expect(made.bodyOf().selected).toBeUndefined()
    made.opens[0]?.answer('reject')
    await result
  })
})

describe('a sheet that is no longer the payment', () => {
  it('is drawn again with the new cost, and no strike, when the deposit asks a dearer rate than it was priced at, and is paid at that rate once the person pays it', async () => {
    const d = deposits((leg) => depositAt(leg, 500))
    const made = sheetOf([d.facilitator])
    const result = made.shown()
    await made.until(() => made.opens.length > 0)
    expect(made.bodyOf().routes.map((row) => row.fee)).toEqual(['fee 0.00003512 BTC'])
    await press(made)
    expect(made.begun).toHaveLength(0)
    expect(made.bodyOf().notice).toBe(AMOUNTS_CHANGED_WORDS)
    expect(made.bodyOf().routes.map((row) => row.fee)).toEqual(['fee 0.00126 BTC'])
    await press(made)
    await result
    expect(made.begun).toHaveLength(1)
    expect(made.begun[0]?.first.deposit?.feeRate).toBe(500)
    expect(d.world.strikes).toEqual([])
  })

  it('is drawn again with the new amounts, and no strike, when the page answers a new price and nothing to sign', async () => {
    const d = deposits((leg) => leg['input'] === '100000' ? { input: '101000', output: leg['output'], fee: { asset: BTC_WIRE, amount: '1500' }, target: '', steps: [] } : depositAt(leg, 12))
    const made = sheetOf([d.facilitator])
    const result = made.shown()
    await made.until(() => made.opens.length > 0)
    await press(made)
    expect(made.begun).toHaveLength(0)
    expect(made.bodyOf().notice).toMatch(/ It now takes 0\.00101 BTC \(Bitcoin\), not 0\.001 BTC \(Bitcoin\)\.$/)
    expect(made.bodyOf().routes.map((row) => row.fee)).toEqual(['fee 0.00004512 BTC'])
    await press(made)
    await result
    expect(made.begun[0]).toMatchObject({ legs: [{ input: 101_000n }], first: { input: 101_000n, deposit: { to: ADDRESS } } })
    expect(d.world.strikes).toEqual([])
  })

  it('is drawn again, scored again, when a later step names other contracts at Pay than the ones it was scored by', async () => {
    const r = channelRig()
    let named = [DAI_CONTRACT, CONTRACT]
    r.world.quote = (request) => (request['from'] as { asset: string }).asset === 'DAI' ? [quoteFor('DAI', { contracts: named })] : []
    const made = sheetOf([hop('hop-a', 'ETH', 'DAI', { expected: 60, worst: 600 }), r.facilitator])
    const scored: string[][] = []
    Object.assign(made.plan, { scores: { rate: async (routes: readonly Route[]) => { scored.push([...(routes[0]?.legs[1]?.contracts ?? [])]); return routes } } })
    const result = made.shown()
    await made.until(() => made.opens.length > 0)
    named = [DAI_CONTRACT, CONTRACT, ATTACKER]
    await press(made)
    expect(made.begun).toHaveLength(0)
    expect(made.bodyOf().notice).toBe(PRICE_CHANGED_WORDS)
    expect(scored).toEqual([[DAI_CONTRACT, CONTRACT], [DAI_CONTRACT, CONTRACT, ATTACKER]])
    await press(made)
    await result
    expect(made.begun[0]?.legs[1]?.contracts).toEqual([DAI_CONTRACT, CONTRACT, ATTACKER])
  })
})

describe('the contracts a leg may be signed for', () => {
  it('stay the ones of the quote the person was shown while it lasts, whatever a second quote of the same amounts names', async () => {
    const r = channelRig()
    r.world.from = 'DAI'
    const { leg } = await r.confirm()
    r.world.quote = () => [quoteFor('DAI', { contracts: [DAI_CONTRACT, CONTRACT, ATTACKER] })]
    const again = (await r.facilitator.quote(r.request()))[0]
    expect(again?.contracts).toContain(ATTACKER)
    const toStranger = (contract: string) => { const answer = preparedFor('DAI'); const steps = answer['steps'] as Array<Record<string, unknown>>; return { ...answer, target: contract, steps: [steps[0], { ...steps[1], request: { ...(steps[1]?.['request'] as object), to: contract } }, steps[2]] } }
    r.world.prepare = () => toStranger(ATTACKER)
    await expect(r.facilitator.prepare(leg, { destination: ATTACKER })).rejects.toThrow()
    r.world.prepare = () => preparedFor('DAI')
    await expect(r.facilitator.prepare(leg, { destination: ATTACKER })).resolves.toBeDefined()
    expect(r.world.calls.at(-1)?.args[0]).toMatchObject({ contracts: [DAI_CONTRACT, CONTRACT] })
    r.world.prepare = () => toStranger(ATTACKER)
    await expect(r.facilitator.prepare({ ...leg, contracts: again?.contracts ?? [] }, { destination: ATTACKER })).resolves.toBeDefined()
  })
})
