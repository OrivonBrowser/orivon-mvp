// The gate's one exception: a send the person made in the wallet page. Only main sets `own`, and the gate itself checks that the tab shows the wallet page.
import { describe, expect, it, vi } from 'vitest'
import type { PayGrant } from '../../../broker/transport/pay-host.js'
import type { PaymentRequest } from '../../../contracts/index.js'
import { OWN_SEND_ORIGIN } from '../../wallet/send-book.js'
import type { OwnSendFacts } from '../../wallet/send-door.js'
import { createPayRequests } from '../pay-request.js'
import type { InternalBegin } from '../pay-request.js'
import { readOffer } from '../pay-offer.js'
import type { PaymentEnd, PaymentSheetResult } from '../pay-sheet.js'

const SITE = 'https://shop.example'
const TO = '0x52908400098527886E0F7030069857D2E4169EE7'
const REQUEST: PaymentRequest = { amount: { value: '0.5', unit: 'ETH' }, accepts: [{ code: 'ETH_0_1', to: TO }] }
const FACTS: OwnSendFacts = { rows: [{ label: 'Account', value: TO }], cautions: [], token: 'send-token' }

const tick = async (): Promise<void> => { await new Promise((resolve) => setImmediate(resolve)); await new Promise((resolve) => setImmediate(resolve)) }

function setup (over: { showsWallet?: boolean } = {}) {
  const tab = { name: 'tab' }
  const input = { fresh: true, spent: 0, given: 0 }
  const shown: Array<{ origin: string, own?: OwnSendFacts, onConfirm?: () => void, unprotected: boolean, signal: AbortSignal }> = []
  const opened: Array<(result: PaymentSheetResult) => void> = []
  const trust = { reads: 0 }
  const notices: Array<{ origin: string, words: string }> = []
  const listeners = new Set<() => void>()
  const wallet = { shows: over.showsWallet !== false }
  const requests = createPayRequests({
    isTab: (sender) => sender === tab,
    watchDocument: (_tab, onChange) => { listeners.add(onChange); return () => { listeners.delete(onChange) } },
    servedUnprotected: async () => { trust.reads += 1; return true },
    showsWallet: () => wallet.shows,
    personInput: () => input.fresh,
    spendInput: () => { input.spent += 1; input.fresh = false; return () => { input.given += 1; input.fresh = true } },
    sheet: {
      show: vi.fn(async (call: { origin: string, own?: OwnSendFacts, onConfirm?: () => void, unprotected: boolean, signal: AbortSignal }) => {
        shown.push(call)
        return await new Promise<PaymentSheetResult>((resolve) => { opened.push(resolve) })
      })
    },
    notify: async (_tab, origin, words) => { notices.push({ origin, words }) },
    privateSession: false,
    now: () => 1_800_000_000_000,
    randomId: () => 'pay_1',
    log: () => {}
  })
  const read = readOffer(REQUEST, 1_800_000_000_000)
  if (!read.ok) throw new Error(read.message)
  const grants: PayGrant[] = []
  const never = new AbortController().signal
  const own = (over: Partial<InternalBegin> = {}) => requests.beginInternal({
    origin: OWN_SEND_ORIGIN, sender: tab, offer: read.offer, ask: read.ask, own: FACTS,
    grant: async () => { const grant = { signal: never, release: vi.fn() } satisfies PayGrant; grants.push(grant); return grant },
    abandoned: never, ...over
  })
  return { tab, input, shown, opened, trust, notices, listeners, wallet, requests, own, read, grants, never }
}

