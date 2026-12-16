// An EthFS series takes its nonces through the door a site's own transaction uses, so it never signs at a nonce a payment holds and a payment never signs at one of its nonces.
import { describe, expect, it, vi } from 'vitest'
import { ETHFS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { encodeUpload } from '../../../packages/ethfs/integration/library/encoding.js'
import { FakeChain } from '../../../packages/ethfs/integration/library/tests/chain.test-helpers.js'
import { planWrite, signable } from '../../../packages/ethfs/integration/library/write.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { isAddressHeld } from '../../standards/standard-router.js'
import { AddressAwaitsAnswer } from '../../wallet/site-nonces.js'
import type { SiteNonceRequest } from '../../wallet/site-nonces.js'
import { nodeAnswers } from '../../wallet/tests/series-support.js'
import { codeOf, ETH_ADDRESS_0, INTEGRATION, nextSheet, SITE } from '../../wallet/tests/wallet-fixture.js'
import { PROBE_EVERY_MS } from '../executors/nonce-ledger.js'
import { siteHoldOf } from '../payment-holds.js'
import { UNCONFIRMED_HOLD_MS } from '../site-nonces.js'
import { claimOf, KEY, later, nonceOf, pass, rawAt, requestTold, site, txidOf, waits, world } from './site-nonces-rig.js'
import type { World } from './site-nonces-rig.js'

/** A series of `files` files, two transactions each, as the EthFS node plans it. */
async function series (files: number): Promise<Array<ReturnType<typeof signable>>> {
  const chain = new FakeChain()
  const planned = []
  for (let i = 0; i < files; i++) {
    const upload = encodeUpload(new TextEncoder().encode(`file number ${String(i)}`), `site/f${String(i)}.txt`, { type: 'text/plain' })
    const plan = await planWrite(chain.reader(), { chainId: 1, filename: upload.filename, content: upload.content, metadata: upload.metadata })
    planned.push(...plan.transactions.map(signable))
  }
  return planned
}

/** The series as main asks for it, inside a call that has `deadlineMs` left, for the tab of the site. */
const ask = async (w: World, transactions: unknown, deadlineMs = 60_000): Promise<unknown> =>
  await w.fixture.router.callInternal(ETHFS_PRINCIPAL, 'ETH_0_1', 'signTransactions', [transactions], {
    parent: { caller: SITE, onBehalfOf: SITE, sender: w.tab.id, depth: 1, deadlineAt: Date.now() + deadlineMs }
  })

/** How the EthFS node tells the door each send ended. */
const sent = (w: World, raw: unknown, outcome: 'sent' | 'not-sent' | 'unknown'): void => { w.door.sent(ETH_ADDRESS_0, raw as Uint8Array, outcome) }

describe('a series among the payments of its address', () => {
  it('waits for a payment that holds a nonce and ends with the limit, with no sheet and nothing signed', async () => {
    const w = await world(7)
    w.inFlight(7)
    w.fixture.auto.answer = 'confirm'
    const began = Date.now()
    const ended = await ask(w, await series(2), 800).then(() => undefined, (error: unknown) => error)
    expect((ended as { code?: string }).code).toBe('limit')
    expect(isAddressHeld(ended)).toBe(true)
    expect(Date.now() - began).toBeLessThan(780)
    expect(w.fixture.sheets).toHaveLength(0)
    expect(w.fixture.operate).not.toHaveBeenCalled()
    expect(w.ledger.heldAt(KEY, 8)).toBe(false)
  })

  it('goes on once the payment is in a block, and signs from the nonce after it', async () => {
    const w = await world(7)
    w.inFlight(7)
    w.fixture.auto.answer = 'confirm'
    const signing = ask(w, await series(1), 5_000)
    expect(await waits(signing)).toBe(true)
    w.node.count = 8
    w.ledger.unhold(KEY, 7)
    expect(((await signing) as Uint8Array[]).map(nonceOf)).toEqual([8, 9])
  })

  it('signs every member at the nonce it holds, the first after the payments and the rest in a row', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raws = await ask(w, await series(2)) as Uint8Array[]
    expect(raws.map(nonceOf)).toEqual([7, 8, 9, 10])
    expect(w.seen.claims).toBe(4)
    expect(w.seen.signed).toBe(4)
    for (const nonce of [7, 8, 9, 10]) expect(w.ledger.heldAt(KEY, nonce)).toBe(true)
  })

  it('makes a payment wait once it is signed, until the sends are told, and the payment then signs after the series', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raws = await ask(w, await series(2)) as Uint8Array[]
    let floor: number | undefined
    const paying = w.payment().then((value) => { floor = value })
    expect(await waits(paying)).toBe(true)
    // Signed and nothing sent for longer than the grace of a transaction sent at once: the series still has bytes to send, so the address stays held.
    await pass(w, UNCONFIRMED_HOLD_MS + PROBE_EVERY_MS)
    expect(floor).toBeUndefined()
    for (const raw of raws) { sent(w, raw, 'sent'); w.pool(raw) }
    await paying
    expect(floor).toBe(11)
  })

  it('is told to a payment as a request the person has not answered while its sheet is open, and as one being signed by the Account once the person confirmed it', async () => {
    const w = await world(7)
    const { account } = w.fixture
    w.fixture.operate.mockRestore()
    const original = account.accountOperate.bind(account)
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    vi.spyOn(account, 'accountOperate').mockImplementation(async (...args) => { await gate; return await original(...args) })
    const asking = ask(w, await series(1))
    const sheet = await nextSheet(w.fixture)
    expect(await requestTold(w.payment())).toEqual({ origin: SITE, elsewhere: false })
    sheet.answer('confirm')
    await later(40)
    expect(await requestTold(w.payment())).toEqual({ origin: SITE, elsewhere: false, signing: true })
    release()
    expect((await asking as Uint8Array[]).map(nonceOf)).toEqual([7, 8])
  })

  it('leaves nothing held or taken when the person rejects it, when the sheet closes, and when a member is refused', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'reject'
    expect(await codeOf(ask(w, await series(2)))).toBe('denied')
    w.fixture.auto.answer = 'cancelled'
    expect(await codeOf(ask(w, await series(2)))).toBe('closed')
    w.fixture.auto.answer = 'confirm'
    const planned = await series(1)
    expect(await codeOf(ask(w, planned.map((tx, i) => i === 1 ? { ...tx, chainId: 11155111 } : tx)))).toBe('invalid')
    expect(w.seen.claims).toBeGreaterThanOrEqual(6)
    expect(w.seen.unsigned).toBe(w.seen.claims)
    expect(w.ledger.holdsOf(KEY)).toEqual([])
    expect(w.ledger.floorOf(KEY)).toBe(0)
    expect(await w.payment()).toBe(7)
  })

  it('gives every nonce back when the page leaves while the key is still being used, and the floor stays', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const gone = new AbortController()
    w.fixture.operate.mockRestore()
    const { account } = w.fixture
    const original = account.accountOperate.bind(account)
    let used = 0
    const spy = vi.spyOn(account, 'accountOperate').mockImplementation(async (...args) => {
      const answer = await original(...args)
      used += 1
      if (used === 2) gone.abort()
      return answer
    })
    const planned = await series(2)
    const code = await codeOf(w.fixture.router.callInternal(ETHFS_PRINCIPAL, 'ETH_0_1', 'signTransactions', [planned], {
      parent: { caller: SITE, onBehalfOf: SITE, sender: w.tab.id, depth: 1, deadlineAt: Date.now() + 60_000 },
      signal: gone.signal
    }))
    spy.mockRestore()
    expect(code).toBe('closed')
    await vi.waitFor(() => { expect(w.seen.unsigned).toBe(4) })
    expect(w.seen.claims).toBe(4)
    expect(w.ledger.holdsOf(KEY)).toEqual([])
    expect(w.ledger.floorOf(KEY)).toBe(0)
  })
})

