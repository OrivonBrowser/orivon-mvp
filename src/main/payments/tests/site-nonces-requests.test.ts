// What a payment, a series and a second transaction of a site are told or made to do when a request of a site holds their address and the person has not answered it: a payment or
// a series is told at once, with what holds it and where, and a site's transaction waits for it with no clock, as long as the person takes. A hold the chain can end (signed bytes in
// a pool) is waited for as before.
import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { documentOf } from '../../../broker/transport/page-leaving.js'
import type { ProviderContext } from '../../standards/standard-router.js'
import { AddressAwaitsAnswer } from '../../wallet/site-nonces.js'
import type { SiteNonceRequest } from '../../wallet/site-nonces.js'
import { placeTransaction, WAIT_FOR_ADDRESS_MS } from '../../wallet/site-transaction.js'
import type { Session } from '../../wallet/wallet-session.js'
import { codeOf, ETH_ADDRESS_0, nextSheet, OTHER_SITE, SITE } from '../../wallet/tests/wallet-fixture.js'
import { AddressHeldError, HELD_BY_REQUEST_WORDS, HELD_BY_SIGNING_WORDS, HELD_UNSENT_WORDS } from '../executors/executor.js'
import { HOLD_WAIT_MS } from '../executors/place-ledger.js'
import { claimOf, KEY, later, nonceOf, pass, requestTold, site, txidOf, waits, world } from './site-nonces-rig.js'
import type { World } from './site-nonces-rig.js'

/** Puts the tab of the world behind another in its window, or in front of it, as the wallet is asked where the sheet is drawn. */
const behind = (w: World, on: boolean): void => { Object.assign(w.fixture.flow.places, { inFront: () => !on }) }

describe('a payment begun behind a request of a site that is not answered', () => {
  it('is told at once, naming the site, and has nothing signed or waited for', async () => {
    const w = await world(7)
    const signing = w.send()
    const sheet = await nextSheet(w.fixture)
    const at = w.time.now()
    const told = await w.payment().then(() => 'began', (error: unknown) => error) as AddressHeldError
    expect(told).toBeInstanceOf(AddressHeldError)
    expect(told.request).toEqual({ origin: SITE, elsewhere: false })
    expect(told.reason).toBe(HELD_BY_REQUEST_WORDS)
    expect(w.time.now()).toBe(at)
    sheet.answer('reject')
    expect(await codeOf(signing)).toBe('denied')
  })

  it('is told the request is being signed by the Account, not waiting for an answer, once the person confirmed it, and nothing is waited for', async () => {
    const w = await world(7)
    const { account } = w.fixture
    w.fixture.operate.mockRestore()
    const original = account.accountOperate.bind(account)
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    vi.spyOn(account, 'accountOperate').mockImplementation(async (...args) => { await gate; return await original(...args) })
    const signing = w.send()
    const sheet = await nextSheet(w.fixture)
    sheet.answer('confirm')
    await later(40)
    const told = await w.payment().then(() => 'began', (error: unknown) => error) as AddressHeldError
    expect(told).toBeInstanceOf(AddressHeldError)
    expect(told.request).toEqual({ origin: SITE, elsewhere: false, signing: true })
    expect(told.reason).toBe(HELD_BY_SIGNING_WORDS)
    release()
    expect(nonceOf(await signing)).toBe(7)
  })

  it('says the request waits in another tab when its sheet is in a tab that is not in front, and reads it again each time', async () => {
    const w = await world(7)
    behind(w, true)
    const signing = w.send()
    const sheet = await nextSheet(w.fixture)
    expect(await requestTold(w.payment())).toEqual({ origin: SITE, elsewhere: true })
    behind(w, false)
    expect(await requestTold(w.payment())).toEqual({ origin: SITE, elsewhere: false })
    sheet.answer('reject')
    expect(await codeOf(signing)).toBe('denied')
  })

  it('names the site whose request it is, whichever site asks, and leaves the hold in force until the request ends', async () => {
    const w = await world(7)
    const signing = w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.fixture.newTab(2, OTHER_SITE), caller: OTHER_SITE })
    const sheet = await nextSheet(w.fixture)
    expect(await requestTold(w.payment())).toEqual({ origin: OTHER_SITE, elsewhere: false })
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    sheet.answer('reject')
    expect(await codeOf(signing)).toBe('denied')
    expect(w.ledger.heldAt(KEY, 7)).toBe(false)
  })

  it('still waits for signed bytes the node knows and no block has, as it did, and ends at the longest wait with the old words', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send() as Uint8Array
    w.pool(raw)
    const paying = w.payment().then(() => 'began', (error: unknown) => error)
    expect(await waits(paying)).toBe(true)
    await pass(w, HOLD_WAIT_MS + 30_000)
    const ended = await paying as AddressHeldError
    expect(ended).toBeInstanceOf(AddressHeldError)
    expect(ended.request).toBeUndefined()
    expect(ended.reason).toBe(HELD_UNSENT_WORDS)
    expect(ended.holder).toBe(txidOf(raw))
  })

  it('still waits when a speed-up of signed bytes has its sheet open, since a block that has the nonce ends the whole hold', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send() as Uint8Array
    w.pool(raw)
    w.fixture.auto.answer = undefined
    const speeding = w.send({ ...site, nonce: 7, maxFeePerGas: '0x6fc23ac00', maxPriorityFeePerGas: '0x3b9aca00' })
    const sheet = await nextSheet(w.fixture, 1)
    const paying = w.payment().then(() => 'began', (error: unknown) => error)
    expect(await waits(paying)).toBe(true)
    w.mine(raw)
    await pass(w, 40_000)
    expect(await paying).toBe('began')
    sheet.answer('reject')
    await speeding.catch(() => undefined)
  })
})

