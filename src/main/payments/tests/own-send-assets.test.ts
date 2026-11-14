// Every asset the send form offers can be sent: its amount is read by the gate, and the built-in direct transfer plans a route for it. The door is the real one over the real gate,
// and the planner is the real one over the real direct transfer; only the payment sheet, the tab and the network are stood in for.
import { describe, expect, it } from 'vitest'
import { directSupportedAssets } from '../../../payments/assets.js'
import { createDirectTransferFacilitator } from '../../../payments/facilitators/direct-transfer.js'
import { NO_RULES } from '../../../payments/rules.js'
import { hold } from '../../../payments/tests/fixtures.js'
import type { PaymentAsk } from '../../../payments/types.js'
import { sendAssets } from '../../wallet/send-assets.js'
import type { SendAsset } from '../../wallet/send-assets.js'
import { createOwnSends } from '../own-send.js'
import { readOffer } from '../pay-offer.js'
import type { PayOffer } from '../pay-offer.js'
import { createPayRequests } from '../pay-request.js'
import type { PaymentSheetResult } from '../pay-sheet.js'
import { planRoutes } from '../payment-plan.js'
import type { PlanServices } from '../payment-plan.js'

const TO = '0x52908400098527886E0F7030069857D2E4169EE7'
const BTC_TO = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
const NOW = 1_800_000_000_000

const tick = async (): Promise<void> => { await new Promise((resolve) => setImmediate(resolve)); await new Promise((resolve) => setImmediate(resolve)) }

/** What the gate hands the sheet for a send of `asset`, through the real door; the sheet answers nothing. */
async function throughTheDoor (asset: SendAsset, amount: string): Promise<{ readonly offer: PayOffer, readonly ask: PaymentAsk } | { readonly refused: string }> {
  const tab = { name: 'wallet tab' }
  const shown: Array<{ offer: PayOffer, ask: PaymentAsk }> = []
  const requests = createPayRequests({
    isTab: (sender) => sender === tab,
    watchDocument: () => () => {},
    servedUnprotected: async () => false,
    showsWallet: () => true,
    personInput: () => true,
    spendInput: () => () => {},
    sheet: { show: async (call) => { shown.push({ offer: call.offer, ask: call.ask }); return await new Promise<PaymentSheetResult>(() => {}) } },
    notify: async () => {},
    privateSession: false,
    now: () => NOW,
    randomId: () => 'pay_1',
    log: () => {}
  })
  const door = createOwnSends({ requests, now: () => NOW, stillOn: () => true, log: () => {} })
  const began = await door.begin({ tab, asset, amount, account: asset.kind === 'bitcoin' ? BTC_TO : TO, facts: { rows: [], cautions: [], token: 'send-token' }, ends: new AbortController().signal })
  if (!began.ok) return { refused: began.reason }
  await tick()
  const [first] = shown
  if (first === undefined) return { refused: 'no sheet' }
  return first
}

/** The real direct transfer over a chain that answers for `chainId`, the person holding plenty of everything. */
function planning (chainId: number): PlanServices {
  const direct = createDirectTransferFacilitator({
    now: () => NOW,
    testNetworks: () => true,
    receiptsProvable: () => true,
    ethereumChain: async () => chainId,
    ethereumFees: async () => ({ maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n }),
    bitcoinFeeRate: async () => 10
  })
  const supported = directSupportedAssets(true)
  return {
    facilitators: () => [direct],
    supportedAssets: () => supported,
    holdings: async () => supported.map((each) => hold(each.asset, each.asset.code === 'BTC_0_1' ? 10n ** 12n : 10n ** 30n)),
    rules: () => ({ rules: () => NO_RULES, ruleContext: (unit) => ({ unit, priceFee: () => 0n }) }),
    scores: { rate: async (routes) => routes },
    now: () => NOW,
    codeAt: async () => false
  }
}

describe('every asset of the send form', () => {
  const assets = sendAssets(true)

  it('offers the five tokens and coins of mainnet, the two of Sepolia and Bitcoin', () => {
    expect(assets.map((each) => each.id)).toEqual(['ETH', 'USDC', 'USDT', 'DAI', 'WETH', 'ETH@sepolia', 'USDC@sepolia', 'BTC'])
  })

  it.each(assets.map((each) => [each.id, each] as const))('%s: the gate reads the amount and the direct transfer plans one route that pays it', async (_id, asset) => {
    const amount = asset.decimals >= 6 ? '1.5' : '0.001'
    const through = await throughTheDoor(asset, amount)
    if ('refused' in through) throw new Error(`the door refused ${asset.id}: ${through.refused}`)
    expect(through.offer.accepts).toHaveLength(1)
    expect(through.offer.accepts[0]?.asset).toEqual(asset.ref)
    const planned = await planRoutes(planning(asset.chainId ?? 1), 'orivon://wallet', through.ask, new AbortController().signal)
    expect(planned.routes.map((route) => route.legs.map((leg) => [leg.facilitator, leg.mechanism, leg.from.asset, leg.to.asset]))).toEqual([[['builtin:direct-transfer', 'transfer', asset.ref.asset, asset.ref.asset]]])
  })

  it('leaves a site\'s units as they were: a page cannot ask to be paid in USDT, DAI or WETH', () => {
    for (const unit of ['USDT', 'DAI', 'WETH']) {
      expect(readOffer({ amount: { value: '1', unit }, accepts: [{ code: 'ETH_0_1', asset: unit, to: TO }] }, NOW)).toMatchObject({ ok: false })
    }
  })
})
