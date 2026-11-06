// A leg that failed because its lockup was not on the chain, and a Bitcoin send the network did not show, are kept: the first is watched at every start and once an hour
// and goes on to its refund when the coins appear, and both are named by the panel and the problem list until the person dismisses them.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NO_RULES } from '../../../payments/rules.js'
import { LegError, LOCKUP_SPENT_ELSEWHERE_FAILURE, MAY_ARRIVE_FAILURE, WATCH_INTERVAL_MS, WATCHED_LOCKUP_FAILURE } from '../executors/executor.js'
import type { LegState } from '../executors/executor.js'
import { fileText } from '../in-progress-model.js'
import { IN_PROGRESS_FILE } from '../in-progress-store.js'
import { createPaymentRunner } from '../runner.js'
import { fakeExecutor, fakeFacilitator, heldOf, legOf, NOW, PAYEE, paymentOf, storedLeg } from './payments-fixture.js'
import type { Script } from './payments-fixture.js'

const SWAP_ADDRESS = 'bc1pswapaddress0000000000000000000000000000000000000000000'
const TXID = 'cd'.repeat(32)
const ID = 'a1b2c3d4e5f60718'

const bitcoinHeld = (over: Partial<LegState>): LegState => heldOf({ network: 'bitcoin', phase: 'failed', expected: { kind: 'bitcoin', to: SWAP_ADDRESS, amount: '101000' }, txid: TXID, ...over })
const watchedHeld = (): LegState => bitcoinHeld({ failure: WATCHED_LOCKUP_FAILURE, refundAfterBlock: 900_144 })
const unresolvedHeld = (): LegState => bitcoinHeld({ failure: MAY_ARRIVE_FAILURE })
const paymentWith = (held: LegState) => paymentOf({ id: ID, legs: [storedLeg({ leg: legOf(true), destination: PAYEE, state: 'failed', stop: 'network-failed', held })] })

interface Timer { readonly ms: number, readonly fire: () => void, done: boolean }

/** A runner started over a file that holds `payments`, with the hour's timer in the test's hands. */
function launch (payments: ReturnType<typeof paymentOf>[], script: Script = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-runner-watch-'))
  writeFileSync(join(dir, IN_PROGRESS_FILE), fileText(payments, []))
  const executor = fakeExecutor('fake', script)
  const facilitator = fakeFacilitator()
  const timers: Timer[] = []
  const logs: string[] = []
  const runner = createPaymentRunner({
    dir,
    privateSession: false,
    executorFor: (id) => id === executor.id ? executor : undefined,
    knownExecutors: new Set([executor.id]),
    facilitatorFor: (id) => id === facilitator.id ? facilitator : undefined,
    rules: () => NO_RULES,
    ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount }),
    tabIsLive: () => true,
    now: () => NOW,
    delay: async () => { await Promise.resolve() },
    after: (ms, fire) => { const timer: Timer = { ms, fire, done: false }; timers.push(timer); return () => { timer.done = true } },
    log: (message) => { logs.push(message) }
  })
  const pending = (): Timer[] => timers.filter((timer) => !timer.done)
  /** The hour passes: the timer that is waiting fires. */
  const hour = async (): Promise<void> => {
    const timer = pending().at(-1)
    if (timer === undefined) throw new Error('no timer is waiting')
    timer.done = true
    timer.fire()
    await runner.settled()
  }
  const file = (): { payments: Array<{ legs: Array<{ state: string, stop?: string, held?: LegState }> }> } => JSON.parse(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8'))
  return { runner, executor, pending, hour, logs, file }
}

const moved = (state: LegState): LegState => { const { failure: _gone, ...rest } = state; return { ...rest, phase: 'refund-pending' } }

