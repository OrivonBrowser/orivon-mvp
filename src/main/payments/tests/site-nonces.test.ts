import { describe, expect, it, vi } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { readSignedTransaction } from '../../../wallet/eth/eth-signed.js'
import { cleanConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import { codeOf, ETH_ADDRESS_0, nextSheet, SITE, walletFixture } from '../../wallet/tests/wallet-fixture.js'
import type { SiteNonces } from '../../wallet/site-nonces.js'
import { patienceOf, WAIT_FOR_ADDRESS_MS } from '../../wallet/site-transaction.js'
import { holdLeg, keyOfLeg } from '../executors/ethereum-holds.js'
import { createNonceLedger } from '../executors/nonce-ledger.js'
import { createSiteNonces, UNCONFIRMED_HOLD_MS } from '../site-nonces.js'

const KEY = keyOfLeg({ chainId: 1, from: ETH_ADDRESS_0 })
const PAYEE = '0x1111111111111111111111111111111111111111'
const site = { to: PAYEE, value: '0x16345785d8a0000' }

const later = async (ms: number): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, ms)) }
const nonceOf = (raw: unknown): number | undefined => readSignedTransaction(raw as Uint8Array)?.nonce
/** Whether `work`, a payment that begins now, is still waiting for the address after a moment. */
const waits = async (work: Promise<unknown>): Promise<boolean> => await Promise.race([work.then(() => false, () => false), later(30).then(() => true)])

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
  const doorLogs: string[] = []
  const door = createSiteNonces(ledger, { log: (message) => { doorLogs.push(message) }, watchEveryMs: 20 })
  const seen = { claims: 0, unsigned: 0, signed: 0 }
  /** The door the wallet is given, which counts what the wallet asks of it. */
  const nonces: SiteNonces = {
    claim: async (request) => {
      seen.claims += 1
      const claim = await door.claim(request)
      return { ...claim, signed: () => { seen.signed += 1; claim.signed() }, unsigned: () => { seen.unsigned += 1; claim.unsigned() } }
    },
    sent: (address, raw, outcome) => { door.sent(address, raw, outcome) }
  }
  const fixture = await walletFixture({ nonces })
  const node = { count }
  const base = fixture.reply.eth
  fixture.reply.eth = (fn, args) => fn === 'getTransactionCount' ? node.count : base(fn, args)
  const tab = fixture.newTab(1)
  // The first call of a session unlocks the Account, which takes a while: do it before a test measures a deadline.
  await fixture.call('ETH_0_1', 'getAddresses', [], { tab })
  const send = async (transaction: Record<string, unknown> = site): Promise<unknown> => await fixture.call('ETH_0_1', 'signTransaction', [transaction], { tab })
  /** What a payment that begins now would take as its place: the ledger's floor, after the earlier runs and the holds. */
  const payment = async (): Promise<number> => await ledger.exclusive(KEY, async (floor) => Math.max(node.count, floor))
  /** A payment leg signed and sent at `nonce` that no block shows yet, held as every executor holds it. */
  const inFlight = (nonce: number): void => {
    ledger.take(KEY, nonce)
    holdLeg(ledger, { chainId: 1, from: ETH_ADDRESS_0, nonce, txid: `0x${String(nonce).padStart(64, '0')}`, signedAt: time.now(), broadcastAt: time.now() }, time.now())
  }
  return { time, ledger, door: nonces, fixture, node, tab, send, payment, inFlight, seen, doorLogs }
}

type World = Awaited<ReturnType<typeof world>>

/** Makes the page leave the moment the Account has signed: after the key was used and before the wallet answers. */
function leaveAfterSigning (w: World, gone: AbortController): void {
  const { account } = w.fixture
  w.fixture.operate.mockRestore()
  const original = account.accountOperate.bind(account)
  vi.spyOn(account, 'accountOperate').mockImplementation(async (...args) => {
    const answer = await original(...args)
    gone.abort()
    return answer
  })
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
})

