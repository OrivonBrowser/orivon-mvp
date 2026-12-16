// A plan of storage takes its nonces through the door a site's own transaction uses, so it never signs at a nonce a payment holds and a payment never signs at one of its nonces.
// The plan is asked as an integration of the person's asks it, and the series sender tells the door how each send ended: the fake node's answers decide sent, not sent and unknown.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { encodeUpload } from '../../../packages/ethfs/integration/library/encoding.js'
import { FakeChain } from '../../../packages/ethfs/integration/library/tests/chain.test-helpers.js'
import { planWrite } from '../../../packages/ethfs/integration/library/write.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { isAddressHeld } from '../../standards/standard-router.js'
import type { SeriesProgress } from '../../wallet/series-store.js'
import { AddressAwaitsAnswer } from '../../wallet/site-nonces.js'
import type { SiteNonceRequest } from '../../wallet/site-nonces.js'
import { call as unknownCall, nodeAnswers } from '../../wallet/tests/series-support.js'
import { codeOf, ETH_ADDRESS_0, INTEGRATION, MINED, nextSheet, SITE } from '../../wallet/tests/wallet-fixture.js'
import { PROBE_EVERY_MS } from '../executors/nonce-ledger.js'
import { siteHoldOf } from '../payment-holds.js'
import { UNCONFIRMED_HOLD_MS } from '../site-nonces.js'
import { claimOf, KEY, later, nonceOf, pass, rawAt, requestTold, site, txidOf, waits, world } from './site-nonces-rig.js'
import type { World } from './site-nonces-rig.js'

const OWNER = `${INTEGRATION}\n${SITE}`

type Steps = Array<{ to: string, data: Uint8Array, gas: number }>

/** The steps of a plan that stores `files` files, two transactions each, as the library plans them. */
async function series (files: number): Promise<Steps> {
  const chain = new FakeChain()
  const planned: Steps = []
  for (let i = 0; i < files; i++) {
    const upload = encodeUpload(new TextEncoder().encode(`file number ${String(i)}`), `site/f${String(i)}.txt`, { type: 'text/plain' })
    const plan = await planWrite(chain.reader(), { chainId: 1, filename: upload.filename, content: upload.content, metadata: upload.metadata })
    planned.push(...plan.transactions.map((tx) => ({ to: tx.to, data: tx.data, gas: tx.gas })))
  }
  return planned
}

/** An integration of the person's asks for the plan for the site, on the tab of the site, inside a call that has `deadlineMs` left; `abandoned` is the page leaving. */
const askPlan = async (w: World, steps: unknown, deadlineMs = 60_000, abandoned?: AbortSignal): Promise<SeriesProgress> =>
  await w.fixture.call('ETH_0_1', 'sendPlan', [{ chainId: 1, steps }], { caller: INTEGRATION, onBehalfOf: SITE, sender: w.tab.id, deadlineMs }, abandoned) as SeriesProgress

/** Waits for the plan to be over, sent or stopped, and answers its record. */
async function untilOver (w: World, id: string): Promise<SeriesProgress> {
  for (let turn = 0; turn < 1_000; turn += 1) {
    const status = w.fixture.series?.status(OWNER, id)
    if (status !== undefined && status.state !== 'sending' && status.state !== 'stopping') return status
    await later(5)
  }
  throw new Error('the plan did not end')
}

/** The bytes the Account signed, in the order the door was told of them: every member of a plan, whether or not the browser ever sends it. Taken before the plan is asked. */
function signedBytes (w: World): Uint8Array[] {
  const signed: Uint8Array[] = []
  const claim = w.door.claim
  w.door.claim = async (request) => {
    const taken = await claim(request)
    return { ...taken, signed: (raw) => { if (raw !== undefined) signed.push(raw); taken.signed(raw) } }
  }
  return signed
}

/** How the node ends a send it was handed: `refused` is a refusal that certainly took nothing, `unanswered` a send with no answer that the node never saw, and `unanswered-known` one with no answer that its pool holds. */
type Ending = 'refused' | 'unanswered' | 'unanswered-known'

interface Node {
  /** Every transaction the wallet handed the node, in the order it did. */
  readonly sent: Uint8Array[]
  /** No transaction is in a block, and no receipt shows, until it is open. */
  readonly gate: { open: boolean }
  /** How the node ends the send at a place of `sent`; a place with no entry is taken, and the node's pool knows it. */
  readonly ends: Map<number, Ending>
  /** Makes every send wait, from now on, until the returned release is called. */
  readonly stall: () => () => void
}

/** Every node answers its waits after a test, so no plan is left sending. */
const lettingGo: Array<() => void> = []
afterEach(() => { for (const letGo of lettingGo.splice(0)) letGo() })

