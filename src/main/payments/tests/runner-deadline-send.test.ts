// A payment whose site gave a deadline: past it, signed bytes no node has shown are never sent nor sent again, and a send a node shows is followed to its end. Over the
// runner and the executor of an installed facilitator, with the leg quoted and prepared through the reader of quotes.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { TRANSFER_ID } from '../../../packages/wallet/transfer/tests/transfer-facilitator.js'
import { BITCOIN_ASSET, ethereumAsset } from '../../../payments/assets.js'
import { NO_RULES } from '../../../payments/rules.js'
import { readSignedTransaction } from '../../../../test/support/signed-transactions.js'
import type { AssetRef } from '../../../payments/types.js'
import { PortError } from '../executors/ports.js'
import { ask, BTC_PAYEE, NOW, PAYEE, PAYER, receiptOf, rig } from '../executors/tests/rig.js'
import type { Rig } from '../executors/tests/rig.js'
import { transferExecutor } from '../executors/tests/transfer-rig.js'
import { channelRig } from '../executors/tests/channel-rig.js'
import { confirmedPayment, createPaymentRunner } from '../runner.js'

const MINUTE = 60_000
const DEADLINE = NOW + MINUTE

/** Runs one transfer through the runner; `turn` is called before each wait between steps, and the run is stopped after `turns` of them. */
async function run (r: Rig, asset: AssetRef, amount: bigint, to: string, options: { readonly deadlineAt?: number, readonly turn: (at: number) => void, readonly turns?: number }) {
  const confirmed = await r.confirm(ask(asset, amount), to)
  const executor = transferExecutor(r, TRANSFER_ID)
  let waits = 0
  const runner = createPaymentRunner({
    dir: mkdtempSync(join(tmpdir(), 'orivon-deadline-send-')),
    privateSession: false,
    executorFor: () => executor,
    knownExecutors: new Set([executor.id]),
    facilitatorFor: () => undefined,
    rules: () => NO_RULES,
    ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount }),
    tabIsLive: () => true,
    now: () => r.clock.now,
    delay: async () => {
      waits += 1
      if (waits > (options.turns ?? 12)) await new Promise<never>(() => {})
      options.turn(waits)
    },
    log: () => {}
  })
  const begun = runner.begin(confirmedPayment({
    payer: PAYER, legs: [confirmed.leg], details: [{ destination: to }], first: confirmed.prepared, unit: { symbol: 'X', decimals: 6 }, amount: '1', waived: [],
    ...options.deadlineAt === undefined ? {} : { deadlineAt: options.deadlineAt }
  }))
  if (!begun.ok) throw new Error(begun.reason)
  let ended: string | undefined
  void begun.outcome.then((outcome) => { ended = outcome })
  for (let at = 0; at < 2_000 && ended === undefined && waits <= (options.turns ?? 12); at += 1) await new Promise((resolve) => setTimeout(resolve, 1))
  runner.stop()
  return { ended, runner }
}

describe('a payment past its site\'s deadline', () => {
  it('does not send again a Bitcoin transaction whose first send timed out', async () => {
    const r = rig()
    r.btc.world.sendError = new PortError('unknown')
    await run(r, BITCOIN_ASSET, 100_000n, BTC_PAYEE, { deadlineAt: DEADLINE, turn: (at) => { r.clock.now = DEADLINE + at * 10 * MINUTE; r.btc.world.sendError = null } })
    expect(r.btc.world.attempts).toHaveLength(1)
  })

  it('does not send again an Ethereum transaction a node took and none shows, and ends the payment', async () => {
    const r = rig()
    let first: number | undefined
    const { ended } = await run(r, ethereumAsset('mainnet', 'ETH'), 25_000_000n, PAYEE, {
      deadlineAt: DEADLINE,
      turn: (at) => { first ??= r.eth.world.attempts.length; r.clock.now = DEADLINE + at * 10 * MINUTE }
    })
    expect(first).toBe(1)
    expect(r.eth.world.attempts).toHaveLength(1)
    expect(ended).toBe('failed')
  })

  it('does not send again the transaction of a facilitator\'s swap that no node shows', async () => {
    const r = channelRig()
    r.world.mine = false
    const executor = r.executor()
    const confirmed = await r.confirm()
    let waits = 0
    const runner = createPaymentRunner({
      dir: mkdtempSync(join(tmpdir(), 'orivon-deadline-swap-')),
      privateSession: false,
      executorFor: () => executor,
      knownExecutors: new Set([executor.id]),
      facilitatorFor: () => r.facilitator,
      rules: () => NO_RULES,
      ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount }),
      tabIsLive: () => true,
      now: () => r.world.now,
      delay: async () => {
        waits += 1
        if (waits > 12) await new Promise<never>(() => {})
        r.world.now = DEADLINE + waits * 10 * MINUTE
      },
      log: () => {}
    })
    const begun = runner.begin(confirmedPayment({ payer: PAYER, legs: [confirmed.leg], details: [{ destination: PAYEE }], first: confirmed.prepared, unit: { symbol: 'USDC', decimals: 6 }, amount: '1500', waived: [], deadlineAt: DEADLINE }))
    if (!begun.ok) throw new Error(begun.reason)
    expect(await begun.outcome).toBe('failed')
    runner.stop()
    expect(r.eth.world.attempts).toHaveLength(1)
  })

  it('follows a send a node shows to its end', async () => {
    const r = rig()
    const send = r.eth.port.send
    r.eth.port.send = async (raw, signal) => { const answer = await send(raw, signal); r.eth.world.known.add(readSignedTransaction(raw)?.txid ?? ''); return answer }
    const { ended } = await run(r, ethereumAsset('mainnet', 'ETH'), 25_000_000n, PAYEE, {
      deadlineAt: DEADLINE,
      turn: (at) => {
        const txid = [...r.eth.world.known][0]
        r.clock.now = DEADLINE + at * MINUTE
        if (at === 3 && txid !== undefined) r.eth.world.receipts.set(txid, { receipt: receiptOf(txid, 1), verified: true })
      }
    })
    expect(ended).toBe('paid')
  })

  it('sends the same bytes again when the payment has no deadline', async () => {
    const r = rig()
    r.btc.world.sendError = new PortError('unknown')
    await run(r, BITCOIN_ASSET, 100_000n, BTC_PAYEE, { turn: (at) => { r.clock.now = DEADLINE + at * 10 * MINUTE; r.btc.world.sendError = null } })
    expect(r.btc.world.attempts.length).toBeGreaterThan(1)
  })
})