describe('how long a call waits for its address', () => {
  it('is 20 seconds of a call with its whole minute, and never more than half of what is left of the call', () => {
    expect(WAIT_FOR_ADDRESS_MS).toBe(20_000)
    expect(patienceOf(60_000)).toBe(20_000)
    expect(patienceOf(30_000)).toBe(15_000)
    expect(patienceOf(400)).toBe(200)
    expect(patienceOf(-5)).toBe(0)
  })
})

describe('the wait of a site\'s transaction for its address, on the call\'s own deadline', () => {
  it('ends before the router\'s timeout, with an answer that says an earlier transaction is in the way, and no sheet', async () => {
    const w = await world(7)
    w.inFlight(7)
    w.fixture.auto.answer = 'confirm'
    const began = Date.now()
    expect(await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab, deadlineMs: 800 }))).toBe('limit')
    expect(Date.now() - began).toBeLessThan(780)
    expect(w.fixture.sheets).toHaveLength(0)
    expect(w.fixture.operate).not.toHaveBeenCalled()
    expect(w.seen.claims).toBe(1)
  })

  it('leaves the call the time to sign when the address is free in time', async () => {
    const w = await world(7)
    w.inFlight(7)
    w.fixture.auto.answer = 'confirm'
    const signing = w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab, deadlineMs: 3_000 })
    await vi.waitFor(() => { expect(w.fixture.logs.some((line) => line.includes('waits for its address'))).toBe(true) })
    w.node.count = 8
    w.ledger.unhold(KEY, 7)
    expect(nonceOf(await signing)).toBe(8)
  })

  it('logs when the wait begins, how long it lasted and what held the address, and where it gave up, without the address, the amount or the site', async () => {
    const w = await world(7)
    w.inFlight(7)
    await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab, deadlineMs: 600 }))
    const lines = w.fixture.logs
    expect(lines.some((line) => line.includes('waits for its address'))).toBe(true)
    expect(lines.some((line) => /waited \d+ s for its address, held by a payment, or a turn ahead of it, and gave up at the limit of \d+ s/.test(line))).toBe(true)
    const text = lines.join('\n').toLowerCase()
    for (const secret of [ETH_ADDRESS_0.toLowerCase(), PAYEE, '16345785d8a0000', SITE]) expect(text).not.toContain(secret.toLowerCase())
  })

  it('logs that a wait ended because the page left, and that a wait went on', async () => {
    const left = await world(7)
    left.inFlight(7)
    const gone = new AbortController()
    const leaving = left.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: left.tab }, gone.signal)
    await later(10)
    await vi.waitFor(() => { expect(left.fixture.logs.some((line) => line.includes('waits for its address'))).toBe(true) })
    gone.abort()
    await codeOf(leaving)
    await vi.waitFor(() => { expect(left.fixture.logs.some((line) => line.includes('and the page left'))).toBe(true) })

    const went = await world(7)
    went.inFlight(7)
    went.fixture.auto.answer = 'confirm'
    const signing = went.send()
    await vi.waitFor(() => { expect(went.fixture.logs.some((line) => line.includes('waits for its address'))).toBe(true) })
    went.node.count = 8
    went.ledger.unhold(KEY, 7)
    await signing
    expect(went.fixture.logs.some((line) => line.includes('and went on'))).toBe(true)
  })

  it('says a site transaction held it when an earlier site transaction is what the address waits for, and not a payment', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    await w.send()
    await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab, deadlineMs: 600 }))
    expect(w.fixture.logs.some((line) => line.includes('held by an earlier transaction of a site'))).toBe(true)
    expect(w.fixture.logs.some((line) => line.includes('held by a payment'))).toBe(false)
  })

  it('logs where a transaction was placed above the node\'s count, and says nothing of it when it was not', async () => {
    const placed = await world(7)
    placed.ledger.take(KEY, 7)
    placed.fixture.auto.answer = 'confirm'
    await placed.send()
    expect(placed.fixture.logs.filter((line) => line.includes('a nonce 1 above the node\'s count'))).toHaveLength(1)
    const alone = await world(7)
    alone.fixture.auto.answer = 'confirm'
    await alone.send()
    expect(alone.fixture.logs).toEqual([])
  })

  it('tells a node that did not answer from a wait, in the log', async () => {
    const w = await world(7)
    w.fixture.reply.eth = (fn) => { if (fn === 'getTransactionCount') throw new Error('down'); return 1 }
    expect(await codeOf(w.send())).toBe('unavailable')
    expect(w.fixture.logs.some((line) => line.includes('the node did not give the count of the address'))).toBe(true)
    expect(w.fixture.logs.some((line) => line.includes('waited'))).toBe(false)
  })
})