describe('the sends of a series, told to the door one by one', () => {
  it('leaves the floor at the first member that was not sent, and a payment signs there', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raws = await ask(w, await series(2)) as Uint8Array[]
    sent(w, raws[0], 'sent')
    w.pool(raws[0])
    sent(w, raws[1], 'sent')
    w.pool(raws[1])
    sent(w, raws[2], 'not-sent')
    sent(w, raws[3], 'not-sent')
    expect(w.ledger.floorOf(KEY)).toBe(9)
    expect(w.ledger.heldAt(KEY, 9)).toBe(false)
    expect(w.ledger.heldAt(KEY, 10)).toBe(false)
    expect(await w.payment()).toBe(9)
  })

  it('lets a payment fill a nonce given back below the series, and then sign at the first member that was not sent', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    w.inFlight(7)
    w.ledger.unhold(KEY, 7)
    const raws = await ask(w, await series(2)) as Uint8Array[]
    expect(raws.map(nonceOf)).toEqual([8, 9, 10, 11])
    // The network refuses the payment's bytes after the series was signed: 7 is given back, below every member, so a take of a member would leave it a gap.
    w.ledger.release(KEY, 7)
    expect(w.ledger.floorOf(KEY)).toBe(7)
    for (const raw of raws.slice(0, 2)) { sent(w, raw, 'sent'); w.pool(raw) }
    for (const raw of raws.slice(2)) sent(w, raw, 'not-sent')
    expect(w.ledger.floorOf(KEY)).toBe(7)
    const paying = async (): Promise<number> => await w.ledger.exclusive(KEY, async (floor) => {
      const nonce = Math.max(w.node.count, floor)
      w.ledger.take(KEY, nonce)
      return nonce
    })
    expect(await paying()).toBe(7)
    expect(await paying()).toBe(10)
  })

  it('keeps a member whose send ended with no answer held until a block has it or the node does not know it, and takes nothing for it', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raws = await ask(w, await series(1)) as Uint8Array[]
    sent(w, raws[0], 'sent')
    w.pool(raws[0])
    sent(w, raws[1], 'unknown')
    expect(w.ledger.floorOf(KEY)).toBe(8)
    const paying = w.payment()
    expect(await waits(paying)).toBe(true)
    await pass(w, UNCONFIRMED_HOLD_MS + PROBE_EVERY_MS)
    expect(await paying).toBe(8)
  })

  it('keeps a member held when the node knows it, past the grace', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raws = await ask(w, await series(1)) as Uint8Array[]
    sent(w, raws[0], 'sent')
    w.pool(raws[0])
    sent(w, raws[1], 'unknown')
    w.pool(raws[1])
    const paying = w.payment()
    await pass(w, UNCONFIRMED_HOLD_MS)
    expect(await waits(paying)).toBe(true)
    w.mine(raws[1])
    await pass(w, PROBE_EVERY_MS)
    expect(await paying).toBe(9)
  })
})

