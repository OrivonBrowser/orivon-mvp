import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ethereumAsset } from '../../../payments/assets.js'
import { TRANSFER_ID } from '../../../packages/wallet/transfer/tests/transfer-facilitator.js'
import { NO_RULES } from '../../../payments/rules.js'
import { REFUSAL_GRACE_MS } from '../executors/executor.js'
import type { LegExecutor } from '../executors/executor.js'
import { PortError } from '../executors/ports.js'
import { ask, NOW, PAYEE, PAYER, rig } from '../executors/tests/rig.js'
import { IN_PROGRESS_FILE } from '../in-progress-store.js'
import { confirmedPayment, createPaymentRunner } from '../runner.js'
import type { PaymentRunner } from '../runner.js'

const MINUTE = 60_000
const ETH = ethereumAsset('mainnet', 'ETH')
const stored = (dir: string): { payments: { legs: { state: string, held?: { phase: string, broadcastAt?: number } }[] }[] } => JSON.parse(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8'))

/** A runner that is still polling after this many waits is stopped, so a payment that never ends fails its test instead of spinning. */
const RUNAWAY_TICKS = 200

function runnerOver (executor: LegExecutor, dir: string, now: () => number, tick: (n: number) => void): PaymentRunner {
  let ticks = 0
  const runner: PaymentRunner = createPaymentRunner({
    dir,
    privateSession: false,
    executorFor: (facilitatorId) => facilitatorId === TRANSFER_ID ? executor : undefined,
    knownExecutors: new Set([executor.id]),
    facilitatorFor: () => undefined,
    rules: () => NO_RULES,
    ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount }),
    tabIsLive: () => true,
    now,
    delay: async () => { ticks += 1; tick(ticks); if (ticks > RUNAWAY_TICKS) runner.stop(); await Promise.resolve() },
    log: () => {}
  })
  return runner
}

describe('a direct transfer whose send timed out, carried by the runner past the request\'s deadline', () => {
  it('keeps the time of the send in the file, sends no more, and ends the leg unsent only a grace after that send', async () => {
    const r = rig()
    const dir = mkdtempSync(join(tmpdir(), 'orivon-direct-run-'))
    const confirmed = await r.confirm(ask(ETH, 10n ** 17n), PAYEE)
    const real = r.executor()
    const sends: number[] = []
    const send = r.eth.port.send
    r.eth.port.send = async (raw, signal) => { sends.push(r.clock.now); return await send(raw, signal) }
    // The send is tried near the end of the first grace, just before the deadline the site set; the node takes it and the answer is lost.
    const executor: LegExecutor = {
      ...real,
      advance: async (state, signal) => {
        r.clock.now = NOW + 9 * MINUTE + 50_000
        r.eth.world.sendError = new PortError('unknown')
        return await real.advance(state, signal)
      }
    }
    const seen: string[] = []
    const runner = runnerOver(executor, dir, () => r.clock.now, (n) => {
      seen.push(`${stored(dir).payments[0]?.legs[0]?.held?.phase ?? 'none'}@${String(r.clock.now - NOW)}`)
      r.eth.world.sendError = new PortError('rejected')
      r.clock.now = n === 1 ? NOW + 10 * MINUTE + 5_000 : NOW + 9 * MINUTE + 50_000 + REFUSAL_GRACE_MS + 1
    })
    runner.begin(confirmedPayment({ payer: PAYER, legs: [confirmed.leg], details: [{ destination: PAYEE }], first: confirmed.prepared, unit: { symbol: 'ETH', decimals: 18 }, amount: '0.1', waived: [], deadlineAt: NOW + 10 * MINUTE }))
    await runner.settled()
    // The first poll after the send finds the leg signed with the send's time kept; the next, inside the grace of it, still does.
    expect(seen.slice(0, 2)).toEqual([`signed@${String(9 * MINUTE + 50_000)}`, `signed@${String(10 * MINUTE + 5_000)}`])
    expect(sends).toEqual([NOW + 9 * MINUTE + 50_000])
    expect(stored(dir).payments[0]?.legs[0]).toMatchObject({ state: 'failed', held: { phase: 'failed' } })
    expect(runner.problems()).toMatchObject([{ reason: 'deadline-passed' }])
  })
})
