// What the runner does when the person lets go of a payment that waited behind a missing transaction: the address is let go, never the payment. Its transaction may still be
// mined, so the leg is followed to a block or a drop, the site hears what became of it then, and the words say that paying again may pay twice.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NO_RULES } from '../../../payments/rules.js'
import { DISMISS_GAP_MS } from '../../wallet/dismiss-arm.js'
import type { LegState, PendingStep } from '../executors/executor.js'
import type { HoldNote, NonceLedger } from '../executors/nonce-ledger.js'
import { MAX_PAYMENTS } from '../in-progress-model.js'
import { IN_PROGRESS_FILE } from '../in-progress-store.js'
import { createPaymentRunner } from '../runner.js'
import { fakeExecutor, fakeFacilitator, heldOf, legOf, NOW, OWN, planOf } from './payments-fixture.js'
import type { Fake } from './payments-fixture.js'
import { popoverOver } from './popover-presses.js'

const HELD = heldOf().txid
const PENDING: PendingStep = { chainId: 1, from: OWN, nonce: 2, txid: `0x${'cd'.repeat(32)}`, sentAt: NOW }

/** The ledger as the runner reads it: what is known of each transaction, and the ones the person let go, which are told as let go from then on. */
function fakeHolds (live: Map<string, HoldNote>) {
  const letGone: string[] = []
  const behinds = new Map<string, number | undefined>()
  const alsos = new Map<string, readonly number[] | undefined>()
  const holds: Pick<NonceLedger, 'holdOn' | 'letGo'> = {
    holdOn: (txid) => live.get(txid),
    letGo: (txid, behind, also) => { letGone.push(txid); behinds.set(txid, behind); alsos.set(txid, also); live.set(txid, { letGo: behind ?? live.get(txid)?.missing ?? 0 }) }
  }
  return { holds, letGone, behinds, alsos }
}

function runnerOf (executors: Fake[], holds: Pick<NonceLedger, 'holdOn' | 'letGo'>, logs: string[] = []) {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-give-up-'))
  const facilitator = fakeFacilitator()
  const runner = createPaymentRunner({
    dir,
    privateSession: false,
    executorFor: (id) => executors.find((executor) => executor.id === id),
    knownExecutors: new Set(executors.map((executor) => executor.id)),
    facilitatorFor: (id) => id === facilitator.id ? facilitator : undefined,
    rules: () => NO_RULES,
    ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount }),
    tabIsLive: () => true,
    now: () => NOW,
    delay: async () => { await new Promise((resolve) => setTimeout(resolve, 1)) },
    holds,
    log: (message) => { logs.push(message) }
  })
  return { runner, file: () => JSON.parse(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8')) as { payments: Array<{ legs: Array<Record<string, any>> }> } }
}

async function until (check: () => boolean): Promise<void> {
  for (let at = 0; at < 1000 && !check(); at++) await new Promise((resolve) => setTimeout(resolve, 2))
  expect(check()).toBe(true)
}

const later = async (ms: number): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, ms)) }

/** What a promise is after `ms` of waiting: its value, or `pending`. */
const settledIn = async <T>(promise: Promise<T>, ms = 40): Promise<T | 'pending'> => await Promise.race([promise, later(ms).then((): 'pending' => 'pending')])

/** An executor whose payment reaches the network and then waits for a block, as `script` lets it go on. */
const waiting = (script: Partial<Pick<Fake['script'], 'advance' | 'start'>> = {}): Fake => fakeExecutor('fake', { advance: (state) => ({ ...state, phase: 'broadcast' }), ...script })

async function stuckPayment (live: Map<string, HoldNote>, executor = waiting(), logs: string[] = []) {
  const { holds, letGone, behinds, alsos } = fakeHolds(live)
  const made = runnerOf([executor], holds, logs)
  const begun = made.runner.begin(planOf([legOf(true)]))
  if (!begun.ok) throw new Error('the payment was refused')
  await until(() => made.file().payments[0]?.legs[0]?.['state'] === 'broadcast')
  return { ...made, begun, letGone, behinds, alsos, id: begun.id, live }
}

