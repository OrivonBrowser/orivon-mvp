// Every asset the send form offers can be sent: its amount is read by the gate, and the wallet's transfer integration plans a route for it, and no asset it does not offer has a route. The door
// is the real one over the real gate, the planner the real one over the real transfer integration, and the chain both read is the real read over the payments' ports; only the payment sheet,
// the tab and what the browser's Ethereum answers are stood in for.
import { describe, expect, it } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { directSupportedAssets } from '../../../payments/assets.js'
import { NO_RULES } from '../../../payments/rules.js'
import { hold } from '../../../payments/tests/fixtures.js'
import type { PaymentAsk } from '../../../payments/types.js'
import type { SendAsset } from '../../wallet/send-assets.js'
import { OWN_SEND_ORIGIN } from '../../wallet/send-book.js'
import { sendRequests } from '../../wallet/wallet-send-domain.js'
import type { InternalCaller } from '../../pages/internal-ipc.js'
import { transferFacilitator, TRANSFER_ID } from '../../../packages/wallet/transfer/tests/transfer-facilitator.js'
import { createRouterPorts } from '../executors/router-ports.js'
import type { RouterPortsDeps } from '../executors/router-ports.js'
import { chainReadOf, createOwnSends } from '../own-send.js'
import { readOffer } from '../pay-offer.js'
import type { PayOffer } from '../pay-offer.js'
import { createPayRequests } from '../pay-request.js'
import type { PaymentSheetResult } from '../pay-sheet.js'
import { planRoutes } from '../payment-plan.js'
import type { PlanServices } from '../payment-plan.js'
import { PAYEES } from './payees.js'
import { heldCoins, mostHeld } from '../../../packages/wallet/btc/money/tests/held-coins.js'
import { offeredAssets, DECLARED } from '../../wallet/tests/send-asset-rows.js'

const TO = '0x52908400098527886E0F7030069857D2E4169EE7'
const BTC_TO = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
const NOW = 1_800_000_000_000

const tick = async (): Promise<void> => { await new Promise((resolve) => setImmediate(resolve)); await new Promise((resolve) => setImmediate(resolve)) }

/** What the gate hands the sheet for a send of `asset`, through the real door; the sheet answers nothing. */
async function throughTheDoor (asset: SendAsset, amount: string): Promise<{ readonly offer: PayOffer, readonly ask: PaymentAsk } | { readonly refused: string }> {
  const tab = { name: 'wallet tab' }
  const shown: Array<{ offer: PayOffer, ask: PaymentAsk }> = []
  const requests = createPayRequests({
payee: () => PAYEES,     isTab: (sender) => sender === tab,
    watchDocument: () => () => {},
    servedUnprotected: async () => false,
    showsWallet: () => true,
    personInput: () => true,
    holdInput: () => () => () => {},
    sheet: { show: async (call) => { shown.push({ offer: call.offer, ask: call.ask }); return await new Promise<PaymentSheetResult>(() => {}) } },
    notify: async () => {},
    privateSession: false,
    now: () => NOW,
    randomId: () => 'pay_1',
    log: () => {}
  })
  const door = createOwnSends({ payee: () => PAYEES, requests, now: () => NOW, stillOn: () => true, log: () => {}, ethereumChain: chainReadOf(reads(MAINNET)) })
  const began = await door.begin({ tab, asset, amount, account: asset.kind === 'bitcoin' ? BTC_TO : TO, facts: { rows: [], cautions: [], token: 'send-token' }, ends: new AbortController().signal })
  if (!began.ok) return { refused: began.reason }
  await tick()
  const [first] = shown
  if (first === undefined) return { refused: 'no sheet' }
  return first
}

const MAINNET = 1
const SEPOLIA = 11_155_111

/** The payments' reads of the browser's Ethereum and Bitcoin as the router answers them, with the chain the browser's Ethereum is on (null: nothing answers). */
function reads (chain: number | null): ReturnType<typeof createRouterPorts> {
  const callInternal = (async (_principal: string, _code: string, fn: string) => {
    switch (fn) {
      case 'chainId':
        if (chain === null) throw fail('unavailable', 'no node answers')
        return chain
      case 'gasPrice': return '0x77359400'
      case 'maxPriorityFeePerGas': return '0x3b9aca00'
      case 'estimateFees': return { fast: 12 }
      default: throw fail('unavailable', 'not asked in this test')
    }
  }) as unknown as RouterPortsDeps['callInternal']
  return createRouterPorts({ callInternal, provenRead: async () => { throw new Error('not asked in this test') } })
}