describe('a site\'s own transaction beside a series', () => {
  it('waits for the series, which the wallet\'s single signTransaction asks of the same door, and ends with the limit', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    await ask(w, await series(1))
    const began = Date.now()
    expect(await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab, deadlineMs: 800 }))).toBe('limit')
    expect(Date.now() - began).toBeLessThan(780)
  })

  it('signs after the series once its sends are told', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raws = await ask(w, await series(1)) as Uint8Array[]
    const signing = w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab, deadlineMs: 5_000 })
    expect(await waits(signing)).toBe(true)
    for (const raw of raws) { sent(w, raw, 'sent'); w.pool(raw) }
    expect(nonceOf(await signing)).toBe(9)
  })

  it('does not let a page that names the nonce of a member not sent yet replace it: the page waits and ends with the limit, with no sheet', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raws = await ask(w, await series(1)) as Uint8Array[]
    const sheets = w.fixture.sheets.length
    const began = Date.now()
    expect(await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [{ ...site, nonce: 8 }], { tab: w.tab, deadlineMs: 800 }))).toBe('limit')
    expect(Date.now() - began).toBeLessThan(780)
    expect(w.fixture.sheets).toHaveLength(sheets)
    expect(w.ledger.heldAt(KEY, 8)).toBe(true)
    // Once the member's send is told it is a sent transaction, and a page may speed it up.
    sent(w, raws[0], 'sent')
    sent(w, raws[1], 'sent')
    w.pool(raws[0])
    w.pool(raws[1])
    w.fixture.auto.answer = 'reject'
    expect(await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [{ ...site, nonce: 8 }], { tab: w.tab, deadlineMs: 5_000 }))).toBe('denied')
    expect(w.fixture.sheets).toHaveLength(sheets + 1)
  })

  it('ends a series at once, with the limit and the words of a request that waits for the person, when a transaction of the site has its sheet open', async () => {
    const w = await world(7)
    const signing = w.send()
    await waits(signing)
    w.fixture.auto.answer = 'confirm'
    const began = Date.now()
    const ended = await ask(w, await series(1), 60_000).then(() => undefined, (error: unknown) => error)
    expect((ended as { code?: string }).code).toBe('limit')
    expect((ended as Error).message).toContain('waiting for the person')
    expect(isAddressHeld(ended)).toBe(true)
    expect(Date.now() - began).toBeLessThan(5_000)
    expect(w.fixture.operate).not.toHaveBeenCalled()
    w.fixture.sheets[0]?.answer('reject')
    await signing.catch(() => undefined)
  })
})