describe('a payment the person lets go of while it waits behind a missing transaction', () => {
  it('lets the address go after the leg\'s next step and goes on following the payment, which is not ended', async () => {
    const { runner, file, letGone, id } = await stuckPayment(new Map([[HELD, { missing: 4 }]]))
    expect(runner.dismiss(id)).toBe(true)
    await until(() => letGone.length > 0)
    expect(letGone).toEqual([HELD])
    await later(20)
    expect(file().payments[0]?.legs[0]).toMatchObject({ state: 'broadcast' })
    expect(file().payments[0]?.legs[0]).not.toHaveProperty('stop')
    runner.stop()
  })

  it('says plainly that a later payment from the address will most likely let it through, so paying the site again may pay twice', async () => {
    const { runner, letGone, id } = await stuckPayment(new Map([[HELD, { missing: 4 }]]))
    runner.dismiss(id)
    await until(() => letGone.length > 0)
    const item = runner.view().items[0]
    expect(item).toMatchObject({ status: 'active', actions: [] })
    expect(item?.now).toMatch(/let it go/)
    expect(`${item?.now} ${item?.ifItStops}`).toMatch(/takes number 4.*most likely be paid too.*pay twice/)
    expect(item?.ifItStops).toMatch(/send a transaction numbered 4 from this address in another wallet/)
    runner.stop()
  })

  it('names the number the chain\'s count stands at as long as it is untracked, and sends nobody for one that is taken or that the transaction is first in line at', async () => {
    const { runner, letGone, id, live } = await stuckPayment(new Map([[HELD, { missing: 4 }]]))
    runner.dismiss(id)
    await until(() => letGone.length > 0)
    live.set(HELD, { letGo: 6 })
    expect(runner.view().items[0]?.ifItStops).toMatch(/takes number 6.*send a transaction numbered 6 from this address/)
    expect(runner.view().items[0]?.ifItStops).not.toMatch(/number 4|numbered 4/)
    live.set(HELD, { letGo: 6, taken: true })
    const taken = runner.view().items[0]?.ifItStops
    expect(taken).not.toMatch(/send a transaction|numbered|number \d/)
    expect(taken).toMatch(/transactions before it from this address are mined.*most likely be paid too.*pay twice.*drops it instead, it ends as not paid/)
    runner.stop()
  })

  it('says that nothing is ahead of it once it is first in line, and not that transactions before it must be mined first', async () => {
    const { runner, letGone, id, live } = await stuckPayment(new Map([[HELD, { missing: 4 }]]))
    runner.dismiss(id)
    await until(() => letGone.length > 0)
    live.set(HELD, { letGo: 6, taken: true, first: true })
    const first = runner.view().items[0]?.ifItStops
    expect(first).toMatch(/first in line.*nothing from this address is ahead of it.*most likely be paid too.*pay twice.*drops it instead, it ends as not paid/)
    expect(first).not.toMatch(/transactions before it|send a transaction|numbered|number \d/)
    runner.stop()
  })

  it('hears nothing of it while the transaction may still be mined: the site is not told it failed', async () => {
    const { runner, begun, letGone, id } = await stuckPayment(new Map([[HELD, { missing: 4 }]]))
    runner.dismiss(id)
    await until(() => letGone.length > 0)
    await later(30)
    expect(await settledIn(begun.outcome)).toBe('pending')
    expect(await settledIn(begun.txid)).toBe('pending')
    runner.stop()
  })

  it('is paid when its transaction is mined later, and the site hears it', async () => {
    let mined = false
    const executor = waiting({ advance: (state) => mined ? { ...state, phase: 'done', delivered: state.expected.amount } : { ...state, phase: 'broadcast' } })
    const { runner, begun, letGone, id, file } = await stuckPayment(new Map([[HELD, { missing: 4 }]]), executor)
    runner.dismiss(id)
    await until(() => letGone.length > 0)
    mined = true
    expect(await begun.outcome).toBe('paid')
    expect(await begun.txid).toBe(HELD)
    await runner.settled()
    expect(file().payments).toEqual([])
  })

  it('ends as failed, saying it was let go, only when the network drops it, and then it is listed for a report', async () => {
    let dropped = false
    const executor = waiting({ advance: (state) => dropped ? { ...state, phase: 'failed', failure: 'the network dropped the payment' } : { ...state, phase: 'broadcast' } })
    const { runner, begun, letGone, id, file } = await stuckPayment(new Map([[HELD, { missing: 4 }]]), executor)
    runner.dismiss(id)
    await until(() => letGone.length > 0)
    expect(await settledIn(begun.outcome)).toBe('pending')
    dropped = true
    expect(await begun.outcome).toBe('failed')
    expect(file().payments[0]?.legs[0]).toMatchObject({ state: 'failed', stop: 'given-up' })
    expect(runner.view().items[0]).toMatchObject({ status: 'stopped', now: expect.stringMatching(/you let it go.*the network did not carry it/) })
    expect(runner.problems()).toMatchObject([{ facilitator: 'fake', reason: 'given-up' }])
  })

  it('logs the nonce and the missing number in constant words, with no address and no amount, once the address is let go and not before', async () => {
    const logs: string[] = []
    const { runner, letGone, id } = await stuckPayment(new Map([[HELD, { missing: 4 }]]), waiting(), logs)
    expect(logs).toEqual([])
    runner.dismiss(id)
    await until(() => letGone.length > 0)
    expect(logs).toEqual(['[payments] a payment that waited behind a missing transaction was let go and is still followed: nonce 3, missing number 4'])
    expect(logs.join()).not.toMatch(/0x|25/)
    runner.stop()
  })

  it('lets go of the earlier transaction the leg sent ahead of its own as well, first, so the address is free for the next payment', async () => {
    const executor = waiting({ start: (input) => { input.sent?.('allowance', PENDING) } })
    const { runner, letGone, behinds, id } = await stuckPayment(new Map<string, HoldNote>([[HELD, { missing: 1 }], [PENDING.txid, {}]]), executor)
    runner.dismiss(id)
    await until(() => letGone.length === 2)
    expect(letGone).toEqual([PENDING.txid, HELD])
    // The earlier transaction goes on with the payment, behind the same missing number: no later payment is signed at its nonce either.
    expect(behinds.get(PENDING.txid)).toBe(1)
    runner.stop()
  })
})