describe('the nonce a site\'s transaction takes', () => {
  /** Whether the address is held now, as a payment begun now would find it. */
  const held = async (w: World): Promise<boolean> => await waits(w.payment())

  it('is held while the sheet is open and goes back when the person rejects it, so the next transaction signs at the same nonce', async () => {
    const w = await world(7)
    const signing = w.send()
    const sheet = await nextSheet(w.fixture)
    expect(await held(w)).toBe(true)
    sheet.answer('reject')
    expect(await codeOf(signing)).toBe('denied')
    expect(w.seen).toEqual({ claims: 1, unsigned: 1, signed: 0 })
    expect(await held(w)).toBe(false)
    w.fixture.auto.answer = 'confirm'
    expect(nonceOf(await w.send())).toBe(7)
  })

  it('goes back when the wallet refuses the transaction before the person is asked', async () => {
    const w = await world(7)
    expect(await codeOf(w.send({ to: 'not an address' }))).toBe('invalid')
    expect(w.fixture.sheets).toHaveLength(0)
    expect(w.seen).toEqual({ claims: 1, unsigned: 1, signed: 0 })
    expect(await held(w)).toBe(false)
    w.fixture.auto.answer = 'confirm'
    expect(nonceOf(await w.send())).toBe(7)
  })

  it('goes back when the sheet closes without an answer', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'cancelled'
    expect(await codeOf(w.send())).toBe('closed')
    expect(w.seen).toEqual({ claims: 1, unsigned: 1, signed: 0 })
    expect(await held(w)).toBe(false)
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

  it('lets go of the address when the page left while the key signed, because nobody will send what was signed', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const gone = new AbortController()
    leaveAfterSigning(w, gone)
    expect(await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab }, gone.signal))).toBe('closed')
    await later(10)
    expect(w.seen).toEqual({ claims: 1, unsigned: 1, signed: 0 })
    expect(await held(w)).toBe(false)
    expect(await w.payment()).toBe(7)
  })

  it('keeps the address held for the send, and takes the nonce when the send is told to have been taken', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send() as Uint8Array
    let began: number | undefined
    const paying = w.payment().then((floor) => { began = floor })
    await later(30)
    expect(began).toBeUndefined()
    w.door.sent(ETH_ADDRESS_0, raw, 'sent')
    await paying
    expect(began).toBe(8)
  })

  it.each([
    ['not-sent', 7],
    ['sent', 8]
  ] as const)('is %s: the next payment takes nonce %i at once', async (outcome, expected) => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send() as Uint8Array
    w.door.sent(ETH_ADDRESS_0, raw, outcome)
    expect(await w.payment()).toBe(expected)
  })

  it('keeps the nonce untaken, and the address held for a bounded time, when the send ended with no answer, so the retry leaves no gap', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send() as Uint8Array
    w.door.sent(ETH_ADDRESS_0, raw, 'unknown')
    expect(w.doorLogs.some((line) => line.includes('no answer') && line.includes('not taken'))).toBe(true)
    expect(await waits(w.payment())).toBe(true)
    w.time.advance(UNCONFIRMED_HOLD_MS - 1)
    expect(await waits(w.payment())).toBe(true)
    w.time.advance(1)
    expect(await w.payment()).toBe(7)
    expect(nonceOf(await w.send())).toBe(7)
  })

  it('answers a retry that comes inside the bound that an earlier transaction is in the way, and signs it at the same nonce once the bound has passed', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send() as Uint8Array
    w.door.sent(ETH_ADDRESS_0, raw, 'unknown')
    expect(await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab, deadlineMs: 600 }))).toBe('limit')
    w.time.advance(UNCONFIRMED_HOLD_MS)
    expect(nonceOf(await w.send())).toBe(7)
  })

  it('leaves no lasting gap when a native app signs and the send is never told', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    expect(nonceOf(await w.send())).toBe(7)
    expect(await waits(w.payment())).toBe(true)
    w.time.advance(UNCONFIRMED_HOLD_MS)
    expect(await w.payment()).toBe(7)
    expect(nonceOf(await w.send())).toBe(7)
  })

  it('holds the address for a send that takes longer than a minute to be told, so a payment cannot slip in at the nonce', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send() as Uint8Array
    w.time.advance(60_000)
    expect(await waits(w.payment())).toBe(true)
    w.door.sent(ETH_ADDRESS_0, raw, 'not-sent')
    expect(await w.payment()).toBe(7)
  })

  it('is given back only by the door that took it: a send reported for a payment\'s nonce changes nothing', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send() as Uint8Array
    w.door.sent(ETH_ADDRESS_0, raw, 'sent')
    w.ledger.take(KEY, 8)
    w.door.sent(ETH_ADDRESS_0, raw, 'not-sent')
    expect(await w.payment()).toBe(9)
  })
})