/** The node the wallet's plan is sent to. */
function node (w: World, options: { readonly open?: boolean } = {}): Node {
  const sent: Uint8Array[] = []
  const gate = { open: options.open ?? false }
  const ends = new Map<number, Ending>()
  const releases: Array<() => void> = []
  let waiting: Promise<void> | undefined
  nodeAnswers(w.fixture, {
    sendRawTransaction: async (args: readonly unknown[]) => {
      const raw = args[0] as Uint8Array
      const at = sent.length
      sent.push(raw)
      await waiting
      const end = ends.get(at)
      if (end === 'refused') throw fail('invalid', 'the network refused the transaction')
      if (end !== 'unanswered') w.pool(raw)
      if (end !== undefined) throw fail('timeout', 'the node did not answer')
      return txidOf(raw)
    },
    getTransactionReceipt: () => gate.open ? MINED : null
  })
  lettingGo.push(() => { gate.open = true; for (const release of releases.splice(0)) release() })
  return {
    sent,
    gate,
    ends,
    stall: () => {
      let release: () => void = () => {}
      waiting = new Promise<void>((resolve) => { release = resolve })
      releases.push(release)
      return () => { waiting = undefined; release() }
    }
  }
}

describe('a plan among the payments of its address', () => {
  it('waits for a payment that holds a nonce and ends with the limit, with no sheet and nothing signed', async () => {
    const w = await world(7)
    const n = node(w)
    w.inFlight(7)
    w.fixture.auto.answer = 'confirm'
    const began = Date.now()
    const ended = await askPlan(w, await series(2), 800).then(() => undefined, (error: unknown) => error)
    expect((ended as { code?: string }).code).toBe('limit')
    expect(isAddressHeld(ended)).toBe(true)
    expect(Date.now() - began).toBeLessThan(780)
    expect(w.fixture.sheets).toHaveLength(0)
    expect(w.fixture.operate).not.toHaveBeenCalled()
    expect(w.ledger.heldAt(KEY, 8)).toBe(false)
    expect(n.sent).toEqual([])
  })

  it('goes on once the payment is in a block, and signs from the nonce after it', async () => {
    const w = await world(7)
    const signed = signedBytes(w)
    node(w, { open: true })
    w.inFlight(7)
    w.fixture.auto.answer = 'confirm'
    const signing = askPlan(w, await series(1), 5_000)
    expect(await waits(signing)).toBe(true)
    w.node.count = 8
    w.ledger.unhold(KEY, 7)
    await untilOver(w, (await signing).id)
    expect(signed.map(nonceOf)).toEqual([8, 9])
  })

  it('signs every member at the nonce it holds, the first after the payments and the rest in a row', async () => {
    const w = await world(7)
    const signed = signedBytes(w)
    node(w)
    w.fixture.auto.answer = 'confirm'
    await askPlan(w, await series(2))
    expect(signed.map(nonceOf)).toEqual([7, 8, 9, 10])
    expect(w.seen.claims).toBe(4)
    expect(w.seen.signed).toBe(4)
    for (const nonce of [7, 8, 9, 10]) expect(w.ledger.heldAt(KEY, nonce)).toBe(true)
  })

  it('makes a payment wait once it is signed, until the sends are told, and the payment then signs after the plan', async () => {
    const w = await world(7)
    const n = node(w)
    w.fixture.auto.answer = 'confirm'
    await askPlan(w, await series(2))
    let floor: number | undefined
    const paying = w.payment().then((value) => { floor = value })
    expect(await waits(paying)).toBe(true)
    // The first is sent and no block shows it, and three have not been sent: for longer than the grace of a transaction sent at once the plan still has bytes to send, so the address stays held.
    await pass(w, UNCONFIRMED_HOLD_MS + PROBE_EVERY_MS)
    expect(floor).toBeUndefined()
    expect(n.sent).toHaveLength(1)
    n.gate.open = true
    await paying
    expect(floor).toBe(11)
  })

  it('is told to a payment as a request the person has not answered while its sheet is open, and as one being signed by the Account once the person confirmed it', async () => {
    const w = await world(7)
    const signed = signedBytes(w)
    node(w, { open: true })
    const { account } = w.fixture
    w.fixture.operate.mockRestore()
    const original = account.accountOperate.bind(account)
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    vi.spyOn(account, 'accountOperate').mockImplementation(async (...args) => { await gate; return await original(...args) })
    const asking = askPlan(w, await series(1))
    const sheet = await nextSheet(w.fixture)
    expect(await requestTold(w.payment())).toEqual({ origin: SITE, elsewhere: false })
    sheet.answer('confirm')
    await later(40)
    expect(await requestTold(w.payment())).toEqual({ origin: SITE, elsewhere: false, signing: true })
    release()
    await untilOver(w, (await asking).id)
    expect(signed.map(nonceOf)).toEqual([7, 8])
  })

  it('leaves nothing held or taken when the person rejects it, when the sheet closes, and when a member is not storage', async () => {
    const w = await world(7)
    const n = node(w)
    w.fixture.auto.answer = 'reject'
    expect(await codeOf(askPlan(w, await series(2)))).toBe('denied')
    w.fixture.auto.answer = 'cancelled'
    expect(await codeOf(askPlan(w, await series(2)))).toBe('closed')
    w.fixture.auto.answer = 'confirm'
    expect(await codeOf(askPlan(w, [...await series(1), unknownCall()]))).toBe('invalid')
    expect(w.seen.claims).toBeGreaterThanOrEqual(6)
    expect(w.seen.unsigned).toBe(w.seen.claims)
    expect(w.ledger.holdsOf(KEY)).toEqual([])
    expect(w.ledger.floorOf(KEY)).toBe(0)
    expect(await w.payment()).toBe(7)
    expect(n.sent).toEqual([])
  })

  it('gives every nonce back when the page leaves while the key is still being used, and the floor stays', async () => {
    const w = await world(7)
    const n = node(w)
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
    const code = await codeOf(askPlan(w, await series(2), 60_000, gone.signal))
    spy.mockRestore()
    expect(code).toBe('closed')
    await vi.waitFor(() => { expect(w.seen.unsigned).toBe(4) })
    expect(w.seen.claims).toBe(4)
    expect(w.ledger.holdsOf(KEY)).toEqual([])
    expect(w.ledger.floorOf(KEY)).toBe(0)
    expect(n.sent).toEqual([])
    expect(w.fixture.series?.kept(OWNER)).toBe(0)
  })
})