describe('a second transaction of a site behind a request that is not answered', () => {
  it('waits for it with a sheet of its own after it, nothing signed meanwhile, and goes on at the nonce once the first sheet is rejected', async () => {
    const w = await world(7)
    const first = w.send()
    const sheet = await nextSheet(w.fixture)
    const second = w.send()
    expect(await waits(second)).toBe(true)
    expect(w.fixture.sheets).toHaveLength(1)
    expect(w.seen).toEqual({ claims: 2, unsigned: 0, signed: 0 })
    sheet.answer('reject')
    expect(await codeOf(first)).toBe('denied')
    const next = await nextSheet(w.fixture, 1)
    next.answer('confirm')
    expect(nonceOf(await second)).toBe(7)
  })

  it('keeps waiting once the first is confirmed and signed, until its bytes are sent: the approval and the swap of one page go in order', async () => {
    const w = await world(7)
    const first = w.send()
    const sheet = await nextSheet(w.fixture)
    const second = w.send()
    expect(await waits(second)).toBe(true)
    sheet.answer('confirm')
    const raw = await first as Uint8Array
    expect(nonceOf(raw)).toBe(7)
    expect(await waits(second)).toBe(true)
    expect(w.fixture.sheets).toHaveLength(1)
    w.door.sent(ETH_ADDRESS_0, raw, 'sent')
    const next = await nextSheet(w.fixture, 1)
    next.answer('confirm')
    expect(nonceOf(await second)).toBe(8)
  })

  it('ends with the call when the page cancels it or leaves, and takes nothing, while the first sheet stays open', async () => {
    const w = await world(7)
    const first = w.send()
    const sheet = await nextSheet(w.fixture)
    const gone = new AbortController()
    const second = w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab }, gone.signal)
    expect(await waits(second)).toBe(true)
    gone.abort()
    expect(await codeOf(second)).toBe('closed')
    expect(w.fixture.sheets).toHaveLength(1)
    expect(w.seen.unsigned).toBe(0)
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    sheet.answer('reject')
    expect(await codeOf(first)).toBe('denied')
  })

  it.each([
    ['reloads', 'did-navigate'],
    ['crashes', 'render-process-gone'],
    ['is closed', 'destroyed']
  ])('ends when the page that asked %s, as it does when the page cancels, and takes nothing while the first sheet stays open', async (_how, event) => {
    const w = await world(7)
    const first = w.send()
    const sheet = await nextSheet(w.fixture)
    // The call's own end is the end of the document that asked (broker/transport/page-leaving.ts): a page that stays in its document (a hash change) ends nothing.
    const tab = new EventEmitter()
    const second = w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab }, documentOf(tab).signal)
    expect(await waits(second)).toBe(true)
    tab.emit('did-navigate-in-page')
    expect(await waits(second)).toBe(true)
    tab.emit(event)
    expect(await codeOf(second)).toBe('closed')
    expect(w.fixture.sheets).toHaveLength(1)
    expect(w.seen.unsigned).toBe(0)
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    sheet.answer('reject')
    expect(await codeOf(first)).toBe('denied')
  })

  it('says in the log what it waits for, without the site, the tab or the address, and what it waited for once it went on', async () => {
    const w = await world(7)
    behind(w, true)
    const first = w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.fixture.newTab(2, OTHER_SITE), caller: OTHER_SITE })
    const sheet = await nextSheet(w.fixture)
    const second = w.send()
    expect(await waits(second)).toBe(true)
    sheet.answer('reject')
    await first.catch(() => undefined)
    const next = await nextSheet(w.fixture, 1)
    next.answer('confirm')
    await second
    const text = w.fixture.logs.join('\n')
    expect(text).toContain('a site transaction waits for its address to be free of earlier transactions')
    expect(text).toMatch(/waited \d+ s for its address, held by a request of a site that waits for the person, or for their account, and went on/)
    for (const secret of [ETH_ADDRESS_0.toLowerCase(), 'other.example', 'shop.example']) expect(text.toLowerCase()).not.toContain(secret)
  })

  it('is told what it waits for as a request nobody has answered while a sheet is open, so that no clock of its own runs', async () => {
    const w = await world(7)
    const first = w.send()
    const sheet = await nextSheet(w.fixture)
    const told: unknown[] = []
    const asked = w.door.claim({ ...claimOf(ETH_ADDRESS_0), waiting: (on, by) => { if (on) told.push(by) }, signal: AbortSignal.timeout(80) })
    await asked.catch(() => undefined)
    expect(told).toEqual(['request'])
    sheet.answer('reject')
    await first.catch(() => undefined)
  })
})