describe('a signed transaction that a block shows', () => {
  it('lets the next transaction of the app go on at once, because nothing of it is left to wait for', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    expect(nonceOf(await w.send())).toBe(7)
    w.node.count = 8
    const began = Date.now()
    expect(nonceOf(await w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab, deadlineMs: 5_000 }))).toBe(8)
    expect(Date.now() - began).toBeLessThan(2_000)
  })

  it('lets go of the address for a payment that waits for it once a block shows the transaction and another transaction asks', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    await w.send()
    w.node.count = 8
    const paying = w.payment()
    expect(await waits(paying)).toBe(true)
    await w.send()
    expect(await paying).toBe(8)
  })

  it('does not let go of a hold while the count has not passed the nonce', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    await w.send()
    expect(await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab, deadlineMs: 600 }))).toBe('limit')
  })

  it('never lets go of the hold of a transaction whose sheet is still open', async () => {
    const w = await world(7)
    const signing = w.send()
    const sheet = await nextSheet(w.fixture)
    w.node.count = 9
    expect(await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab, deadlineMs: 600 }))).toBe('limit')
    sheet.answer('reject')
    expect(await codeOf(signing)).toBe('denied')
  })

  it('keeps the hold when the node does not answer the count', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    await w.send()
    w.node.count = 8
    const base = w.fixture.reply.eth
    w.fixture.reply.eth = (fn, args) => { if (fn === 'getTransactionCount') throw new Error('down'); return base(fn, args) }
    expect(await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab, deadlineMs: 600 }))).toBe('limit')
    expect(await waits(w.payment())).toBe(true)
  })
})

