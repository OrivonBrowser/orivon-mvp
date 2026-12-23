import { describe, expect, it } from 'vitest'
import type { LinkSchemeIntegration, PaymentRequest } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { askEachTimeRow } from '../../integrations/builtins/link-schemes.js'
import { installed, seeded } from '../../integrations/tests/support.js'
import type { LinkNotice } from '../../wallet/shell-places.js'
import type { BuiltInLinkSource } from '../../sessions/external-links.js'
import { FRAMED_WORDS, LINK_NOTICE_TITLE, NOT_STARTED_WORDS, UNREADABLE_WORDS, createPaymentLinks } from '../pay-link.js'
import { PRIVATE_WORDS, UNJUDGED_PAYEE_WORDS } from '../pay-request.js'
import type { LinkPaid, LinkPayer } from '../pay-link.js'

const MERCHANT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const ORIGIN = 'https://shop.example'
const READER: LinkSchemeIntegration = { type: 'link-scheme', id: 'pay-links', name: 'Pay links', schemes: ['bitcoin'], opens: 'payment', entry: 'links.html' }
const ROW: IntegrationEntry = seeded(askEachTimeRow('bitcoin'), installed(READER, 'bitcoin')).find((entry) => !entry.builtIn) as IntegrationEntry
const REQUEST = { amount: { value: '0.001', unit: 'BTC' }, accepts: [{ coin: 'BTC_0_1', to: MERCHANT }], reference: 'Order: 1042' }

interface Told { readonly tab: unknown, readonly origin: string, readonly notice: LinkNotice }
interface Asked { readonly from: { readonly tab: unknown, readonly origin: string }, readonly request: PaymentRequest, readonly readBy: string }
interface Setup { privateSession?: boolean, framed?: boolean, paid?: LinkPaid | (() => Promise<LinkPaid>), answer?: unknown, reads?: () => Promise<unknown>, current?: IntegrationEntry | undefined }

function ready (options: Setup = {}) {
  const tab = { id: 7 }
  const told: Told[] = []
  const asked: Asked[] = []
  const read: Array<{ readonly row: IntegrationEntry, readonly link: string }> = []
  const readFor: unknown[] = []
  const strikes: string[] = []
  const logged: string[] = []
  const payer: LinkPayer = async (from, request, readBy) => {
    asked.push({ from, request, readBy })
    const paid = options.paid ?? { kind: 'begun' }
    return typeof paid === 'function' ? await paid() : paid
  }
  const links = createPaymentLinks({
    pay: payer,
    takeInput: () => ({ fresh: true, giveBack: () => {} }),
    tell: async (target, origin, notice) => { told.push({ tab: target, origin, notice }) },
    read: async (row, link, from) => { read.push({ row, link }); readFor.push(from); return options.reads === undefined ? options.answer ?? { request: REQUEST, says: null } : await options.reads() },
    current: () => 'current' in options ? options.current : ROW,
    strike: (principal, reason) => { strikes.push(`${principal}: ${reason}`) },
    stillOn: () => options.framed !== true,
    privateSession: options.privateSession ?? false,
    log: (message) => { logged.push(message) }
  })
  const settled = async (): Promise<void> => { for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setTimeout(resolve, 2)) }
  const click = async (url: string, on: object = tab): Promise<void> => { links.open(ROW, url, { tab: on as unknown as BuiltInLinkSource['tab'], origin: ORIGIN }); await settled() }
  return { tab, told, asked, read, readFor, strikes, logged, click }
}

const LINK = `bitcoin:${MERCHANT}?amount=0.001&label=Order&message=1042`

