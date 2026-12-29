// The door the wallet page's send form starts a payment through: the offer is read as a page's would be, and the gate is handed an own begin.
import { describe, expect, it, vi } from 'vitest'
import { OWN_SEND_ORIGIN } from '../../wallet/send-book.js'
import type { OwnSendCall } from '../../wallet/send-door.js'
import { createOwnSends } from '../own-send.js'
import type { InternalBegin, PayRequests } from '../pay-request.js'
import type { PayeeJudge } from '../../../payments/types.js'
import { PAYEES } from './payees.js'
import { offeredAssets } from '../../wallet/tests/send-asset-rows.js'

const TO = '0x52908400098527886E0F7030069857D2E4169EE7'
const BTC_TO = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
const assets = offeredAssets(true)
const asset = (id: string) => assets.find((candidate) => candidate.id === id) ?? (() => { throw new Error(id) })()
const FACTS = { rows: [{ label: 'Account', value: TO }], cautions: [], token: 'send-token' }

type Answer = { status: string, receipt?: { accepted: number, txid?: string } }

function setup (over: { begin?: (call: InternalBegin) => Promise<{ id: string }>, statuses?: Answer[], payee?: PayeeJudge } = {}) {
  const tab = { name: 'wallet tab' }
  const begun: InternalBegin[] = []
  const waits: Array<{ origin: string, id: string, since?: string }> = []
  const lines: string[] = []
  const queue = [...(over.statuses ?? [{ status: 'paid', receipt: { accepted: 0, txid: '0xabc' } }])]
  const requests = {
    takeInput: () => ({ fresh: true, giveBack: () => {} }),
    beginInternal: vi.fn(over.begin ?? (async (call: InternalBegin) => { begun.push(call); return await Promise.resolve({ id: 'pay_1' }) })),
    read: vi.fn((): Answer => queue[0] ?? { status: 'denied' }),
    wait: vi.fn(async (origin: string, id: string, since?: string) => {
      waits.push({ origin, id, ...(since === undefined ? {} : { since }) })
      const next = queue.length > 1 ? queue.shift() : queue[0]
      // As the gate's wait: a state that is not an end and has not moved is waited on, which is until the payment changes.
      if (next !== undefined && next.status === since && !['paid', 'denied', 'failed'].includes(next.status)) return await new Promise<never>(() => {})
      return await Promise.resolve(next ?? { status: 'denied' })
    })
  } as unknown as Pick<PayRequests, 'beginInternal' | 'read' | 'wait' | 'takeInput'>
  const showing = { on: true }
  const door = createOwnSends({ payee: () => over.payee ?? PAYEES, requests, now: () => 1_800_000_000_000, stillOn: () => showing.on, log: (line) => { lines.push(line) }, unread: { pauseMs: 0, reads: 3 }, ethereumChain: async () => await Promise.resolve(1) })
  const call = (over: Partial<OwnSendCall> = {}): OwnSendCall => ({ tab, asset: asset('ETH'), amount: '0.5', account: TO, facts: FACTS, ends: new AbortController().signal, ...over })
  return { tab, door, begun, requests, waits, lines, showing, call }
}