describe('a nonce the page names', () => {
  it('waits for the payments of its address like any other and is held for its sheet', async () => {
    const w = await world(7)
    w.inFlight(7)
    w.fixture.auto.answer = 'confirm'
    const signing = w.send({ ...site, nonce: 3 })
    await later(30)
    expect(w.fixture.sheets).toHaveLength(0)
    w.ledger.unhold(KEY, 7)
    expect(nonceOf(await signing)).toBe(3)
    expect(w.seen.claims).toBe(1)
  })

  it('is held while its sheet is open, and a payment begun meanwhile takes the next nonce once the send is told', async () => {
    const w = await world(7)
    const signing = w.send({ ...site, nonce: 7 })
    const sheet = await nextSheet(w.fixture)
    let began: number | undefined
    const paying = w.payment().then((floor) => { began = floor })
    await later(30)
    expect(began).toBeUndefined()
    sheet.answer('confirm')
    const raw = await signing as Uint8Array
    expect(nonceOf(raw)).toBe(7)
    w.door.sent(ETH_ADDRESS_0, raw, 'sent')
    await paying
    expect(began).toBe(8)
  })

  it('never lowers what the address has taken: a payment that signed at 7 is not replaced by a site that names 7 and rejects, or names 3 and sends', async () => {
    const rejected = await world(7)
    rejected.ledger.take(KEY, 7)
    const signing = rejected.send({ ...site, nonce: 7 })
    const sheet = await nextSheet(rejected.fixture)
    sheet.answer('reject')
    expect(await codeOf(signing)).toBe('denied')
    expect(await rejected.payment()).toBe(8)

    const sent = await world(7)
    sent.ledger.take(KEY, 7)
    sent.fixture.auto.answer = 'confirm'
    const raw = await sent.send({ ...site, nonce: 3 }) as Uint8Array
    sent.door.sent(ETH_ADDRESS_0, raw, 'sent')
    expect(await sent.payment()).toBe(8)
  })

  it('does not lift the floor to a nonce far beyond the next free one, which nothing will fill', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send({ ...site, nonce: 1_000_000 }) as Uint8Array
    expect(nonceOf(raw)).toBe(1_000_000)
    w.door.sent(ETH_ADDRESS_0, raw, 'sent')
    expect(await w.payment()).toBe(7)
  })

  it('says it replaces an earlier transaction when it names a nonce the address has taken and no block shows yet, among the facts of the shell', async () => {
    const w = await world(7)
    w.ledger.take(KEY, 7)
    w.fixture.auto.answer = 'confirm'
    await w.send({ ...site, nonce: 7 })
    const asked = w.fixture.sheets[0]?.spec
    expect(asked?.facts.rows).toContainEqual({ label: 'Order', value: 'Replaces an earlier transaction from this address that is not in a block yet', shell: true })
    expect(asked === undefined ? [] : cleanConfirmSpec(asked).facts.rows.filter((row) => row.payload !== true).map((row) => row.label)).toContain('Order')
    expect(w.fixture.logs.some((line) => line.includes('replaces it'))).toBe(true)
  })

  it('says nothing of replacing when the nonce is the next free one, or one a block already shows', async () => {
    const free = await world(7)
    free.fixture.auto.answer = 'confirm'
    await free.send({ ...site, nonce: 7 })
    expect(free.fixture.sheets[0]?.spec.facts.rows.map((row) => row.label)).not.toContain('Order')

    const mined = await world(7)
    mined.ledger.take(KEY, 7)
    mined.fixture.auto.answer = 'confirm'
    await mined.send({ ...site, nonce: 3 })
    expect(mined.fixture.sheets[0]?.spec.facts.rows.map((row) => row.label)).not.toContain('Order')
  })

  it('is signed even when the node does not answer the count, which only tells whether it replaces something', async () => {
    const w = await world(7)
    const base = w.fixture.reply.eth
    w.fixture.reply.eth = (fn, args) => { if (fn === 'getTransactionCount') throw new Error('down'); return base(fn, args) }
    w.fixture.auto.answer = 'confirm'
    expect(nonceOf(await w.send({ ...site, nonce: 5 }))).toBe(5)
  })
})

describe('a payment signing through the wallet', () => {
  it('is not made to wait for the hold of its own address: it holds the turn, and names its nonce, while a site\'s transaction does wait', async () => {
    const w = await world(7)
    w.inFlight(7)
    w.fixture.auto.answer = 'confirm'
    w.fixture.newTab(4)
    const payment = { to: PAYEE, nonce: 9, gas: 21_000, value: '0x1', maxFeePerGas: '0x6fc23ac00', maxPriorityFeePerGas: '0x3b9aca00', chainId: 1 }
    const raw = await w.fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'ETH_0_1', 'signTransaction', [payment], { onBehalfOf: SITE, sender: 4 })
    expect(nonceOf(raw)).toBe(9)
    expect(w.seen.claims).toBe(0)
    expect(w.fixture.logs).toEqual([])
    expect(w.fixture.sheets).toHaveLength(1)
    const asking = w.send()
    await later(30)
    expect(w.seen.claims).toBe(1)
    expect(w.fixture.sheets).toHaveLength(1)
    w.ledger.unhold(KEY, 7)
    await asking
    expect(w.fixture.sheets).toHaveLength(2)
  })
})