describe('the sends of a plan, told to the door one by one by the sender', () => {
  it('leaves the floor at the first member that was not sent, and a payment signs there', async () => {
    const w = await world(7)
    const n = node(w, { open: true })
    n.ends.set(2, 'refused')
    w.fixture.auto.answer = 'confirm'
    const ended = await untilOver(w, (await askPlan(w, await series(2))).id)
    expect(ended.state).toBe('failed')
    expect(n.sent).toHaveLength(3)
    expect(w.ledger.floorOf(KEY)).toBe(9)
    expect(w.ledger.heldAt(KEY, 9)).toBe(false)
    expect(w.ledger.heldAt(KEY, 10)).toBe(false)
    expect(await w.payment()).toBe(9)
  })

  it('lets a payment fill a nonce given back below the plan, and then sign at the first member that was not sent', async () => {
    const w = await world(7)
    const signed = signedBytes(w)
    const n = node(w)
    n.ends.set(2, 'refused')
    w.fixture.auto.answer = 'confirm'
    w.inFlight(7)
    w.ledger.unhold(KEY, 7)
    const { id } = await askPlan(w, await series(2))
    expect(signed.map(nonceOf)).toEqual([8, 9, 10, 11])
    // The network refuses the payment's bytes after the plan was signed: 7 is given back, below every member, so a take of a member would leave it a gap.
    w.ledger.release(KEY, 7)
    expect(w.ledger.floorOf(KEY)).toBe(7)
    n.gate.open = true
    await untilOver(w, id)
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
    const n = node(w, { open: true })
    n.ends.set(1, 'unanswered')
    w.fixture.auto.answer = 'confirm'
    const ended = await untilOver(w, (await askPlan(w, await series(1))).id)
    expect(ended.steps.map((step) => step.state)).toEqual(['mined', 'failed'])
    expect(w.ledger.floorOf(KEY)).toBe(8)
    const paying = w.payment()
    expect(await waits(paying)).toBe(true)
    await pass(w, UNCONFIRMED_HOLD_MS + PROBE_EVERY_MS)
    expect(await paying).toBe(8)
  })

  it('keeps a member held when the node knows it, past the grace', async () => {
    const w = await world(7)
    const n = node(w, { open: true })
    n.ends.set(1, 'unanswered-known')
    w.fixture.auto.answer = 'confirm'
    await untilOver(w, (await askPlan(w, await series(1))).id)
    const paying = w.payment()
    await pass(w, UNCONFIRMED_HOLD_MS)
    expect(await waits(paying)).toBe(true)
    w.mine(n.sent[1] as Uint8Array)
    await pass(w, PROBE_EVERY_MS)
    expect(await paying).toBe(9)
  })
})