describe('the two presses of Dismiss on a payment stuck behind a missing transaction, kept apart in time by main', () => {
  it('offers the words of what it does as the risk to be read between the presses, and shows its own words whatever the panel did', async () => {
    const { runner } = await stuckPayment(new Map([[HELD, { missing: 4 }]]))
    const item = runner.view().items[0]
    expect(item).toMatchObject({ status: 'active', actions: ['dismiss'], now: expect.stringMatching(/^Now: stuck.*numbered 4/) })
    expect(item?.dismissRisk).toMatch(/lets go of this address.*goes on following this payment.*number 4.*most likely be paid too.*pay twice/)
    expect(item?.now).not.toMatch(/Press Dismiss again/)
    runner.stop()
  })

  it('lets the address go at the press main honours, and never at the first press', async () => {
    const { runner, letGone, id } = await stuckPayment(new Map([[HELD, { missing: 4 }]]))
    const popover = popoverOver(runner)
    await popover.arm(id)
    await later(30)
    expect(letGone).toEqual([])
    popover.advance(DISMISS_GAP_MS)
    await popover.dismiss(id)
    await until(() => letGone.length > 0)
    expect(letGone).toEqual([HELD])
    popover.stop()
    runner.stop()
  })

  it('does not let go on a double press: two presses inside the gap do nothing, however many follow, and the one after the gap does', async () => {
    const { runner, letGone, id } = await stuckPayment(new Map([[HELD, { missing: 4 }]]))
    const popover = popoverOver(runner)
    await popover.arm(id)
    for (let click = 0; click < 3; click++) {
      popover.advance(DISMISS_GAP_MS / 4)
      await popover.dismiss(id)
    }
    await later(40)
    expect(letGone).toEqual([])
    expect(runner.view().items[0]).toMatchObject({ status: 'active', actions: ['dismiss'] })
    popover.advance(DISMISS_GAP_MS)
    await popover.dismiss(id)
    await until(() => letGone.length > 0)
    expect(letGone).toEqual([HELD])
    popover.stop()
    runner.stop()
  })

  it('does not let go on a press that no first press came before', async () => {
    const { runner, letGone, id } = await stuckPayment(new Map([[HELD, { missing: 4 }]]))
    const popover = popoverOver(runner)
    await popover.dismiss(id)
    popover.advance(DISMISS_GAP_MS)
    await popover.dismiss(id)
    await later(40)
    expect(letGone).toEqual([])
    popover.stop()
    runner.stop()
  })
})

