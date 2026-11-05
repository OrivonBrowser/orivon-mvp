import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ethereumAsset } from '../../../payments/assets.js'
import { UNISWAP_ID } from '../../../payments/facilitators/uniswap.js'
import { NO_RULES } from '../../../payments/rules.js'
import { REFUSAL_GRACE_MS } from '../executors/executor.js'
import type { LegExecutor } from '../executors/executor.js'
import { NOW, PAYEE, PAYER } from '../executors/tests/rig.js'
import { swapRig } from '../executors/tests/uniswap-rig.js'
import { UNISWAP_EXECUTOR_ID } from '../executors/uniswap.js'
import { IN_PROGRESS_FILE } from '../in-progress-store.js'
import { confirmedPayment, createPaymentRunner } from '../runner.js'
import type { PaymentRunner } from '../runner.js'

const dirOf = (): string => mkdtempSync(join(tmpdir(), 'orivon-uniswap-run-'))
const stored = (dir: string): { payments: { legs: { state: string, held?: { phase: string, txid: string } }[] }[] } => JSON.parse(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8'))

/** A runner that is still polling after this many waits is stopped, so a payment that never ends fails its test instead of spinning. */
const RUNAWAY_TICKS = 200

/** `now` is the runner's clock; `tick` runs at every wait between polls, as the world moves on. */
function runnerOver (executor: LegExecutor, dir: string, options: { readonly now?: () => number, readonly tick?: (n: number) => void } = {}): PaymentRunner {
  let ticks = 0
  const runner: PaymentRunner = createPaymentRunner({
    dir,
    privateSession: false,
    executorFor: (facilitatorId) => facilitatorId === UNISWAP_ID ? executor : undefined,
    knownExecutors: new Set([UNISWAP_EXECUTOR_ID]),
    facilitatorFor: () => undefined,
    rules: () => NO_RULES,
    ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount }),
    tabIsLive: () => true,
    now: options.now ?? (() => NOW),
    delay: async () => { ticks += 1; options.tick?.(ticks); if (ticks > RUNAWAY_TICKS) runner.stop(); await Promise.resolve() },
    log: () => {}
  })
  return runner
}

describe('a Uniswap swap signed and not yet sent when the site stops accepting the payment', () => {
  const DEADLINE = NOW + 180_000

  it('is not sent after the deadline: the leg ends past it with nothing sent, and its nonce is free for the next payment', async () => {
    const r = swapRig()
    const dir = dirOf()
    const request = { from: ethereumAsset('mainnet', 'ETH'), to: ethereumAsset('mainnet', 'USDC'), amount: 1_500_000_000n }
    const confirmed = await r.confirm(request, PAYEE)
    const real = r.executor()
    // The first launch signs the router call and stops before the first send.
    const first: PaymentRunner = runnerOver({ ...real, advance: async (state) => { first.stop(); return state } }, dir)
    first.begin(confirmedPayment({ payer: PAYER, legs: [confirmed.leg], details: [{ destination: PAYEE }], first: confirmed.prepared, unit: { symbol: 'USD', decimals: 2 }, amount: '1500.00', waived: [], deadlineAt: DEADLINE }))
    await first.settled()
    expect(stored(dir).payments[0]?.legs[0]).toMatchObject({ state: 'broadcast', held: { phase: 'signed' } })
    expect(r.eth.world.sent).toHaveLength(0)

    // The next launch is after the deadline, and inside the grace a send that timed out may still show: nothing is sent either way.
    const next = r.executor()
    const seen: number[] = []
    const second = runnerOver(next, dir, { now: () => DEADLINE + 1, tick (n) { seen.push(r.eth.world.sent.length); if (n === 2) r.world.now = NOW + REFUSAL_GRACE_MS + 1 } })
    second.resume()
    await second.settled()
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every((sent) => sent === 0)).toBe(true)
    expect(r.eth.world.sent).toHaveLength(0)
    expect(stored(dir).payments[0]?.legs[0]).toMatchObject({ state: 'failed', held: { phase: 'failed' } })
    expect(second.problems()).toMatchObject([{ reason: 'deadline-passed' }])
    expect(second.view().items[0]).toMatchObject({ status: 'stopped', now: 'It stopped: the deadline the site set for this payment passed.', ifItStops: 'Nothing was sent.' })
    r.world.now = NOW
    expect((await next.start(await r.confirm(request, PAYEE), r.signal)).nonce).toBe(5)
  })
})