describe('a site\'s own transaction beside a plan', () => {
  it('waits for the plan, which the wallet\'s single signTransaction asks of the same door, and ends with the limit', async () => {
    const w = await world(7)
    node(w)
    w.fixture.auto.answer = 'confirm'
    await askPlan(w, await series(1))
    const began = Date.now()
    expect(await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab, deadlineMs: 800 }))).toBe('limit')
    expect(Date.now() - began).toBeLessThan(780)
  })

  it('signs after the plan once its sends are told', async () => {
    const w = await world(7)
    const n = node(w)
    w.fixture.auto.answer = 'confirm'
    await askPlan(w, await series(1))
    const signing = w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab, deadlineMs: 5_000 })
    expect(await waits(signing)).toBe(true)
    n.gate.open = true
    expect(nonceOf(await signing)).toBe(9)
  })

  it('does not let a page that names the nonce of a member not sent yet replace it: the page waits and ends with the limit, with no sheet', async () => {
    const w = await world(7)
    const n = node(w)
    w.fixture.auto.answer = 'confirm'
    const { id } = await askPlan(w, await series(1))
    const sheets = w.fixture.sheets.length
    const began = Date.now()
    expect(await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [{ ...site, nonce: 8 }], { tab: w.tab, deadlineMs: 800 }))).toBe('limit')
    expect(Date.now() - began).toBeLessThan(780)
    expect(w.fixture.sheets).toHaveLength(sheets)
    expect(w.ledger.heldAt(KEY, 8)).toBe(true)
    // Once the member's send is told it is a sent transaction, and a page may speed it up.
    n.gate.open = true
    await untilOver(w, id)
    w.fixture.auto.answer = 'reject'
    expect(await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [{ ...site, nonce: 8 }], { tab: w.tab, deadlineMs: 5_000 }))).toBe('denied')
    expect(w.fixture.sheets).toHaveLength(sheets + 1)
  })

  it('ends a plan at once, with the limit and the words of a request that waits for the person, when a transaction of the site has its sheet open', async () => {
    const w = await world(7)
    const n = node(w)
    const signing = w.send()
    await waits(signing)
    w.fixture.auto.answer = 'confirm'
    const began = Date.now()
    const ended = await askPlan(w, await series(1)).then(() => undefined, (error: unknown) => error)
    expect((ended as { code?: string }).code).toBe('limit')
    expect((ended as Error).message).toContain('waiting for the person')
    expect(isAddressHeld(ended)).toBe(true)
    expect(Date.now() - began).toBeLessThan(5_000)
    expect(w.fixture.operate).not.toHaveBeenCalled()
    expect(n.sent).toEqual([])
    w.fixture.sheets[0]?.answer('reject')
    await signing.catch(() => undefined)
  })
})

describe('what the person may let go of beside a plan', () => {
  it('is no member whose send is not told, though it is a plain site transaction signed and not sent', async () => {
    const plain = await world(7)
    plain.fixture.auto.answer = 'confirm'
    const raw = await plain.send() as Uint8Array
    expect(siteHoldOf([], txidOf(raw), plain.ledger)).toBe(txidOf(raw))

    const w = await world(7)
    const signed = signedBytes(w)
    const n = node(w)
    // The node is handed the first member and does not answer: no send of the plan is told yet.
    const letGo = n.stall()
    w.fixture.auto.answer = 'confirm'
    await askPlan(w, await series(1))
    await later(40)
    expect(signed).toHaveLength(2)
    // The browser will still send each of these: letting go of one would hand its nonce to a payment while the plan signs on.
    for (const each of signed) expect(siteHoldOf([], txidOf(each), w.ledger)).toBeUndefined()
    letGo()
  })

  it('is offered for a member whose send ended with no answer, which the browser will not send again', async () => {
    const w = await world(7)
    const n = node(w, { open: true })
    n.ends.set(1, 'unanswered-known')
    w.fixture.auto.answer = 'confirm'
    await untilOver(w, (await askPlan(w, await series(1))).id)
    const unanswered = n.sent[1] as Uint8Array
    expect(w.ledger.holdOn(txidOf(unanswered))).toEqual({})
    expect(siteHoldOf([], txidOf(unanswered), w.ledger)).toBe(txidOf(unanswered))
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
    for (const fn of ['signTransaction', 'sendPlan']) {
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
  it('opens one sheet and signs once: the call that reaches the address second ends at once with the limit and the words of a request that waits for the person', async () => {
    const w = await world(7)
    nodeAnswers(w.fixture, { sendRawTransaction: (args: readonly unknown[]) => txidOf(args[0]), getTransactionReceipt: null })
    const plan = await series(1)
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
    w.fixture.series?.cancel(OWNER, taken.progress.id)
  })
})