describe('the watch of a lockup that was given up, driven by the runner', () => {
  it('watches at the start of the launch and again every WATCH_INTERVAL_MS, however many hours pass', async () => {
    const { runner, executor, pending, hour } = launch([paymentWith(watchedHeld())], { watch: (state) => state })
    runner.resume()
    await runner.settled()
    expect(executor.watched).toHaveLength(1)
    expect(pending().map((timer) => timer.ms)).toEqual([WATCH_INTERVAL_MS])
    for (let at = 2; at <= 5; at++) {
      await hour()
      expect(executor.watched).toHaveLength(at)
    }
    expect(pending().map((timer) => timer.ms)).toEqual([WATCH_INTERVAL_MS])
  })

  it('goes on to the refund when the watch finds the coins, runs it once, and watches that leg no more', async () => {
    const { runner, executor, hour, file } = launch([paymentWith(watchedHeld())], { watch: (state, call) => call === 1 ? moved(state) : state, refund: (state) => ({ ...state, phase: 'refunded' }) })
    runner.resume()
    await runner.settled()
    expect(executor.refunds).toHaveLength(1)
    expect(file().payments[0]?.legs[0]).toMatchObject({ state: 'refunded' })
    expect(file().payments[0]?.legs[0]?.stop).toBeUndefined()
    await hour()
    expect(executor.watched).toHaveLength(1)
    expect(executor.refunds).toHaveLength(1)
  })

  it('asks for the refund signature once per coin: a refund the person declined is not asked again by a later hour', async () => {
    const { runner, executor, hour, file } = launch([paymentWith(watchedHeld())], { watch: (state) => moved(state), refund: () => { throw new LegError('declined', 'no') } })
    runner.resume()
    await runner.settled()
    expect(executor.refunds).toHaveLength(1)
    expect(file().payments[0]?.legs[0]?.state).toBe('refund-pending')
    await hour()
    await hour()
    expect(executor.watched).toHaveLength(1)
    expect(executor.refunds).toHaveLength(1)
  })

  it('ends the payment paid, leaving no record, when the watch finds the service claimed the coins', async () => {
    const { runner, file } = launch([paymentWith(watchedHeld())], { watch: (state) => ({ ...state, phase: 'done', delivered: '100000' }) })
    runner.resume()
    await runner.settled()
    expect(file().payments).toEqual([])
    expect(runner.view().items).toEqual([])
  })

  it('keeps the leg failed, with the words the watch ended with, and no longer watches it, when the coins were taken some other way', async () => {
    const { runner, executor, hour, file } = launch([paymentWith(watchedHeld())], { watch: (state) => ({ ...state, failure: LOCKUP_SPENT_ELSEWHERE_FAILURE }) })
    runner.resume()
    await runner.settled()
    expect(file().payments[0]?.legs[0]).toMatchObject({ state: 'failed', held: { failure: LOCKUP_SPENT_ELSEWHERE_FAILURE } })
    await hour()
    expect(executor.watched).toHaveLength(1)
    expect(runner.problems()).toMatchObject([{ reason: 'network-failed' }])
  })

  it('does not watch a failed leg that was not given up as a watched lockup', async () => {
    const other = bitcoinHeld({ failure: 'the network did not accept the payment' })
    const { runner, executor } = launch([paymentWith(other)], { watch: (state) => state })
    runner.resume()
    await runner.settled()
    expect(executor.watched).toEqual([])
  })

  it('ends the watch when the person dismisses the payment, and the hour that follows reads nothing', async () => {
    const { runner, executor, hour, file } = launch([paymentWith(watchedHeld())], { watch: (state) => state })
    runner.resume()
    await runner.settled()
    expect(runner.dismiss(ID)).toBe(true)
    expect(file().payments).toEqual([])
    await hour()
    expect(executor.watched).toHaveLength(1)
    expect(executor.released).toHaveLength(1)
  })

  it('stops the hour\'s timer with the runner, and watches nothing after it', async () => {
    const { runner, executor, pending } = launch([paymentWith(watchedHeld())], { watch: (state) => state })
    runner.resume()
    await runner.settled()
    runner.stop()
    expect(pending()).toEqual([])
    expect(executor.watched).toHaveLength(1)
  })

  it('names the watched swap in the panel and the problem list, and in the report\'s log', async () => {
    const { runner, logs } = launch([paymentWith(watchedHeld())], { watch: (state) => state })
    runner.resume()
    await runner.settled()
    const item = runner.view().items[0]
    expect(item?.now).toContain('bc1pswapaddr')
    expect(item?.now).toMatch(/keeps watching/)
    expect(item?.ifItStops).toMatch(/Dismissing this ends the watch: coins that appear later are not taken back/)
    expect(runner.problems()).toMatchObject([{ paymentId: ID, reason: 'watched-swap' }])
    expect(logs.join('\n')).toContain(`watching the swap at ${SWAP_ADDRESS}`)
  })
})

describe('a Bitcoin send the network did not show for three days, kept by the runner', () => {
  it('is told to the executor at the start of the launch, named in the panel, the problem list and the log, and let go when dismissed', async () => {
    const { runner, executor, logs } = launch([paymentWith(unresolvedHeld())])
    runner.resume()
    await runner.settled()
    expect(executor.adopted.map((state) => state.failure)).toEqual([MAY_ARRIVE_FAILURE])
    const item = runner.view().items[0]
    expect(item?.now).toContain(TXID.slice(0, 10))
    expect(item?.now).toMatch(/may still arrive, and if it does it is this payment/)
    expect(item?.ifItStops).toMatch(/spends the same coins/)
    expect(runner.problems()).toMatchObject([{ paymentId: ID, reason: 'may-arrive' }])
    expect(logs.join('\n')).toContain(`Bitcoin transaction ${TXID}`)
    expect(runner.dismiss(ID)).toBe(true)
    expect(executor.released.map((state) => state.txid)).toEqual([TXID])
  })

  it('is not watched: the executor has no watch for it, and an executor that has one is not asked', async () => {
    const { runner, executor } = launch([paymentWith(unresolvedHeld())], { watch: (state) => state })
    runner.resume()
    await runner.settled()
    expect(executor.watched).toEqual([])
  })
})