describe('begin', () => {
  it('reads the send as an offer and hands the gate an own begin: the wallet page as origin, the facts, a right that ends with the send, a stillOn the tab shows the wallet', async () => {
    const w = setup()
    const ends = new AbortController()
    const began = await w.door.begin(w.call({ ends: ends.signal }))
    expect(began).toMatchObject({ ok: true, id: 'pay_1' })
    const [call] = w.begun
    expect(call).toMatchObject({ origin: OWN_SEND_ORIGIN, sender: w.tab, own: FACTS })
    expect(call?.offer.amount).toMatchObject({ value: '0.5', unit: 'ETH' })
    expect(call?.offer.accepts).toMatchObject([{ asset: { code: 'ETH_0_1', asset: 'ETH' }, to: TO }])
    const grant = await call?.grant()
    expect(grant?.signal.aborted).toBe(false)
    ends.abort()
    expect(grant?.signal.aborted).toBe(true)
    expect(call?.stillOn?.()).toBe(true)
    w.showing.on = false
    expect(call?.stillOn?.()).toBe(false)
  })

  it('reads a token and a test network by the same request a page would write', async () => {
    const w = setup()
    await w.door.begin(w.call({ asset: asset('USDC'), amount: '12.5' }))
    expect(w.begun[0]?.offer.accepts[0]?.asset).toEqual({ code: 'ETH_0_1', asset: 'USDC' })
  })

  it('reads Bitcoin as the one coin, with no asset and no chain', async () => {
    const w = setup()
    await w.door.begin(w.call({ asset: asset('BTC'), amount: '0.001', account: BTC_TO }))
    expect(w.begun[0]?.offer.accepts[0]?.asset).toEqual({ code: 'BTC_0_1', asset: 'BTC' })
  })

  it('ends an amount readOffer refuses `invalid` and shows no sheet', async () => {
    const w = setup()
    for (const amount of ['0', '-1', '1e3', '0.0000000000000000001', '']) expect(await w.door.begin(w.call({ amount }))).toEqual({ ok: false, reason: 'invalid' })
    expect(w.requests.beginInternal).not.toHaveBeenCalled()
  })

  it('ends a send whose account nobody could judge `unavailable`, which says nothing of the account', async () => {
    const w = setup({ payee: async () => await Promise.resolve('unjudged') })
    expect(await w.door.begin(w.call())).toEqual({ ok: false, reason: 'unavailable' })
    expect(w.requests.beginInternal).not.toHaveBeenCalled()
  })

  it('ends an account that is no address of the coin `invalid`', async () => {
    const w = setup()
    expect(await w.door.begin(w.call({ account: 'alice.example' }))).toEqual({ ok: false, reason: 'invalid' })
    expect(w.requests.beginInternal).not.toHaveBeenCalled()
  })

  it('names the gate\'s refusals in the form\'s words: a payment on screen is busy, a click not seen is denied, a page that left is closed, anything else unavailable', async () => {
    const refuse = (code: string) => setup({ begin: async () => await Promise.reject(Object.assign(new Error('x'), { code })) })
    expect(await refuse('limit').door.begin(refuse('limit').call())).toEqual({ ok: false, reason: 'busy' })
    expect(await refuse('denied').door.begin(refuse('denied').call())).toEqual({ ok: false, reason: 'denied' })
    expect(await refuse('closed').door.begin(refuse('closed').call())).toEqual({ ok: false, reason: 'closed' })
    expect(await refuse('unavailable').door.begin(refuse('unavailable').call())).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('begins nothing for a send whose end was already called, and the gate\'s grant refuses one that ends before it is asked', async () => {
    const w = setup()
    const ends = new AbortController()
    ends.abort()
    expect(await w.door.begin(w.call({ ends: ends.signal }))).toEqual({ ok: false, reason: 'denied' })
    expect(w.requests.beginInternal).not.toHaveBeenCalled()
  })
})

describe('left', () => {
  it('says the tab went to another page when the tab committed another document, though it still shows the wallet page: a reload, or a move to one of its subpages', async () => {
    const w = setup({ statuses: [{ status: 'asking' }] })
    const began = await w.door.begin(w.call())
    if (!began.ok) throw new Error(began.reason)
    expect(began.left()).toBe(false)
    w.begun[0]?.onNavigate?.()
    expect(w.showing.on).toBe(true)
    expect(began.left()).toBe(true)
  })

  it('says it too when the tab shows another page', async () => {
    const w = setup({ statuses: [{ status: 'asking' }] })
    const began = await w.door.begin(w.call())
    if (!began.ok) throw new Error(began.reason)
    w.showing.on = false
    expect(began.left()).toBe(true)
  })
})

describe('expire', () => {
  const grantOf = async (w: ReturnType<typeof setup>) => await w.begun[0]?.grant()

  it('takes a send that is still being asked down with the words, which the gate reads on the grant it was given', async () => {
    const w = setup({ statuses: [{ status: 'asking' }] })
    const began = await w.door.begin(w.call())
    if (!began.ok) throw new Error(began.reason)
    const grant = await grantOf(w)
    expect(began.expire('Look it up again.')).toBe(true)
    expect(grant?.signal.aborted).toBe(true)
    expect(grant?.signal.reason).toBe('Look it up again.')
  })

  it('leaves a send the person pressed Pay on to go on, and says it did, though the gate\'s record is still asking: the record moves only once the sheet has answered', async () => {
    const w = setup({ statuses: [{ status: 'asking' }] })
    const began = await w.door.begin(w.call())
    if (!began.ok) throw new Error(began.reason)
    const grant = await grantOf(w)
    // The sheet saw the person's Confirm and is on the network with it: no one can tell a record that has not moved from a sheet nobody pressed Pay on, but the sheet.
    w.begun[0]?.onConfirm?.()
    expect(began.expire('Look it up again.')).toBe(false)
    expect(grant?.signal.aborted).toBe(false)
  })

  it('leaves a send whose record says it is paying to go on as well', async () => {
    const w = setup({ statuses: [{ status: 'paying' }] })
    const began = await w.door.begin(w.call())
    if (!began.ok) throw new Error(began.reason)
    const grant = await grantOf(w)
    expect(began.expire('Look it up again.')).toBe(false)
    expect(grant?.signal.aborted).toBe(false)
  })

  it('leaves a send that already ended alone', async () => {
    const w = setup({ statuses: [{ status: 'denied' }] })
    const began = await w.door.begin(w.call())
    if (!began.ok) throw new Error(began.reason)
    expect(began.expire('Look it up again.')).toBe(false)
  })

  it('still ends the grant when the form ends the send itself, whatever the state', async () => {
    const w = setup({ statuses: [{ status: 'asking' }] })
    const ends = new AbortController()
    await w.door.begin(w.call({ ends: ends.signal }))
    const grant = await grantOf(w)
    ends.abort('The page left.')
    expect(grant?.signal.aborted).toBe(true)
    expect(grant?.signal.reason).toBe('The page left.')
  })
})

describe('the end of a send', () => {
  it('settles `ended` with the transaction once the gate\'s record is paid, waiting on the record from the wallet page\'s own origin', async () => {
    const w = setup({ statuses: [{ status: 'asking' }, { status: 'paying' }, { status: 'paid', receipt: { accepted: 0, txid: '0xabc' } }] })
    const began = await w.door.begin(w.call())
    if (!began.ok) throw new Error('refused')
    expect(await began.ended).toEqual({ status: 'paid', txid: '0xabc' })
    expect(w.waits.map((call) => call.origin)).toEqual([OWN_SEND_ORIGIN, OWN_SEND_ORIGIN, OWN_SEND_ORIGIN])
    expect(w.waits.map((call) => call.since)).toEqual([undefined, 'asking', 'paying'])
  })

  it('settles `ended` denied when the gate\'s record was denied, and failed when it failed', async () => {
    for (const status of ['denied', 'failed']) {
      const w = setup({ statuses: [{ status }] })
      const began = await w.door.begin(w.call())
      if (!began.ok) throw new Error('refused')
      expect(await began.ended).toEqual({ status })
    }
  })

  it('never reads a paid record with no transaction as a payment', async () => {
    const w = setup({ statuses: [{ status: 'paid', receipt: { accepted: 0 } }] })
    const began = await w.door.begin(w.call())
    if (!began.ok) throw new Error('refused')
    expect(await began.ended).toEqual({ status: 'failed' })
  })

  it('reads a state it could not read again, and never takes it for a failure: the payment goes on to be paid', async () => {
    const w = setup({ statuses: [{ status: 'paid', receipt: { accepted: 0, txid: '0xabc' } }] })
    const wait = w.requests.wait as unknown as ReturnType<typeof vi.fn>
    const answer = wait.getMockImplementation() as (...args: unknown[]) => Promise<Answer>
    wait.mockRejectedValueOnce(new Error('boom')).mockRejectedValueOnce(new Error('boom')).mockImplementation(answer)
    const began = await w.door.begin(w.call())
    if (!began.ok) throw new Error('refused')
    expect(await began.ended).toEqual({ status: 'paid', txid: '0xabc' })
    expect(w.lines.filter((line) => line.includes('could not be read'))).toHaveLength(2)
    expect(w.lines.join('\n')).toContain('still going')
  })

  it('ends `unknown` after the most reads in a row that fail, never `failed`, and says in the log that the state could not be read', async () => {
    const w = setup()
    ;(w.requests.wait as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('boom'))
    const began = await w.door.begin(w.call())
    if (!began.ok) throw new Error('refused')
    expect(await began.ended).toEqual({ status: 'unknown' })
    expect(w.requests.wait).toHaveBeenCalledTimes(3)
    expect(w.lines.filter((line) => line.includes('could not be read'))).toHaveLength(3)
  })

  it('answers status from a direct read of the record, and `unknown` when that cannot be read, never `failed`', async () => {
    const w = setup({ statuses: [{ status: 'paying' }] })
    expect(await w.door.status('pay_1')).toEqual({ status: 'paying' })
    ;(w.requests.read as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => { throw new Error('boom') })
    expect(await w.door.status('pay_1')).toEqual({ status: 'unknown' })
  })

  it('answers status for an id nobody issued as the gate does: denied', async () => {
    const w = setup({ statuses: [{ status: 'denied' }] })
    expect(await w.door.status('pay_unknown')).toEqual({ status: 'denied' })
  })
})
