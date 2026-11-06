// A site's own Ethereum transaction and the payments of the same address, over the one nonce ledger: the real ledger, the real door between them and the whole
// signing path of the wallet, with the node's count and the person's answer given by the test.
import { describe, expect, it } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { readSignedTransaction } from '../../../wallet/eth/eth-signed.js'
import { cleanConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import { codeOf, ETH_ADDRESS_0, nextSheet, SITE, walletFixture } from '../../wallet/tests/wallet-fixture.js'
import { holdLeg, keyOfLeg } from '../executors/ethereum-holds.js'
import { createNonceLedger, HOLD_WAIT_MS } from '../executors/nonce-ledger.js'
import { createSiteNonces, SEND_WINDOW_MS } from '../site-nonces.js'

const KEY = keyOfLeg({ chainId: 1, from: ETH_ADDRESS_0 })
const PAYEE = '0x1111111111111111111111111111111111111111'
const site = { to: PAYEE, value: '0x16345785d8a0000' }

const later = async (ms: number): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, ms)) }
const nonceOf = (raw: unknown): number | undefined => readSignedTransaction(raw as Uint8Array)?.nonce

/** A clock and a timer that a test moves, so that nothing waits in real time. */
function fakeTime (start = 1_000) {
  let now = start
  const pending = new Set<{ readonly at: number, readonly fire: () => void }>()
  return {
    now: () => now,
    after: (ms: number, fire: () => void): (() => void) => {
      const entry = { at: now + ms, fire }
      pending.add(entry)
      return () => { pending.delete(entry) }
    },
    advance (ms: number): void {
      now += ms
      for (const entry of [...pending]) if (entry.at <= now) { pending.delete(entry); entry.fire() }
    }
  }
}

/** The wallet over a ledger of its own, the node counting `count` transactions of the address at the latest block, and one tab of the site. */
async function world (count = 7) {
  const time = fakeTime()
  const ledger = createNonceLedger(time.now, time.after)
  const nonces = createSiteNonces(ledger, time.now)
  const fixture = await walletFixture({ nonces })
  const node = { count }
  const base = fixture.reply.eth
  fixture.reply.eth = (fn, args) => fn === 'getTransactionCount' ? node.count : base(fn, args)
  const tab = fixture.newTab(1)
  const send = async (transaction: Record<string, unknown> = site): Promise<unknown> => await fixture.call('ETH_0_1', 'signTransaction', [transaction], { tab })
  /** What a payment that begins now would take as its place: the ledger's floor, after the earlier runs and the holds. */
  const payment = async (): Promise<number> => await ledger.exclusive(KEY, async (floor) => floor)
  /** A payment leg signed and sent at `nonce` that no block shows yet, held as every executor holds it. */
  const inFlight = (nonce: number): void => {
    ledger.take(KEY, nonce)
    holdLeg(ledger, { chainId: 1, from: ETH_ADDRESS_0, nonce, signedAt: time.now(), broadcastAt: time.now() }, time.now())
  }
  return { time, ledger, nonces, fixture, node, tab, send, payment, inFlight }
}

describe('a site\'s transaction while a payment of the same address is in flight', () => {
  it('is signed after the nonce of a payment that was sent and is not in a block, never at it', async () => {
    const w = await world(7)
    w.ledger.take(KEY, 7)
    w.fixture.auto.answer = 'confirm'
    expect(nonceOf(await w.send())).toBe(8)
  })

  it('waits for a payment whose hold is in force, and is signed at the next nonce once a block shows the payment', async () => {
    const w = await world(7)
    w.inFlight(7)
    w.fixture.auto.answer = 'confirm'
    const signing = w.send()
    await later(30)
    expect(w.fixture.sheets).toHaveLength(0)
    expect(w.fixture.operate).not.toHaveBeenCalled()
    w.node.count = 8
    w.ledger.unhold(KEY, 7)
    expect(nonceOf(await signing)).toBe(8)
    expect(w.fixture.sheets).toHaveLength(1)
  })

  it('says on the sheet that it goes after an earlier transaction, only when it does', async () => {
    const queued = await world(7)
    queued.ledger.take(KEY, 7)
    queued.fixture.auto.answer = 'confirm'
    await queued.send()
    const asked = queued.fixture.sheets[0]?.spec
    expect(asked?.facts.rows).toContainEqual({ label: 'Order', value: 'Goes after an earlier transaction from this address that is not in a block yet', shell: true })
    expect(asked === undefined ? [] : cleanConfirmSpec(asked).facts.rows.filter((row) => row.payload !== true).map((row) => row.label)).toContain('Order')

    const alone = await world(7)
    alone.fixture.auto.answer = 'confirm'
    await alone.send()
    expect(alone.fixture.sheets[0]?.spec.facts.rows.map((row) => row.label)).not.toContain('Order')
  })

  it('is refused, with nothing signed and no sheet, when the payment still holds the address after the longest wait', async () => {
    const w = await world(7)
    w.inFlight(7)
    w.fixture.auto.answer = 'confirm'
    const signing = w.send()
    await later(10)
    w.time.advance(HOLD_WAIT_MS)
    expect(await codeOf(signing)).toBe('unavailable')
    expect(w.fixture.sheets).toHaveLength(0)
    expect(w.fixture.operate).not.toHaveBeenCalled()
  })

  it('stops waiting when the page gives up, with nothing taken', async () => {
    const w = await world(7)
    w.inFlight(7)
    const gone = new AbortController()
    const signing = w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab }, gone.signal)
    await later(10)
    gone.abort()
    expect(await codeOf(signing)).toBe('closed')
    expect(w.fixture.sheets).toHaveLength(0)
  })

  it('logs a wait without the address, the amount or the site', async () => {
    const w = await world(7)
    w.inFlight(7)
    w.fixture.auto.answer = 'confirm'
    const signing = w.send()
    await later(20)
    w.time.advance(HOLD_WAIT_MS)
    await codeOf(signing)
    expect(w.fixture.logs.length).toBeGreaterThan(0)
    const text = w.fixture.logs.join('\n').toLowerCase()
    for (const secret of [ETH_ADDRESS_0.toLowerCase(), PAYEE, '16345785d8a0000', SITE]) expect(text).not.toContain(secret.toLowerCase())
  })
})

