import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NO_RULES } from '../../../payments/rules.js'
import { CHANNEL_EXECUTOR_ID } from '../executors/facilitator-channel.js'
import { channelRig, CONTRACT, OUTPUT, PAYOUT, paying, ROW, USDC } from '../executors/tests/channel-rig.js'
import type { ChannelRig } from '../executors/tests/channel-rig.js'
import { NOW, PAYEE, PAYER } from '../executors/tests/rig.js'
import { IN_PROGRESS_FILE } from '../in-progress-store.js'
import { confirmedPayment, createPaymentRunner } from '../runner.js'
import type { PaymentRunner } from '../runner.js'

const dirOf = (): string => mkdtempSync(join(tmpdir(), 'orivon-channel-run-'))
const stored = (dir: string): { payments: Array<{ legs: Array<{ state: string }> }> } => JSON.parse(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8'))

/** A runner over the executor of an installed facilitator, the way the payments wire it: the executor by the row's id, the facilitator by the same id. */
function runnerOver (r: ChannelRig, dir: string): PaymentRunner {
  const executor = r.executor()
  return createPaymentRunner({
    dir,
    privateSession: false,
    executorFor: (facilitatorId) => facilitatorId === ROW.id ? executor : undefined,
    knownExecutors: new Set([CHANNEL_EXECUTOR_ID]),
    facilitatorFor: (facilitatorId) => facilitatorId === ROW.id ? r.facilitator : undefined,
    rules: () => NO_RULES,
    ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount }),
    tabIsLive: () => true,
    now: () => NOW,
    delay: async () => { await Promise.resolve() },
    log: () => {}
  })
}

async function planOf (r: ChannelRig) {
  const confirmed = await r.confirm()
  return confirmedPayment({ payer: PAYER, legs: [confirmed.leg], details: [{ destination: PAYEE }], first: confirmed.prepared, unit: { symbol: 'USDC', decimals: 6 }, amount: '1500', waived: [] })
}

describe('a leg of an installed facilitator carried by the runner', () => {
  it('signs and sends the one transaction the quote allowed, asks where the payout is, and ends paid on the receipt that shows it reach the destination', async () => {
    const r = channelRig()
    const dir = dirOf()
    // The deposit's id is what the facilitator is asked about; the payout it names is the one that carries it.
    r.world.status = (deposit) => {
      r.eth.world.receipts.set(PAYOUT, paying(PAYOUT, OUTPUT, 101, PAYEE, USDC, CONTRACT, deposit))
      return { state: 'sent', transaction: PAYOUT }
    }
    const runner = runnerOver(r, dir)
    const begun = runner.begin(await planOf(r))
    expect(begun.ok).toBe(true)
    await runner.settled()
    if (begun.ok) expect(await begun.outcome).toBe('paid')
    // The receipt names what paid the payee, never the person's own deposit.
    if (begun.ok) expect(await begun.txid).toBe(PAYOUT)
    expect(r.eth.world.sent).toHaveLength(1)
    expect(runner.problems()).toEqual([])
    expect(stored(dir).payments).toEqual([])
  })

  it('keeps the leg in the file while the facilitator has not paid, and holds it as confirming', async () => {
    const r = channelRig()
    const dir = dirOf()
    const runner = runnerOver(r, dir)
    runner.begin(await planOf(r))
    for (let turn = 0; turn < 5; turn += 1) await Promise.resolve()
    runner.stop()
    await runner.settled()
    expect(stored(dir).payments[0]?.legs[0]?.state).toMatch(/^(awaiting-signature|broadcast|confirming)$/)
    expect(r.eth.world.sent.length).toBeLessThanOrEqual(1)
  })
})
