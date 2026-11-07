// What the tests of the runner's kept legs share: held states for a watched lockup and an unresolved send, a payment around one, and a runner started over a file that holds them.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NO_RULES } from '../../../payments/rules.js'
import { MAY_ARRIVE_FAILURE, WATCHED_LOCKUP_FAILURE } from '../executors/executor.js'
import type { LegState } from '../executors/executor.js'
import type { HoldNote, NonceLedger } from '../executors/nonce-ledger.js'
import { fileText } from '../in-progress-model.js'
import { IN_PROGRESS_FILE } from '../in-progress-store.js'
import { createPaymentRunner } from '../runner.js'
import { fakeExecutor, fakeFacilitator, heldOf, legOf, NOW, PAYEE, paymentOf, storedLeg } from './payments-fixture.js'
import type { Script } from './payments-fixture.js'

export const SWAP_ADDRESS = 'bc1pswapaddress0000000000000000000000000000000000000000000'
export const TXID = 'cd'.repeat(32)
export const ID = 'a1b2c3d4e5f60718'

export const bitcoinHeld = (over: Partial<LegState>): LegState => heldOf({ network: 'bitcoin', phase: 'failed', expected: { kind: 'bitcoin', to: SWAP_ADDRESS, amount: '101000' }, txid: TXID, ...over })
export const watchedHeld = (): LegState => bitcoinHeld({ failure: WATCHED_LOCKUP_FAILURE, ending: 'watched-lockup', refundAfterBlock: 900_144 })
export const unresolvedHeld = (): LegState => bitcoinHeld({ failure: MAY_ARRIVE_FAILURE, ending: 'may-arrive' })
export const paymentWith = (held: LegState) => paymentOf({ id: ID, legs: [storedLeg({ leg: legOf(true), destination: PAYEE, state: 'failed', stop: 'network-failed', held })] })

export interface Timer { readonly ms: number, readonly fire: () => void, done: boolean }

/** A runner started over a file that holds `payments`, with the hour's timer in the test's hands. */
export function launch (payments: ReturnType<typeof paymentOf>[], script: Script = {}, options: { readonly delay?: (ms: number, signal: AbortSignal) => Promise<void>, readonly holds?: Pick<NonceLedger, 'holdOn' | 'letGo'> } = {}) {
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
    delay: options.delay ?? (async () => { await Promise.resolve() }),
    ...options.holds === undefined ? {} : { holds: options.holds },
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
  return { runner, executor, pending, hour, logs, file, dir }
}