describe('an own send at the gate', () => {
  it('passes a tab that shows the wallet page, is never marked unprotected and never asks what served the page', async () => {
    const w = setup()
    const { id } = await w.own()
    await tick()
    expect(id).toBe('pay_1')
    expect(w.trust.reads).toBe(0)
    expect(w.shown).toHaveLength(1)
    expect(w.shown[0]).toMatchObject({ origin: OWN_SEND_ORIGIN, unprotected: false, own: FACTS })
  })

  it('is refused unavailable when the tab does not show the wallet page, with the person\'s click given back', async () => {
    const w = setup({ showsWallet: false })
    await expect(w.own()).rejects.toMatchObject({ code: 'unavailable' })
    expect(w.shown).toHaveLength(0)
    expect(w.input.spent).toBe(0)
  })

  it('is refused unavailable for any origin but the wallet page\'s, whichever tab it is asked on', async () => {
    const w = setup()
    await expect(w.own({ origin: SITE })).rejects.toMatchObject({ code: 'unavailable' })
    await expect(w.own({ origin: 'orivon://settings' })).rejects.toMatchObject({ code: 'unavailable' })
    expect(w.shown).toHaveLength(0)
  })

  it('is refused unavailable from a sender that is no tab', async () => {
    const w = setup()
    await expect(w.own({ sender: { name: 'a hidden child host' } })).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('still needs the person\'s click in that tab: denied without it, and nothing is shown', async () => {
    const w = setup()
    w.input.fresh = false
    await expect(w.own()).rejects.toMatchObject({ code: 'denied' })
    expect(w.shown).toHaveLength(0)
  })

  it('still allows one sheet per tab: a second own send waits for the first', async () => {
    const w = setup()
    await w.own()
    await tick()
    w.input.fresh = true
    await expect(w.own()).rejects.toMatchObject({ code: 'limit' })
  })

  it('still ends closed, with its sheet taken down, when the tab commits another document', async () => {
    const w = setup()
    const { id } = await w.own()
    await tick()
    for (const listener of [...w.listeners]) listener()
    expect(w.shown[0]?.signal.aborted).toBe(true)
    w.opened[0]?.({ kind: 'closed' })
    await tick()
    expect(await w.requests.status({ origin: OWN_SEND_ORIGIN, id, abandoned: new AbortController().signal })).toEqual({ status: 'denied' })
  })

  it('says why a send was taken down while it was asked, when whoever took it down gave words: the person reads them on the tab', async () => {
    const w = setup()
    const ends = new AbortController()
    const { id } = await w.own({ grant: async () => ({ signal: ends.signal, release: vi.fn() }) })
    await tick()
    ends.abort('This name was looked up too long ago: look it up again.')
    expect(w.shown[0]?.signal.aborted).toBe(true)
    w.opened[0]?.({ kind: 'closed' })
    await tick()
    expect(w.notices).toEqual([{ origin: OWN_SEND_ORIGIN, words: 'This name was looked up too long ago: look it up again.' }])
    expect(await w.requests.status({ origin: OWN_SEND_ORIGIN, id, abandoned: new AbortController().signal })).toEqual({ status: 'denied' })
  })

  it('takes the sheet down at once when the send was ended after the page was answered and before the sheet\'s turn: the end is not missed, and the person is told why', async () => {
    const w = setup()
    const ends = new AbortController()
    await w.own({ grant: async () => ({ signal: ends.signal, release: vi.fn() }) })
    ends.abort('This name was looked up too long ago: look it up again.')
    await tick()
    expect(w.shown[0]?.signal.aborted).toBe(true)
    w.opened[0]?.({ kind: 'closed' })
    await tick()
    expect(w.notices).toEqual([{ origin: OWN_SEND_ORIGIN, words: 'This name was looked up too long ago: look it up again.' }])
  })

  it('hands the sheet what main gave to hear the person\'s Confirm', async () => {
    const w = setup()
    const onConfirm = vi.fn()
    await w.own({ onConfirm })
    await tick()
    expect(w.shown[0]?.onConfirm).toBe(onConfirm)
  })

  it('tells main when the tab commits another document while the sheet is up, though the tab may still show the wallet page', async () => {
    const w = setup()
    const onNavigate = vi.fn()
    await w.own({ onNavigate })
    await tick()
    expect(onNavigate).not.toHaveBeenCalled()
    for (const listener of [...w.listeners]) listener()
    expect(onNavigate).toHaveBeenCalledTimes(1)
  })

  it('says nothing of a send taken down with no words (its page left), nor of one the person closed', async () => {
    const left = setup()
    const ends = new AbortController()
    await left.own({ grant: async () => ({ signal: ends.signal, release: vi.fn() }) })
    await tick()
    ends.abort()
    left.opened[0]?.({ kind: 'closed' })
    await tick()
    expect(left.notices).toEqual([])
    const closed = setup()
    await closed.own()
    await tick()
    closed.opened[0]?.({ kind: 'closed' })
    await tick()
    expect(closed.notices).toEqual([])
  })

  it('does not tell a send that was confirmed before its words came: the payment goes on', async () => {
    const w = setup()
    const ends = new AbortController()
    const { id } = await w.own({ grant: async () => ({ signal: ends.signal, release: vi.fn() }) })
    await tick()
    w.opened[0]?.({ kind: 'confirmed', completion: new Promise<PaymentEnd>(() => {}) })
    await tick()
    ends.abort('Look it up again.')
    await tick()
    expect(w.notices).toEqual([])
    expect(await w.requests.status({ origin: OWN_SEND_ORIGIN, id, abandoned: new AbortController().signal })).toEqual({ status: 'paying' })
  })

  it('is a payment of orivon://wallet alone: a site cannot read its status', async () => {
    const w = setup()
    const { id } = await w.own()
    expect(await w.requests.status({ origin: SITE, id, abandoned: new AbortController().signal })).toEqual({ status: 'denied' })
  })
})

describe('main\'s own readers of a send\'s payment', () => {
  it('read the record directly and wait on its changes: the origin\'s polls are not spent, and a site\'s id or an id nobody issued reads denied', async () => {
    const w = setup()
    const { id } = await w.own()
    await tick()
    expect(w.requests.read(OWN_SEND_ORIGIN, id)).toEqual({ status: 'asking' })
    expect(w.requests.read(SITE, id)).toEqual({ status: 'denied' })
    expect(w.requests.read(OWN_SEND_ORIGIN, 'pay_nobody')).toEqual({ status: 'denied' })
    const waiting = Array.from({ length: 12 }, () => w.requests.wait(OWN_SEND_ORIGIN, id, 'asking', new AbortController().signal))
    let pay: (end: PaymentEnd) => void = () => {}
    w.opened[0]?.({ kind: 'confirmed', completion: new Promise<PaymentEnd>((resolve) => { pay = resolve }) })
    expect(await Promise.all(waiting)).toEqual(Array.from({ length: 12 }, () => ({ status: 'paying' })))
    const paid = w.requests.wait(OWN_SEND_ORIGIN, id, 'paying', new AbortController().signal)
    pay({ kind: 'paid', receipt: { accepted: 0, txid: '0xabc' } })
    expect(await paid).toEqual({ status: 'paid', receipt: { accepted: 0, txid: '0xabc' } })
    expect(await w.requests.wait(SITE, id, undefined, new AbortController().signal)).toEqual({ status: 'denied' })
  })
})

describe('what a page can and cannot reach', () => {
  it('a page\'s begin with the wallet page as origin is unavailable, whatever the tab shows', async () => {
    const w = setup()
    await expect(w.requests.begin({ origin: OWN_SEND_ORIGIN, request: REQUEST, sender: w.tab, stillOn: () => true, grant: async () => ({ signal: w.never, release: () => {} }), abandoned: w.never })).rejects.toMatchObject({ code: 'unavailable' })
    expect(w.shown).toHaveLength(0)
  })

  it('a page\'s begin never carries own facts to the sheet, even one that names them in its request', async () => {
    const w = setup()
    const forged = { ...REQUEST, own: FACTS, onConfirm: () => {} } as unknown as PaymentRequest
    await w.requests.begin({ origin: SITE, request: forged, sender: w.tab, stillOn: () => true, grant: async () => ({ signal: w.never, release: () => {} }), abandoned: w.never })
    await tick()
    expect(w.shown[0]?.own).toBeUndefined()
    expect(w.shown[0]?.onConfirm).toBeUndefined()
  })

  it('a payment main begins without own is unchanged: orivon://wallet is no secure page', async () => {
    const w = setup()
    await expect(w.own({ own: undefined as never })).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('own facts on a site\'s origin are refused: a site\'s tab is never shown an own send\'s sheet', async () => {
    const w = setup()
    await expect(w.own({ origin: SITE })).rejects.toMatchObject({ code: 'unavailable' })
  })
})
