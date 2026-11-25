// What a payment, and a second transaction of a site, are told when a request of a site holds their address and the person has not answered it: at once, with what holds it and
// where, and not by waiting for a hold that only the person can end. A hold the chain can end (signed bytes in a pool) is waited for as before.
import { describe, expect, it } from 'vitest'
import { isAddressHeld } from '../../standards/standard-router.js'
import { ADDRESS_AWAITS_WORDS } from '../../standards/page-words.js'
import { codeOf, ETH_ADDRESS_0, nextSheet, OTHER_SITE, SITE } from '../../wallet/tests/wallet-fixture.js'
import { AddressHeldError, HELD_BY_REQUEST_WORDS, HELD_UNSENT_WORDS } from '../executors/executor.js'
import { HOLD_WAIT_MS } from '../executors/nonce-ledger.js'
import { KEY, nonceOf, pass, requestTold, site, txidOf, waits, world } from './site-nonces-rig.js'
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
  it('ends at once with the limit and the words of a request that waits for the person, and no sheet of its own', async () => {
    const w = await world(7)
    const first = w.send()
    const sheet = await nextSheet(w.fixture)
    const began = Date.now()
    const ended = await w.send().then(() => undefined, (error: unknown) => error) as Error & { code?: string }
    expect(ended.code).toBe('limit')
    expect(ended.message).toBe(ADDRESS_AWAITS_WORDS)
    expect(isAddressHeld(ended)).toBe(true)
    expect(Date.now() - began).toBeLessThan(5_000)
    expect(w.fixture.sheets).toHaveLength(1)
    expect(w.seen).toEqual({ claims: 2, unsigned: 0, signed: 0 })
    sheet.answer('confirm')
    expect(nonceOf(await first)).toBe(7)
  })

  it('tells a page nothing of the site or the tab that asked first, and the log nothing of the site, only where its sheet waits', async () => {
    const w = await world(7)
    behind(w, true)
    const first = w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.fixture.newTab(2, OTHER_SITE), caller: OTHER_SITE })
    const sheet = await nextSheet(w.fixture)
    const ended = await w.send().then(() => undefined, (error: unknown) => error) as Error
    expect(ended.message).toBe(ADDRESS_AWAITS_WORDS)
    expect(ended.message).not.toContain('other.example')
    const text = w.fixture.logs.join('\n')
    expect(text).toContain('a request of a site on its address is waiting for the person\'s answer, in another tab')
    for (const secret of [ETH_ADDRESS_0.toLowerCase(), 'other.example', 'shop.example']) expect(text.toLowerCase()).not.toContain(secret)
    sheet.answer('reject')
    await first.catch(() => undefined)
  })

  it('goes on at the nonce once the sheet ends, and is not told again', async () => {
    const w = await world(7)
    const first = w.send()
    const sheet = await nextSheet(w.fixture)
    expect(await codeOf(w.send())).toBe('limit')
    sheet.answer('reject')
    expect(await codeOf(first)).toBe('denied')
    w.fixture.auto.answer = 'confirm'
    expect(nonceOf(await w.send())).toBe(7)
  })
})
