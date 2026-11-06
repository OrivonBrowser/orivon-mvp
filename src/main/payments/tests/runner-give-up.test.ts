// What the runner does when the person lets go of a payment that waited behind a missing transaction: the address is let go, never the payment. Its transaction may still be
// mined, so the leg is followed to a block or a drop, the site hears what became of it then, and the words say that paying again may pay twice.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NO_RULES } from '../../../payments/rules.js'
import type { PendingStep } from '../executors/executor.js'
import type { HoldNote, NonceLedger } from '../executors/nonce-ledger.js'
import { IN_PROGRESS_FILE } from '../in-progress-store.js'
import { createPaymentRunner } from '../runner.js'
import { fakeExecutor, fakeFacilitator, heldOf, legOf, NOW, OWN, planOf } from './payments-fixture.js'
import type { Fake } from './payments-fixture.js'

const HELD = heldOf().txid
const PENDING: PendingStep = { chainId: 1, from: OWN, nonce: 2, txid: `0x${'cd'.repeat(32)}`, sentAt: NOW }

/** The ledger as the runner reads it: what is known of each transaction, and the ones the person let go, which are told as let go from then on. */
function fakeHolds (live: Map<string, HoldNote>) {
  const letGone: string[] = []
  const behinds = new Map<string, number | undefined>()
  const holds: Pick<NonceLedger, 'holdOn' | 'letGo'> = {
    holdOn: (txid) => live.get(txid),
    letGo: (txid, behind) => { letGone.push(txid); behinds.set(txid, behind); live.set(txid, { letGo: behind ?? live.get(txid)?.missing ?? 0 }) }
  }
  return { holds, letGone, behinds }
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
  const { holds, letGone, behinds } = fakeHolds(live)
  const made = runnerOf([executor], holds, logs)
  const begun = made.runner.begin(planOf([legOf(true)]))
  if (!begun.ok) throw new Error('the payment was refused')
  await until(() => made.file().payments[0]?.legs[0]?.['state'] === 'broadcast')
  return { ...made, begun, letGone, behinds, id: begun.id, live }
}

describe('a payment the person lets go of while it waits behind a missing transaction', () => {
  it('lets the address go on the second press and goes on following the payment, which is not ended', async () => {
    const { runner, file, letGone, id } = await stuckPayment(new Map([[HELD, { missing: 4 }]]))
    expect(runner.dismiss(id)).toBe(true)
    expect(letGone).toEqual([])
    expect(runner.view().items[0]?.now).toContain('Press Dismiss again')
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
    expect(runner.view().items[0]?.now).toMatch(/Press Dismiss again.*number 4.*most likely be paid too.*pay twice/)
    runner.dismiss(id)
    await until(() => letGone.length > 0)
    const item = runner.view().items[0]
    expect(item).toMatchObject({ status: 'active', actions: [] })
    expect(item?.now).toMatch(/let it go/)
    expect(`${item?.now} ${item?.ifItStops}`).toMatch(/takes number 4.*most likely be paid too.*pay twice/)
    runner.stop()
  })

  it('hears nothing of it while the transaction may still be mined: the site is not told it failed', async () => {
    const { runner, begun, letGone, id } = await stuckPayment(new Map([[HELD, { missing: 4 }]]))
    runner.dismiss(id)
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
    runner.dismiss(id)
    await until(() => letGone.length > 0)
    expect(await settledIn(begun.outcome)).toBe('pending')
    dropped = true
    expect(await begun.outcome).toBe('failed')
    expect(file().payments[0]?.legs[0]).toMatchObject({ state: 'failed', stop: 'given-up' })
    expect(runner.view().items[0]).toMatchObject({ status: 'stopped', now: expect.stringMatching(/you let it go.*the network did not carry it/) })
    expect(runner.problems()).toMatchObject([{ facilitator: 'fake', reason: 'given-up' }])
  })

  it('logs the nonce and the missing number in constant words, with no address and no amount, and nothing is logged by the first press', async () => {
    const logs: string[] = []
    const { runner, letGone, id } = await stuckPayment(new Map([[HELD, { missing: 4 }]]), waiting(), logs)
    runner.dismiss(id)
    await later(20)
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
    runner.dismiss(id)
    await until(() => letGone.length === 2)
    expect(letGone).toEqual([PENDING.txid, HELD])
    // The earlier transaction goes on with the payment, behind the same missing number: no later payment is signed at its nonce either.
    expect(behinds.get(PENDING.txid)).toBe(1)
    runner.stop()
  })
})

describe('the second press of Dismiss, which is acted on after the step in flight', () => {
  it('does not give up a payment that a block showed during the second press: it goes on to be paid', async () => {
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
    expect(runner.dismiss(id)).toBe(true)
    release?.()
    expect(await begun.outcome).toBe('paid')
    expect(letGone).toEqual([])
  })

  it('drops the word of the person when the payment is no longer stuck at the end of the step, so a later press asks again', async () => {
    const live = new Map<string, HoldNote>([[HELD, { missing: 4 }]])
    const { runner, letGone, id } = await stuckPayment(live)
    runner.dismiss(id)
    runner.dismiss(id)
    live.set(HELD, {})
    await later(30)
    expect(letGone).toEqual([])
    live.set(HELD, { missing: 4 })
    await later(10)
    expect(runner.view().items[0]?.now).not.toContain('Press Dismiss again')
    expect(runner.dismiss(id)).toBe(true)
    await later(30)
    expect(letGone).toEqual([])
    expect(runner.view().items[0]?.now).toContain('Press Dismiss again')
    runner.stop()
  })

  it('clears the first press when the payment goes on, so one press later asks again and gives nothing up', async () => {
    const live = new Map<string, HoldNote>([[HELD, { missing: 4 }]])
    const { runner, letGone, id } = await stuckPayment(live)
    runner.dismiss(id)
    live.set(HELD, {})
    await later(30)
    live.set(HELD, { missing: 4 })
    expect(runner.dismiss(id)).toBe(true)
    await later(30)
    expect(letGone).toEqual([])
    expect(runner.view().items[0]?.now).toContain('Press Dismiss again')
    runner.stop()
  })
})
