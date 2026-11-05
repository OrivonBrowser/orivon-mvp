import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NO_RULES } from '../../../payments/rules.js'
import type { LegState } from '../executors/executor.js'
import { fileText } from '../in-progress-model.js'
import { IN_PROGRESS_FILE } from '../in-progress-store.js'
import { createPaymentRunner } from '../runner.js'
import { fakeExecutor, fakeFacilitator, heldOf, legOf, NOW, paymentOf, storedLeg } from './payments-fixture.js'

const PAYOUT = `0x${'cd'.repeat(32)}:1`

/** A runner started over a file that holds `payments`, over one executor that says in what order it was told things. */
function relaunch (payments: ReturnType<typeof paymentOf>[]) {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-resume-claims-'))
  writeFileSync(join(dir, IN_PROGRESS_FILE), fileText(payments, []))
  const events: string[] = []
  const executor = fakeExecutor('fake')
  const adopt = executor.adopt
  const advance = executor.advance
  executor.adopt = (state: LegState) => { events.push(`adopt ${state.payout ?? state.phase}`); adopt(state) }
  executor.advance = async (state, signal) => { events.push('advance'); return await advance(state, signal) }
  const facilitator = fakeFacilitator()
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
    log: () => {}
  })
  return { runner, events }
}

describe('the payments a relaunch takes up again', () => {
  it('tells the executor every payout a leg was ended by, finished legs included, before it advances any leg', async () => {
    const ended = storedLeg({ state: 'done', held: heldOf({ phase: 'done', payout: PAYOUT, delivered: '25000000' }) })
    const waiting = storedLeg({ leg: legOf(true), state: 'confirming', held: heldOf({ phase: 'confirming' }) })
    const other = paymentOf({ id: '0123456789abcdef', legs: [storedLeg({ leg: legOf(true), state: 'confirming', held: heldOf({ phase: 'confirming' }) })] })
    const { runner, events } = relaunch([other, paymentOf({ legs: [ended, waiting] })])
    runner.resume()
    await runner.settled()
    expect(events).toContain(`adopt ${PAYOUT}`)
    expect(events.indexOf(`adopt ${PAYOUT}`)).toBeLessThan(events.indexOf('advance'))
  })

  it('tells the executor nothing of a finished leg that no payout ended', async () => {
    const plain = storedLeg({ state: 'done', held: heldOf({ phase: 'done', delivered: '25000000' }) })
    const waiting = storedLeg({ leg: legOf(true), state: 'confirming', held: heldOf({ phase: 'confirming' }) })
    const { runner, events } = relaunch([paymentOf({ legs: [plain, waiting] })])
    runner.resume()
    await runner.settled()
    expect(events.filter((event) => event.startsWith('adopt'))).toEqual(['adopt confirming'])
  })
})
