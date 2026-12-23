// The click that followed a payment link, over the browser's own record of the press: it counts as it stood when the link was followed, however long the row that reads the link and the Crypto that
// judges its address take to answer, as they do right after a start of the browser; and it goes back to the page when nothing came of the link.
import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import type { LinkSchemeIntegration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { PayeeVerdict } from '../../../payments/types.js'
import { askEachTimeRow } from '../../integrations/builtins/link-schemes.js'
import { installed, seeded } from '../../integrations/tests/support.js'
import type { BuiltInLinkSource } from '../../sessions/external-links.js'
import { createPopupBlocker } from '../../site-settings/popup-blocker.js'
import { TabInteraction } from '../../site-settings/tab-interaction.js'
import { createLinkPayer, createPaymentLinks, UNREADABLE_WORDS } from '../pay-link.js'
import { createPayRequests, UNJUDGED_PAYEE_WORDS } from '../pay-request.js'

const PAYEE = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const ORIGIN = 'https://shop.example'
const READER: LinkSchemeIntegration = { type: 'link-scheme', id: 'pay-links', name: 'Pay links', schemes: ['bitcoin'], opens: 'payment', entry: 'links.html' }
const ROW = seeded(askEachTimeRow('bitcoin'), installed(READER, 'bitcoin')).find((entry) => !entry.builtIn) as IntegrationEntry
const REQUEST = { amount: { value: '0.001', unit: 'BTC' }, accepts: [{ coin: 'BTC_0_1', to: PAYEE }] }

function setup (over: { readonly readMs?: number, readonly judgeMs?: number, readonly verdict?: PayeeVerdict, readonly answer?: unknown } = {}) {
  const clock = { now: 1_800_000_000_000 }
  const tab = new EventEmitter()
  const interaction = new TabInteraction<EventEmitter>(() => clock.now)
  interaction.watch(tab)
  const blocker = createPopupBlocker<EventEmitter>({ interaction, rules: {} as never, blocks: {} as never, clock: () => clock.now })
  const sheets: string[] = []
  const told: string[] = []
  /** Whether a pop-up of the page could have used the click while the address was judged. */
  const usable: boolean[] = []
  const requests = createPayRequests({
    isTab: (sender) => sender === tab,
    personInput: () => blocker.personInput(tab),
    spendInput: () => blocker.spendInput(tab),
    watchDocument: () => () => {},
    servedUnprotected: async () => await Promise.resolve(false),
    sheet: { show: async (input) => { sheets.push(input.offer.accepts[0]?.to ?? ''); return await Promise.resolve({ kind: 'closed' }) } },
    notify: async (_tab, _origin, words) => { told.push(words); await Promise.resolve() },
    privateSession: false,
    payee: () => async () => await Promise.resolve('payable'),
    now: () => clock.now,
    randomId: () => 'pay_1',
    log: () => {}
  })
  const links = createPaymentLinks({
    pay: createLinkPayer({ requests, payee: () => async () => { usable.push(blocker.personInput(tab)); clock.now += over.judgeMs ?? 0; return await Promise.resolve(over.verdict ?? 'payable') }, now: () => clock.now, stillOn: () => true, log: () => {} }),
    takeInput: (from) => requests.takeInput(from),
    tell: async (_tab, _origin, notice) => { told.push(notice.message); await Promise.resolve() },
    read: async () => { clock.now += over.readMs ?? 0; return await Promise.resolve(over.answer ?? { request: REQUEST, says: null }) },
    current: () => ROW,
    strike: () => {},
    stillOn: () => true,
    privateSession: false,
    log: () => {}
  })
  const follow = async (): Promise<void> => {
    links.open(ROW, `bitcoin:${PAYEE}?amount=0.001`, { tab: tab as unknown as BuiltInLinkSource['tab'], origin: ORIGIN })
    for (let at = 0; at < 6; at += 1) await new Promise((resolve) => setImmediate(resolve))
  }
  return { sheets, told, usable, follow, press: () => { tab.emit('input-event', {}, { type: 'mouseDown' }) }, pressLeft: () => blocker.personInput(tab) }
}

describe('the click that followed a payment link', () => {
  it('opens the sheet though the row and the Crypto took longer to answer than a click lasts', async () => {
    const w = setup({ readMs: 4_000, judgeMs: 6_000 })
    w.press()
    await w.follow()
    expect(w.sheets).toEqual([PAYEE])
    expect(w.told).toEqual([])
    expect(w.pressLeft()).toBe(false)
  })

  it('is spent from the moment the link is followed, so no pop-up of the page takes it meanwhile', async () => {
    const w = setup()
    w.press()
    await w.follow()
    expect(w.usable).toEqual([false])
    expect(w.sheets).toEqual([PAYEE])
  })

  it('ends in words, not in silence, when nobody could judge the address, and goes back to the page', async () => {
    const w = setup({ judgeMs: 1_000, verdict: 'unjudged' })
    w.press()
    await w.follow()
    expect(w.sheets).toEqual([])
    expect(w.told).toEqual([UNJUDGED_PAYEE_WORDS])
    expect(w.pressLeft()).toBe(true)
  })

  it.each<[string, Parameters<typeof setup>[0], string]>([
    ['the row answers nothing that is a payment', { answer: { request: null, says: null } }, UNREADABLE_WORDS],
    ['the Crypto refuses the address', { verdict: 'refused' }, UNREADABLE_WORDS],
    ['the row says why it cannot be paid', { answer: { request: null, says: 'This link asks for too much.' } }, 'Pay links says: This link asks for too much.']
  ])('goes back to the page when %s', async (_name, over, words) => {
    const w = setup(over)
    w.press()
    await w.follow()
    expect(w.told).toEqual([words])
    expect(w.pressLeft()).toBe(true)
  })

  it('is needed: a link a script followed by itself opens nothing and says nothing', async () => {
    const w = setup()
    await w.follow()
    expect(w.sheets).toEqual([])
    expect(w.told).toEqual([])
  })
})
