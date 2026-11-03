import { describe, expect, it } from 'vitest'
import type { PaymentRequest } from '../../../contracts/index.js'
import { createBitcoinLinks } from '../bitcoin-link.js'
import { FRAMED_WORDS, LINK_NOTICE_TITLE, NO_AMOUNT_WORDS, NO_ROUTE_WORDS, NOT_STARTED_WORDS, PRIVATE_WORDS, UNREADABLE_WORDS } from '../bitcoin-link-plan.js'
import type { LinkNotice, LinkPaid, LinkPayer } from '../bitcoin-link-plan.js'
import type { BuiltInLinkSource } from '../../sessions/external-links.js'

const MERCHANT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const ORIGIN = 'https://shop.example'

interface Told { readonly tab: unknown, readonly origin: string, readonly notice: LinkNotice }
interface Asked { readonly from: { readonly tab: unknown, readonly origin: string }, readonly request: PaymentRequest }

function ready (options: { privateSession?: boolean, framed?: boolean, paid?: LinkPaid | (() => Promise<LinkPaid>) } = {}) {
  const tab = { id: 7 }
  const told: Told[] = []
  const asked: Asked[] = []
  const logged: string[] = []
  const payer: LinkPayer = async (from, request) => {
    asked.push({ from, request })
    const paid = options.paid ?? { kind: 'begun' }
    return typeof paid === 'function' ? await paid() : paid
  }
  const handler = createBitcoinLinks({
    tell: async (target, origin, notice) => { told.push({ tab: target, origin, notice }) },
    pay: payer,
    stillOn: () => options.framed !== true,
    privateSession: options.privateSession ?? false,
    now: () => 1_800_000_000_000,
    log: (message) => { logged.push(message) }
  })
  const settled = async (): Promise<void> => { for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setTimeout(resolve, 2)) }
  const click = async (url: string, on: object = tab): Promise<void> => { handler.open(url, { tab: on as unknown as BuiltInLinkSource['tab'], origin: ORIGIN }); await settled() }
  return { tab, told, asked, logged, click }
}

const pay = (extra = ''): string => `bitcoin:${MERCHANT}?amount=0.001${extra}`

describe('a bitcoin: link the payment sheet pays', () => {
  it('opens the sheet on the tab that held the link with the request the link makes, and says nothing more', async () => {
    const { tab, click, asked, told } = ready()
    await click(pay('&label=Order&message=1042'))
    expect(asked).toHaveLength(1)
    expect(asked[0]?.from).toEqual({ tab, origin: ORIGIN })
    expect(asked[0]?.request).toEqual({ amount: { value: '0.001', unit: 'BTC' }, accepts: [{ code: 'BTC_0_1', to: MERCHANT }], reference: 'Order: 1042' })
    expect(told).toEqual([])
  })

  it('opens nothing and tells the person in a private window', async () => {
    const { click, asked, told } = ready({ privateSession: true })
    await click(pay())
    expect(asked).toEqual([])
    expect(told[0]?.notice).toEqual({ title: LINK_NOTICE_TITLE, message: PRIVATE_WORDS })
  })

  it('opens nothing and says so for a link with no address on the chain, or no amount', async () => {
    const { click, asked, told } = ready()
    await click(`bitcoin:?lno=lno1${'q'.repeat(30)}`)
    await click(`bitcoin:${MERCHANT}`)
    expect(asked).toEqual([])
    expect(told.map((entry) => entry.notice.message)).toEqual([NO_ROUTE_WORDS, NO_AMOUNT_WORDS])
  })

  it('does not open a sheet for a link in a frame of another site', async () => {
    const { click, asked, told, logged } = ready({ framed: true })
    await click(pay())
    expect(asked).toEqual([])
    expect(told[0]?.notice.message).toBe(FRAMED_WORDS)
    expect(logged.join(' ')).toContain('frame')
  })

  it('ignores a text that is not a bitcoin: link', async () => {
    const { click, asked, told } = ready()
    await click('bitcoin:not-an-address?amount=1')
    expect(asked).toEqual([])
    expect(told).toEqual([])
  })

  it('tells the person of a request the sheet could not read and of a payment it could not start, and nothing of a sheet already up or a no', async () => {
    for (const [why, words] of [['unreadable', UNREADABLE_WORDS], ['failed', NOT_STARTED_WORDS], ['busy', undefined], ['declined', undefined]] as const) {
      const { click, told } = ready({ paid: { kind: 'refused', why } })
      await click(pay())
      expect(told.map((entry) => entry.notice.message)).toEqual(words === undefined ? [] : [words])
    }
  })

  it('takes one link at a time for a tab, and another tab\'s link meanwhile', async () => {
    const pending: Array<() => void> = []
    const { click, asked } = ready({ paid: async () => await new Promise<LinkPaid>((resolve) => { pending.push(() => { resolve({ kind: 'begun' }) }) }) })
    await click(pay())
    await click(pay('&label=again'))
    expect(asked).toHaveLength(1)
    await click(pay('&label=other'), { id: 8 })
    expect(asked).toHaveLength(2)
    for (const finish of pending) finish()
    await new Promise((resolve) => setTimeout(resolve, 5))
    await click(pay('&label=later'))
    expect(asked).toHaveLength(3)
  })
})