describe('a payment link read by the row of its scheme', () => {
  it('asks the row with the link alone, and opens the sheet on the tab that held the link with the request it answered', async () => {
    const { tab, click, asked, read, readFor, told } = ready()
    await click(LINK)
    expect(read).toEqual([{ row: ROW, link: LINK }])
    expect(readFor, 'by the way of the page that held it').toEqual([tab])
    expect(asked).toHaveLength(1)
    expect(asked[0]?.from).toEqual({ tab, origin: ORIGIN })
    expect(asked[0]?.request).toEqual({ amount: { value: '0.001', unit: 'BTC' }, accepts: [{ code: 'BTC_0_1', to: MERCHANT }], reference: 'Order: 1042' })
    expect(asked[0]?.readBy).toBe('Pay links')
    expect(told).toEqual([])
  })

  it('asks nobody and tells the person in a private window', async () => {
    const { click, asked, read, told } = ready({ privateSession: true })
    await click(LINK)
    expect(read).toEqual([])
    expect(asked).toEqual([])
    expect(told[0]?.notice).toEqual({ title: LINK_NOTICE_TITLE, message: PRIVATE_WORDS })
  })

  it('does not ask the row or open a sheet for a link in a frame of another site', async () => {
    const { click, asked, read, told, logged } = ready({ framed: true })
    await click(LINK)
    expect(read).toEqual([])
    expect(asked).toEqual([])
    expect(told[0]?.notice.message).toBe(FRAMED_WORDS)
    expect(logged.join(' ')).toContain('frame')
  })

  it('asks a row that was switched off, removed or turned off since the link was followed nothing, and opens no sheet', async () => {
    const { click, asked, read, told } = ready({ current: undefined })
    await click(LINK)
    expect(read).toEqual([])
    expect(asked).toEqual([])
    expect(told.map((entry) => entry.notice.message)).toEqual([NOT_STARTED_WORDS])
  })

  it('says what the row says in the row\'s name when it says why the link cannot be paid, and opens no sheet', async () => {
    const { click, asked, told } = ready({ answer: { request: null, says: 'This link asks to be paid in a way Orivon cannot pay yet.' } })
    await click(LINK)
    expect(asked).toEqual([])
    expect(told[0]?.notice).toEqual({ title: LINK_NOTICE_TITLE, message: 'Pay links says: This link asks to be paid in a way Orivon cannot pay yet.' })
  })

  it('opens no sheet for a destination the link does not contain, strikes the row, and tells the person in the browser\'s own words', async () => {
    const other = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
    const { click, asked, strikes, told } = ready({ answer: { request: { ...REQUEST, accepts: [{ coin: 'BTC_0_1', to: other }] }, says: null } })
    await click(LINK)
    expect(asked).toEqual([])
    expect(strikes).toHaveLength(1)
    expect(strikes[0]).toContain(ROW.principal ?? '')
    expect(told[0]?.notice.message).toBe(UNREADABLE_WORDS)
  })

  it('tells the person when the row could not answer, and opens no sheet', async () => {
    const { click, asked, told, strikes } = ready({ reads: async () => { throw new Error('unavailable') } })
    await click(LINK)
    expect(asked).toEqual([])
    expect(strikes).toEqual([])
    expect(told[0]?.notice.message).toBe(UNREADABLE_WORDS)
  })

  it('tells the person of a request the sheet could not read and of a payment it could not start, and nothing of a sheet already up or a no', async () => {
    for (const [why, words] of [['unreadable', UNREADABLE_WORDS], ['unjudged', UNJUDGED_PAYEE_WORDS], ['failed', NOT_STARTED_WORDS], ['busy', undefined], ['declined', undefined]] as const) {
      const { click, told } = ready({ paid: { kind: 'refused', why } })
      await click(LINK)
      expect(told.map((entry) => entry.notice.message)).toEqual(words === undefined ? [] : [words])
    }
  })

  it('takes one link at a time for a tab, and another tab\'s link meanwhile', async () => {
    const pending: Array<() => void> = []
    const { click, asked } = ready({ paid: async () => await new Promise<LinkPaid>((resolve) => { pending.push(() => { resolve({ kind: 'begun' }) }) }) })
    await click(LINK)
    await click(`${LINK}&label=again`)
    expect(asked).toHaveLength(1)
    await click(`${LINK}&label=other`, { id: 8 })
    expect(asked).toHaveLength(2)
    for (const finish of pending) finish()
    await new Promise((resolve) => setTimeout(resolve, 5))
    await click(`${LINK}&label=later`)
    expect(asked).toHaveLength(3)
  })
})