describe('what the person may let go of beside a series', () => {
  it('is no member whose send is not told, though it is a plain site transaction signed and not sent', async () => {
    const plain = await world(7)
    plain.fixture.auto.answer = 'confirm'
    const raw = await plain.send() as Uint8Array
    expect(siteHoldOf([], txidOf(raw), plain.ledger)).toBe(txidOf(raw))

    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raws = await ask(w, await series(1)) as Uint8Array[]
    // The browser will still send each of these: letting go of one would hand its nonce to a payment while the series signs on.
    for (const each of raws) expect(siteHoldOf([], txidOf(each), w.ledger)).toBeUndefined()
  })

  it('is offered for a member whose send ended with no answer, which the browser will not send again', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raws = await ask(w, await series(1)) as Uint8Array[]
    sent(w, raws[0], 'sent')
    w.pool(raws[0])
    sent(w, raws[1], 'unknown')
    w.pool(raws[1])
    expect(w.ledger.holdOn(txidOf(raws[1]))).toEqual({})
    expect(siteHoldOf([], txidOf(raws[1]), w.ledger)).toBe(txidOf(raws[1]))
  })
})

describe('the room the door keeps for a series', () => {
  /** A claim of the series' kind for the nonce after the ones held, with the node counting 7. */
  const member = (nonce: number | undefined, signal: AbortSignal, ofSeries = true): SiteNonceRequest => ({
    chainId: 1,
    origin: SITE,
    address: ETH_ADDRESS_0,
    latest: async () => 7,
    signal,
    waiting: () => {},
    ...ofSeries ? { sendsLater: true as const } : {},
    ...nonce === undefined ? {} : { given: nonce }
  })

  it('holds a series of 256 members whole beside the transactions of the site that come after, because forgetting one would leave its nonce held by nothing', async () => {
    const w = await world(7)
    const { signal } = new AbortController()
    for (let at = 0; at < 256; at += 1) await w.door.claim(member(at === 0 ? undefined : 7 + at, signal))
    await w.door.claim(member(7 + 256, signal, false))
    // A hold the door no longer knows is another's, and a page that names its nonce waits for it: this claim answers at once only while the series is still the door's own.
    const next = await w.door.claim(member(7 + 257, AbortSignal.timeout(1_000), false))
    expect(next.nonce).toBe(7 + 257)
    for (const nonce of [7, 8, 7 + 255]) expect(w.ledger.heldAt(KEY, nonce)).toBe(true)
    // The series' slots are not counted against the room of the transactions beside it, so the page's slot at 7+256 is still the door's: a page that names its nonce joins it at once.
    const joins = await w.door.claim(member(7 + 256, AbortSignal.timeout(1_000), false)).then((claim) => claim.nonce, () => 'waited')
    expect(joins).toBe(7 + 256)
  })
})

