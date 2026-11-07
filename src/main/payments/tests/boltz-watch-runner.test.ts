// A Lightning payment through Boltz whose lockup the network never showed is given up after three days, kept as failed, and watched by the runner: the coins that appear late
// are taken back by a refund the person signs, once, to a fresh address of their own.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bytesToHex } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { BOLTZ_FACILITATOR_ID } from '../../../payments/facilitators/boltz.js'
import { NO_RULES } from '../../../payments/rules.js'
import { readSignedBitcoinTransaction } from '../../../wallet/btc/btc-signed.js'
import { BOLTZ_EXECUTOR_ID } from '../executors/boltz.js'
import { MEMPOOL_GIVE_UP_MS } from '../executors/bitcoin-transfer.js'
import { WATCH_INTERVAL_MS, WATCHED_LOCKUP_FAILURE } from '../executors/executor.js'
import { FRESH_OK, FRESH_PATH, INVOICE, NOW, PAYER, rig, TIMEOUT } from '../executors/tests/boltz-rig.js'
import type { Rig } from '../executors/tests/boltz-rig.js'
import { IN_PROGRESS_FILE } from '../in-progress-store.js'
import { confirmedPayment, createPaymentRunner } from '../runner.js'

interface Timer { readonly ms: number, readonly fire: () => void, done: boolean }

function launch (r: Rig, dir: string, tick: (n: number) => void = () => {}) {
  const timers: Timer[] = []
  let ticks = 0
  const executor = r.executor()
  const runner = createPaymentRunner({
    dir,
    privateSession: false,
    executorFor: (facilitatorId) => facilitatorId === BOLTZ_FACILITATOR_ID ? executor : undefined,
    knownExecutors: new Set([BOLTZ_EXECUTOR_ID]),
    facilitatorFor: () => undefined,
    rules: () => NO_RULES,
    ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount }),
    tabIsLive: () => true,
    now: () => r.w.now,
    delay: async () => { ticks += 1; tick(ticks); await Promise.resolve() },
    after: (ms, fire) => { const timer: Timer = { ms, fire, done: false }; timers.push(timer); return () => { timer.done = true } },
    log: () => {}
  })
  const hour = async (): Promise<void> => {
    const timer = timers.filter((each) => !each.done).at(-1)
    if (timer === undefined) throw new Error('no timer is waiting')
    timer.done = true
    timer.fire()
    await runner.settled()
  }
  return { runner, hour, timers }
}

const stored = (dir: string): { legs: { state: string, stop?: string, held?: { phase: string, failure?: string } }[] } => JSON.parse(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8')).payments[0]

/** The lockup mined and listed, as the node shows it once a block has it. */
function mine (r: Rig): void {
  const [raw] = r.w.sent
  const made = readSignedBitcoinTransaction(raw ?? new Uint8Array())
  if (raw === undefined || made === null) return
  const vout = made.outputs.findIndex((output) => bytesToHex(output.script) === `5120${r.w.record.outputKey}`)
  r.w.confirmations.set(made.txid, 1)
  r.w.history = [made.txid]
  r.w.utxos = [{ txid: made.txid, index: vout, sats: r.w.record.expectedAmount }]
  r.w.raws.set(made.txid, raw)
}

describe('a Boltz lockup the network never showed, given up and watched by the runner', () => {
  it('is kept failed with the watch\'s words, and refunded once, to a fresh address, when the hour after the coins appear reads the chain', async () => {
    const r = rig({ fresh: FRESH_OK })
    const dir = mkdtempSync(join(tmpdir(), 'orivon-boltz-watch-'))
    const { runner, hour, timers } = launch(r, dir, (n) => {
      // At the first wait the node has forgotten the lockup, and the three days have passed at the refund height.
      if (n !== 1) return
      r.w.confirmations.clear()
      r.w.tip = TIMEOUT
      r.w.now = NOW + MEMPOOL_GIVE_UP_MS + 1
    })
    runner.resume()
    expect(timers.map((timer) => timer.ms)).toEqual([WATCH_INTERVAL_MS])
    const leg = await r.confirm()
    const begun = runner.begin(confirmedPayment({
      payer: PAYER, legs: [leg.leg], details: [{ destination: INVOICE }], first: leg.prepared, unit: { symbol: 'BTC', decimals: 8 }, amount: '0.001', waived: []
    }))
    expect(begun.ok).toBe(true)
    await runner.settled()
    expect(stored(dir).legs[0]).toMatchObject({ state: 'failed', stop: 'network-failed', held: { phase: 'failed', failure: WATCHED_LOCKUP_FAILURE } })
    expect(r.w.settled).toEqual([])
    expect(runner.view().items[0]?.now).toMatch(/keeps watching/)
    expect(r.w.refundSigns).toBe(0)

    await hour()
    expect(stored(dir).legs[0]?.state).toBe('failed')
    expect(r.w.refundSigns).toBe(0)

    mine(r)
    await hour()
    expect(stored(dir).legs[0]?.state).toBe('refunded')
    expect(stored(dir).legs[0]?.stop).toBeUndefined()
    expect(r.w.refundSigns).toBe(1)
    expect(r.w.refundPayeePaths).toEqual([FRESH_PATH])
    expect(r.w.taken).toBe(1)
    expect(r.w.settled).toEqual([r.w.record.id])
    await hour()
    expect(r.w.refundSigns).toBe(1)
  })
})