describe('the nonce a site\'s transaction takes', () => {
  it('goes back when the person rejects it, so the next transaction signs at the same nonce', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'reject'
    expect(await codeOf(w.send())).toBe('denied')
    w.fixture.auto.answer = 'confirm'
    expect(nonceOf(await w.send())).toBe(7)
  })

  it('goes back when the wallet refuses the transaction before the person is asked', async () => {
    const w = await world(7)
    expect(await codeOf(w.send({ to: 'not an address' }))).toBe('invalid')
    expect(w.fixture.sheets).toHaveLength(0)
    w.fixture.auto.answer = 'confirm'
    expect(nonceOf(await w.send())).toBe(7)
  })

  it('goes back when the sheet closes without an answer', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'cancelled'
    expect(await codeOf(w.send())).toBe('closed')
    w.fixture.auto.answer = 'confirm'
    expect(nonceOf(await w.send())).toBe(7)
  })

  it('keeps the address held while the sheet is open, so a payment begun meanwhile signs at the nonce a Reject gives back', async () => {
    const w = await world(7)
    const signing = w.send()
    const sheet = await nextSheet(w.fixture)
    let began: number | undefined
    const paying = w.payment().then((floor) => { began = floor })
    await later(30)
    expect(began).toBeUndefined()
    sheet.answer('reject')
    expect(await codeOf(signing)).toBe('denied')
    await paying
    expect(began).toBe(7)
  })

  it('stays taken once signed, so the payments that follow sign after it', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    expect(nonceOf(await w.send())).toBe(7)
    w.time.advance(SEND_WINDOW_MS)
    expect(await w.payment()).toBe(8)
  })

  it('keeps the address held for the send, and lets it go when the send is told', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send() as Uint8Array
    let began: number | undefined
    const paying = w.payment().then((floor) => { began = floor })
    await later(30)
    expect(began).toBeUndefined()
    w.nonces.sent(ETH_ADDRESS_0, raw, 'sent')
    await paying
    expect(began).toBe(8)
  })

  it.each([
    ['not-sent', 7],
    ['sent', 8],
    ['unknown', 8]
  ] as const)('is %s: the next payment takes nonce %i', async (outcome, expected) => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send() as Uint8Array
    w.nonces.sent(ETH_ADDRESS_0, raw, outcome)
    expect(await w.payment()).toBe(expected)
  })

  it('is given back only by the door that took it: a send reported for a payment\'s nonce changes nothing', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send() as Uint8Array
    w.nonces.sent(ETH_ADDRESS_0, raw, 'sent')
    w.ledger.take(KEY, 8)
    w.nonces.sent(ETH_ADDRESS_0, raw, 'not-sent')
    expect(await w.payment()).toBe(9)
  })
})

describe('a nonce the page names', () => {
  it('waits for the payments of its address like any other and takes none', async () => {
    const w = await world(7)
    w.inFlight(7)
    w.fixture.auto.answer = 'confirm'
    const signing = w.send({ ...site, nonce: 3 })
    await later(30)
    expect(w.fixture.sheets).toHaveLength(0)
    w.ledger.unhold(KEY, 7)
    expect(nonceOf(await signing)).toBe(3)
    expect(await w.payment()).toBe(8)
  })
})

describe('a payment signing through the wallet', () => {
  it('is not made to wait for the hold of its own address: it holds the turn, and names its nonce', async () => {
    const w = await world(7)
    w.inFlight(7)
    w.fixture.auto.answer = 'confirm'
    w.fixture.newTab(4)
    const payment = { to: PAYEE, nonce: 9, gas: 21_000, value: '0x1', maxFeePerGas: '0x6fc23ac00', maxPriorityFeePerGas: '0x3b9aca00', chainId: 1 }
    const raw = await w.fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'ETH_0_1', 'signTransaction', [payment], { onBehalfOf: SITE, sender: 4 })
    expect(nonceOf(raw)).toBe(9)
    expect(w.fixture.logs).toEqual([])
  })
})
