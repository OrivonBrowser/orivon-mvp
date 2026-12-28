// The click behind the wallet page's send and behind a page door's payment (`window.webln.sendPayment`), over the browser's own record of the press: it
// counts as it stood when it was made, however long a Crypto takes to answer before the sheet, and it goes back when nothing was asked of the person.
import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import type { CompatTools } from '../../../broker/transport/control-ctx.js'
import type { PayeeVerdict } from '../../../payments/types.js'
import { createPopupBlocker } from '../../site-settings/popup-blocker.js'
import { TabInteraction } from '../../site-settings/tab-interaction.js'
import { OWN_SEND_ORIGIN } from '../../wallet/send-book.js'
import { offeredAssets } from '../../wallet/tests/send-asset-rows.js'
import { createDoorPay } from '../door-pay.js'
import { createOwnSends } from '../own-send.js'
import { createPayRequests } from '../pay-request.js'

const PAYEE = '0x52908400098527886E0F7030069857D2E4169EE7'
const SITE = 'https://shop.example'
const ETH = offeredAssets(true).find((asset) => asset.id === 'ETH') ?? (() => { throw new Error('no ETH') })()
const ORDER = { unit: { symbol: 'COIN', decimals: 8 }, accepts: [{ asset: { code: 'COIN_0_1', asset: 'COIN' }, amount: '0.5', to: 'payee' }], deadlineAt: 1_800_000_100_000 } as never

function setup (judgeMs = 0, verdict: PayeeVerdict = 'payable') {
  const clock = { now: 1_800_000_000_000 }
  const tab = new EventEmitter()
  const interaction = new TabInteraction<EventEmitter>(() => clock.now)
  interaction.watch(tab)
  const blocker = createPopupBlocker<EventEmitter>({ interaction, rules: {} as never, blocks: {} as never, clock: () => clock.now })
  const sheets: string[] = []
  const requests = createPayRequests({
    isTab: (sender) => sender === tab,
    personInput: () => blocker.personInput(tab),
    holdInput: () => blocker.holdInput(tab),
    watchDocument: () => () => {},
    showsWallet: () => true,
    servedUnprotected: async () => await Promise.resolve(false),
    sheet: { show: async (input) => { sheets.push(input.origin); return await Promise.resolve({ kind: 'closed' }) } },
    notify: async () => { await Promise.resolve() },
    privateSession: false,
    payee: () => async () => await Promise.resolve('payable'),
    now: () => clock.now,
    randomId: () => 'pay_1',
    log: () => {}
  })
  const send = createOwnSends({ requests, payee: () => async () => { clock.now += judgeMs; return await Promise.resolve(verdict) }, now: () => clock.now, stillOn: () => true, log: () => {}, ethereumChain: async () => await Promise.resolve(1) })
  const call = (click?: ReturnType<typeof send.takeClick>) => ({ tab, asset: ETH, amount: '0.5', account: PAYEE, facts: { rows: [], cautions: [], token: 't' }, ends: new AbortController().signal, ...(click === undefined ? {} : { click }) })
  const flush = async (): Promise<void> => { for (let at = 0; at < 6; at += 1) await new Promise((resolve) => setImmediate(resolve)) }
  return { clock, tab, requests, sheets, send, call, flush, press: () => { tab.emit('input-event', {}, { type: 'mouseDown' }) }, pressLeft: () => blocker.personInput(tab) }
}

describe('the click behind the wallet page\'s send', () => {
  it('opens the sheet though the Crypto took longer to judge the address than a click lasts', async () => {
    const w = setup(6_000)
    w.press()
    expect(await w.send.begin(w.call())).toMatchObject({ ok: true })
    await w.flush()
    expect(w.sheets).toEqual([OWN_SEND_ORIGIN])
  })

  it('counts as taken by the form before it asked anything itself', async () => {
    const w = setup()
    w.press()
    const click = w.send.takeClick(w.tab)
    expect(w.pressLeft()).toBe(false)
    w.clock.now += 6_000
    expect(await w.send.begin(w.call(click))).toMatchObject({ ok: true })
  })

  it('goes back to the page when the address cannot be paid', async () => {
    const w = setup(0, 'refused')
    w.press()
    expect(await w.send.begin(w.call())).toEqual({ ok: false, reason: 'invalid' })
    expect(w.pressLeft()).toBe(true)
  })
})

describe('the click behind a page door\'s payment', () => {
  const tools = (tab: EventEmitter): CompatTools => ({ caller: { id: tab, stillOn: () => true }, abandoned: new AbortController().signal, payGrant: async () => await Promise.resolve({ signal: new AbortController().signal, release: () => {} }) }) as unknown as CompatTools
  const BY = { name: 'Coin', codes: ['COIN_0_1' as never], strike: () => {} }

  it('opens the sheet though the Crypto took longer to order the payment than a click lasts', async () => {
    const w = setup()
    w.press()
    const click = w.requests.seeInput(w.tab)
    expect(w.pressLeft(), 'the click is still the page\'s').toBe(true)
    w.clock.now += 6_000
    // The sheet of this rig closes, which the page reads as denied.
    await expect(createDoorPay(w.requests)(SITE, ORDER, tools(w.tab), BY, click())).rejects.toMatchObject({ code: 'denied' })
    expect(w.sheets).toEqual([SITE])
  })

  it('pays one request: two made on the same click never both have it', async () => {
    const w = setup()
    w.press()
    const [first, second] = [w.requests.seeInput(w.tab), w.requests.seeInput(w.tab)]
    expect(first().fresh).toBe(true)
    expect(second().fresh).toBe(false)
  })

  it('goes back to the page when the order cannot be paid', async () => {
    const w = setup()
    w.press()
    await expect(createDoorPay(w.requests)(SITE, { unit: 'x' } as never, tools(w.tab), BY, w.requests.takeInput(w.tab))).rejects.toMatchObject({ code: 'invalid' })
    expect(w.pressLeft()).toBe(true)
  })
})