/** The real transfer integration, reading the chain the way it does for a send of the wallet page, the person holding plenty of everything. */
function planning (chain: number | null): PlanServices {
  const ports = reads(chain)(OWN_SEND_ORIGIN)
  const cancel = new AbortController().signal
  const direct = transferFacilitator({ now: () => NOW, testNetworks: () => true, receiptsProvable: () => true, ethereumChain: async () => await ports.eth.chainId(cancel).catch((): null => null), ethereumFees: async () => ({ maxFeePerGas: 3_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n }), bitcoinFeeRate: async () => await ports.btc.feeRate(cancel) }, OWN_SEND_ORIGIN)
  const supported = directSupportedAssets(true)
  return {
    facilitators: () => [direct],
    supportedAssets: () => supported,
    holdings: async () => supported.map((each) => each.asset.code === 'BTC_0_1' ? heldCoins([10 ** 12]) : hold(each.asset, 10n ** 30n)),
    most: async (_origin, asked) => await mostHeld(asked),
    rules: () => ({ rules: () => NO_RULES, ruleContext: (unit) => ({ unit, priceFee: () => 0n }) }),
    scores: { rate: async (routes) => routes },
    now: () => NOW,
    codeAt: async () => false
  }
}

/** The wallet page's send form over the real door, asked what it offers (and asked for assets it does not) while the browser's Ethereum is on `chain`. */
function form (chain: number | null) {
  const door = createOwnSends({ payee: () => PAYEES, requests: {} as never, now: () => NOW, stillOn: () => true, log: () => {}, ethereumChain: chainReadOf(reads(chain)) })
  const handle = sendRequests({
    assets: () => DECLARED,
    testNetworks: () => true,
    ethereumChain: async () => await door.ethereumChain(),
    from: async () => undefined,
    lookups: { lookup: async () => ({ refused: 'unavailable' }), drop: () => {}, held: () => undefined, recheck: async () => 'unread', pin: () => undefined },
    book: () => undefined,
    door: () => door,
    now: () => NOW,
    pageGone: () => {}
  })
  const caller = { page: 'wallet', contents: {} } as unknown as InternalCaller
  return {
    ask: async (command: Record<string, unknown>): Promise<any> => await handle(command, caller),
    offered: async (): Promise<SendAsset[]> => {
      const { assets } = await handle({ type: 'send.context' }, caller) as { assets: Array<{ id: string }> }
      return offeredAssets(true).filter((asset) => assets.some((offered) => offered.id === asset.id))
    }
  }
}

describe('every asset of the send form', () => {
  const assets = offeredAssets(true)

  it('lists the five tokens and coins of mainnet, the two of Sepolia and Bitcoin when test networks are on', () => {
    expect(assets.map((each) => each.id)).toEqual(['ETH', 'USDC', 'USDT', 'DAI', 'WETH', 'ETH@sepolia', 'USDC@sepolia', 'BTC'])
  })

  describe.each([
    [MAINNET, ['ETH', 'USDC', 'USDT', 'DAI', 'WETH', 'BTC']],
    [SEPOLIA, ['ETH@sepolia', 'USDC@sepolia', 'BTC']]
  ] as const)('while the browser\'s Ethereum is on chain %i', (chain, offeredIds) => {
    it('is offered the assets of that chain and Bitcoin, and no others', async () => {
      expect((await form(chain).offered()).map((each) => each.id)).toEqual(offeredIds)
    })

    it.each(assets.map((each) => [each.id, each] as const))('%s: the gate reads the amount, and the transfer integration plans one route that pays it exactly when the form offers it', async (_id, asset) => {
      const offered = (await form(chain).offered()).some((each) => each.id === asset.id)
      const amount = asset.decimals >= 6 ? '1.5' : '0.001'
      const through = await throughTheDoor(asset, amount)
      if ('refused' in through) throw new Error(`the door refused ${asset.id}: ${through.refused}`)
      expect(through.offer.accepts).toHaveLength(1)
      expect(through.offer.accepts[0]?.asset).toEqual(asset.ref)
      const planned = await planRoutes(planning(chain), OWN_SEND_ORIGIN, through.ask, new AbortController().signal, () => TO)
      expect(planned.routes.map((route) => route.legs.map((leg) => [leg.facilitator, leg.mechanism, leg.from.asset, leg.to.asset]))).toEqual(offered ? [[[TRANSFER_ID, 'transfer', asset.ref.asset, asset.ref.asset]]] : [])
    })
  })

  it('is offered Bitcoin alone when the browser\'s Ethereum answers no chain', async () => {
    expect((await form(null).offered()).map((each) => each.id)).toEqual(['BTC'])
  })

  it('refuses a lookup in an asset it is not offered, whichever chain, as an asset the form does not know', async () => {
    expect(await form(MAINNET).ask({ type: 'send.lookup', text: 'shop.alt', asset: 'ETH@sepolia' })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await form(SEPOLIA).ask({ type: 'send.lookup', text: 'shop.alt', asset: 'USDT' })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await form(null).ask({ type: 'send.lookup', text: 'shop.alt', asset: 'ETH' })).toEqual({ ok: false, reason: 'invalid-request' })
  })

  it('leaves a site\'s units as they were: a page cannot ask to be paid in USDT, DAI or WETH', async () => {
    for (const unit of ['USDT', 'DAI', 'WETH']) {
      expect(await readOffer({ amount: { value: '1', unit }, accepts: [{ code: 'ETH_0_1', asset: unit, to: TO }] }, NOW, PAYEES)).toMatchObject({ ok: false })
    }
  })
})