describe('a THORChain deposit the person lets go of', () => {
  const APPROVAL = { signedHex: '02', txid: `0x${'ee'.repeat(32)}`, nonce: 2 }
  const deposit = (state: LegState): LegState => ({
    ...state, executor: 'thorchain', phase: 'broadcast',
    swap: { stage: 'deposit', source: 'ETH', payout: { chain: 'BTC', kind: 'bitcoin', destination: 'bc1q', notation: 'BTC.BTC', minimum: '1' }, refundTo: [OWN], approval: APPROVAL }
  } as LegState)

  it('is let go together with the nonce of the allowance it was signed with, so no later payment is signed at it', async () => {
    const { runner, letGone, alsos, id } = await stuckPayment(new Map([[HELD, { missing: 1 }]]), waiting({ advance: deposit }))
    runner.dismiss(id)
    await until(() => letGone.length > 0)
    expect(letGone).toEqual([HELD])
    expect(alsos.get(HELD)).toEqual([APPROVAL.nonce])
    runner.stop()
  })

  it('lets go of a payment that signed no allowance with no other nonce', async () => {
    const { runner, letGone, alsos, id } = await stuckPayment(new Map([[HELD, { missing: 1 }]]))
    runner.dismiss(id)
    await until(() => letGone.length > 0)
    expect(alsos.get(HELD) ?? []).toEqual([])
    runner.stop()
  })
})

describe('payments the person let go of, which only the chain can end', () => {
  const letGoLive = () => new Map<string, HoldNote>([[HELD, { letGo: 4 }]])
  /** `count` payments begun on one runner, all waiting for a block. */
  async function many (live: Map<string, HoldNote>, count: number) {
    const { holds } = fakeHolds(live)
    const made = runnerOf([waiting()], holds)
    for (let at = 0; at < count; at++) {
      if (!made.runner.begin(planOf([legOf(true)])).ok) throw new Error('a payment was refused')
      await until(() => made.file().payments[at]?.legs[0]?.['state'] === 'broadcast')
    }
    return made
  }

  it('do not refuse a fifth payment as busy', async () => {
    const { runner } = await many(letGoLive(), 4)
    expect(runner.begin(planOf([legOf(true)]))).toMatchObject({ ok: true })
    runner.stop()
  })

  it('are not a way round the limit of four for payments that are not let go', async () => {
    const { runner } = await many(new Map(), 4)
    expect(runner.begin(planOf([legOf(true)]))).toEqual({ ok: false, reason: 'busy' })
    runner.stop()
  })

  it('still count toward the payments the file keeps, which are full at sixteen', async () => {
    const { runner } = await many(letGoLive(), MAX_PAYMENTS)
    expect(runner.begin(planOf([legOf(true)]))).toEqual({ ok: false, reason: 'full' })
    runner.stop()
  })
})

describe('the press of Dismiss on a stuck payment, which is acted on after the step in flight', () => {
  it('does not give up a payment that a block showed while the press waited for the step: it goes on to be paid', async () => {
    const live = new Map<string, HoldNote>([[HELD, { missing: 4 }]])
    let release: (() => void) | undefined
    let mined = false
    const executor = fakeExecutor('fake')
    executor.advance = async (state) => {
      if (state.phase === 'confirming') return { ...state, phase: 'done', delivered: state.expected.amount }
      if (!mined) return { ...state, phase: 'broadcast' }
      await new Promise<void>((resolve) => { release = resolve })
      live.delete(HELD)
      return { ...state, phase: 'confirming', confirmations: { have: 1, need: 3 } }
    }
    const { runner, begun, letGone, id } = await stuckPayment(live, executor)
    mined = true
    await until(() => release !== undefined)
    expect(runner.dismiss(id)).toBe(true)
    release?.()
    expect(await begun.outcome).toBe('paid')
    expect(letGone).toEqual([])
  })

  it('drops the word of the person when the payment is no longer stuck at the end of the step: it is not applied when the payment is stuck again, and a later press is a new word', async () => {
    const live = new Map<string, HoldNote>([[HELD, { missing: 4 }]])
    const { runner, letGone, id } = await stuckPayment(live)
    runner.dismiss(id)
    live.set(HELD, {})
    await later(30)
    expect(letGone).toEqual([])
    live.set(HELD, { missing: 4 })
    await later(30)
    expect(letGone).toEqual([])
    expect(runner.dismiss(id)).toBe(true)
    await until(() => letGone.length > 0)
    expect(letGone).toEqual([HELD])
    runner.stop()
  })
})