describe('a series behind a request that is not answered', () => {
  it('is told at once, naming no site, and has nothing signed or waited for', async () => {
    const w = await world(7)
    const first = w.send()
    const sheet = await nextSheet(w.fixture)
    const began = Date.now()
    const ended = await w.door.claim(claimOf(ETH_ADDRESS_0, undefined, true)).then(() => undefined, (error: unknown) => error)
    expect(ended).toBeInstanceOf(AddressAwaitsAnswer)
    expect(ended).toMatchObject({ elsewhere: false, signing: false })
    expect(Date.now() - began).toBeLessThan(5_000)
    expect(w.fixture.sheets).toHaveLength(1)
    sheet.answer('reject')
    expect(await codeOf(first)).toBe('denied')
  })
})

describe('the clock of a site\'s transaction while it waits for its address', () => {
  /** A site's transaction whose door never answers: the test is the door, and tells what the transaction waits for. */
  async function placing () {
    const seen: { request?: SiteNonceRequest } = {}
    const nonces = {
      claim: async (request: SiteNonceRequest) => await new Promise<never>((_resolve, reject) => {
        seen.request = request
        request.signal.addEventListener('abort', () => { reject(new Error('left')) }, { once: true })
      }),
      sent: () => {}
    } as never
    const page = new AbortController()
    const context = { deadlineAt: Number.POSITIVE_INFINITY, signal: page.signal } as unknown as ProviderContext
    const session = { parties: { caller: SITE }, text: ETH_ADDRESS_0 } as unknown as Session
    const net = (async (fn: string) => fn === 'chainId' ? 1 : 7) as never
    const ended = placeTransaction({ nonces, log: () => {}, now: () => Date.now() }, { session, context, net, args: [site] }).then(() => 'placed', (error: { code?: string }) => error.code)
    await vi.advanceTimersByTimeAsync(1)
    return { seen, page, ended }
  }

  it('is not armed while the wait is for a request of a site that the person has not answered, however long the person takes, and starts again for what the chain ends', async () => {
    vi.useFakeTimers()
    try {
      const { seen, ended } = await placing()
      seen.request?.waiting(true, 'request')
      expect(vi.getTimerCount()).toBe(0)
      await vi.advanceTimersByTimeAsync(60 * 60_000)
      expect(seen.request?.signal.aborted).toBe(false)
      seen.request?.waiting(true, 'site')
      expect(vi.getTimerCount()).toBe(1)
      await vi.advanceTimersByTimeAsync(WAIT_FOR_ADDRESS_MS - 1)
      expect(seen.request?.signal.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(2)
      expect(await ended).toBe('limit')
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops again when the chain\'s hold gives way to a request that nobody has answered, which the wait then counts from its end', async () => {
    vi.useFakeTimers()
    try {
      const { seen, page, ended } = await placing()
      seen.request?.waiting(true, 'other')
      await vi.advanceTimersByTimeAsync(WAIT_FOR_ADDRESS_MS - 5_000)
      seen.request?.waiting(true, 'request')
      expect(vi.getTimerCount()).toBe(0)
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(seen.request?.signal.aborted).toBe(false)
      page.abort()
      expect(await ended).toBe('closed')
    } finally {
      vi.useRealTimers()
    }
  })
})