describe('the room the door keeps when uploads follow one another on other addresses', () => {
  /** Hundreds of members are claimed and signed one after the other, about 4 ms each on an idle machine: the work is sized, not the default 5 s, so a loaded machine finishes it. */
  const UPLOADS_MS = 60_000

  /** An upload of `members` transactions from `address`, signed and every send told taken: the slots of a series that has ended. */
  async function upload (w: World, address: string, members: number): Promise<void> {
    const raws: Uint8Array[] = []
    for (let at = 0; at < members; at += 1) {
      const claim = await w.door.claim(claimOf(address, at === 0 ? undefined : 7 + at, true))
      const raw = rawAt(claim.nonce)
      claim.signed(raw)
      raws.push(raw)
    }
    for (const raw of raws) w.door.sent(address, raw, 'sent')
  }

  /** Whether a speed-up of the transaction at 7 of `address` is tracked: the door still holds that slot. */
  async function tracksSpeedUp (w: World, address: string): Promise<boolean> {
    const claim = await w.door.claim(claimOf(address, 7))
    const faster = rawAt(7, 3_000_000_000n)
    claim.signed(faster)
    return w.ledger.holdOn(txidOf(faster)) !== undefined
  }

  it('forgets the oldest slots of the uploads before when a series begins, so the door holds 256 slots beside the one in progress and not 256 for each address', async () => {
    const w = await world(7)
    const addresses = ['0x2222222222222222222222222222222222222222', '0x3333333333333333333333333333333333333333', '0x4444444444444444444444444444444444444444']
    for (const address of addresses) await upload(w, address, 256)
    expect(await tracksSpeedUp(w, addresses[0] as string)).toBe(false)
    expect(await tracksSpeedUp(w, addresses[1] as string)).toBe(true)
    expect(await tracksSpeedUp(w, addresses[2] as string)).toBe(true)
  }, UPLOADS_MS)

  it('keeps every slot of an upload whole while it is signed, though the slots of the uploads before are many', async () => {
    const w = await world(7)
    const [first, second] = ['0x2222222222222222222222222222222222222222', '0x3333333333333333333333333333333333333333']
    await upload(w, first as string, 256)
    await upload(w, second as string, 256)
    expect(await tracksSpeedUp(w, first as string)).toBe(true)
    expect(await tracksSpeedUp(w, second as string)).toBe(true)
  }, UPLOADS_MS)
})

describe('how long a site can take to sign', () => {
  it('is not bounded by the standard, which gives the functions that sign no deadline: the time the door holds an address for a sheet is not set against one', () => {
    const eth = OFFICIAL_MODULES.find((module) => module.code === 'ETH_0_1')
    for (const fn of ['signTransaction', 'signTransactions']) {
      expect(eth?.functions[fn], fn).toMatchObject({ effect: 'account' })
      expect(eth?.functions[fn], fn).not.toHaveProperty('deadlineMs')
    }
  })
})

describe('what a transaction of the site is told it waits for', () => {
  /** A transaction of the site for the next free nonce that waits, as the door asks, and gives up after a moment; what it was told it waits for, each once. */
  async function toldWhileWaiting (w: World): Promise<unknown[]> {
    const told: unknown[] = []
    const request: SiteNonceRequest = { ...claimOf(ETH_ADDRESS_0), waiting: (on, by) => { if (on) told.push(by) }, signal: AbortSignal.timeout(60) }
    await w.door.claim(request).then(() => undefined, () => undefined)
    return [...new Set(told)]
  }

  it('is a series when a series that signed its transactions has not sent them all', async () => {
    const w = await world(7)
    const member = await w.door.claim(claimOf(ETH_ADDRESS_0, undefined, true))
    member.signed(rawAt(member.nonce))
    expect(await toldWhileWaiting(w)).toEqual(['series'])
  })

  it('is a request nobody has answered while the first member that holds a nonce has not been signed yet: the person owes the series an answer, which no clock of the transaction counts', async () => {
    const w = await world(7)
    await w.door.claim(claimOf(ETH_ADDRESS_0, undefined, true))
    expect(await toldWhileWaiting(w)).toEqual(['request'])
    await expect(w.door.claim(claimOf(ETH_ADDRESS_0, undefined, true))).rejects.toBeInstanceOf(AddressAwaitsAnswer)
  })

  it('is another transaction of a site that is not told over when no series holds the address, and a payment or a turn when only that does', async () => {
    const site = await world(7)
    const signed = await site.door.claim(claimOf(ETH_ADDRESS_0))
    signed.signed(rawAt(signed.nonce))
    expect(await toldWhileWaiting(site)).toEqual(['site'])
    const payment = await world(7)
    payment.inFlight(7)
    expect(await toldWhileWaiting(payment)).toEqual(['other'])
  })
})

describe('two plans asked for together for one address', () => {
  /** The steps of a plan that stores a file, as the library plans them: what an integration hands the wallet's plan group. */
  async function steps (): Promise<Array<{ to: string, data: Uint8Array, gas: number }>> {
    const upload = encodeUpload(new TextEncoder().encode('one file'), 'site/f.txt', { type: 'text/plain' })
    const plan = await planWrite(new FakeChain().reader(), { chainId: 1, filename: upload.filename, content: upload.content, metadata: upload.metadata })
    return plan.transactions.map((tx) => ({ to: tx.to, data: tx.data, gas: tx.gas }))
  }
  /** An integration of the person's asks for the plan for the site, on the tab of the site. */
  const askPlan = async (w: World, plan: unknown): Promise<{ readonly id: string }> =>
    await w.fixture.call('ETH_0_1', 'sendPlan', [{ chainId: 1, steps: plan }], { caller: INTEGRATION, onBehalfOf: SITE, sender: w.tab.id }) as { readonly id: string }

  it('opens one sheet and signs once: the call that reaches the address second ends at once with the limit and the words of a request that waits for the person', async () => {
    const w = await world(7)
    nodeAnswers(w.fixture, { sendRawTransaction: (args: readonly unknown[]) => txidOf(args[0]), getTransactionReceipt: null })
    const plan = await steps()
    const ended: Array<{ readonly progress: { readonly id: string } } | { readonly error: Error }> = []
    const asking = [askPlan(w, plan), askPlan(w, plan)].map(async (call) => await call.then((progress) => { ended.push({ progress }) }, (error: unknown) => { ended.push({ error: error as Error }) }))
    const sheet = await nextSheet(w.fixture)
    await later(60)
    // Before the person answered, one of the two had ended, and it is the one that never reached a sheet.
    expect(ended).toHaveLength(1)
    const refusal = (ended[0] as { readonly error: Error }).error
    expect((refusal as { code?: string }).code).toBe('limit')
    expect(refusal.message).toContain('waiting for the person')
    expect(isAddressHeld(refusal)).toBe(true)
    expect(w.fixture.sheets).toHaveLength(1)
    expect(w.fixture.operate).not.toHaveBeenCalled()
    sheet.answer('confirm')
    await Promise.all(asking)
    const taken = ended[1] as { readonly progress: { readonly id: string } }
    expect(taken.progress.id).toEqual(expect.any(String))
    expect(w.fixture.sheets).toHaveLength(1)
    expect(w.seen.signed).toBe(plan.length)
    for (const at of plan.keys()) expect(w.ledger.heldAt(KEY, 7 + at)).toBe(true)
    w.fixture.series?.cancel(`${INTEGRATION}\n${SITE}`, taken.progress.id)
  })
})
