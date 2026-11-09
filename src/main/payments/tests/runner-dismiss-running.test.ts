// A payment the person dismisses while its driver waits on a node: the bytes of its Bitcoin send are not sent again, its coins are not held again, and the next payment from the
// address is built from other coins. The same holds for the deposit of a THORChain swap and the lockup of a Boltz swap, whose steps share the send.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../../../payments/assets.js'
import { BOLTZ_FACILITATOR_ID } from '../../../payments/facilitators/boltz.js'
import { DIRECT_TRANSFER_ID } from '../../../payments/facilitators/direct-transfer.js'
import { THORCHAIN_ID } from '../../../payments/facilitators/thorchain.js'
import { ETH_DESTINATION } from '../../../payments/facilitators/tests/thorchain-support.js'
import { NO_RULES } from '../../../payments/rules.js'
import { readSpendingTransaction } from '../../../wallet/btc/swap-spend.js'
import { createBoltzExecutor } from '../executors/boltz.js'
import type { LegExecutor } from '../executors/executor.js'
import { PortError } from '../executors/ports.js'
import type { BtcPort } from '../executors/ports.js'
import { createUnresolvedSends } from '../executors/unresolved-sends.js'
import { INVOICE as BOLTZ_INVOICE, PAYER as BOLTZ_PAYER, ports as boltzPorts, rig as boltzRig } from '../executors/tests/boltz-rig.js'
import { ask, BTC_PAYEE, coinOf, fundedCoin, PAYER, rig as directRig } from '../executors/tests/rig.js'
import { COIN_TXID, thorRig } from '../executors/tests/thorchain-rig.js'
import { IN_PROGRESS_FILE } from '../in-progress-store.js'
import { confirmedPayment, createPaymentRunner } from '../runner.js'
import type { ConfirmedPayment, PaymentRunner } from '../runner.js'

const ETH = ethereumAsset('mainnet', 'ETH')
const AMOUNT = 250_000n
const dirOf = (): string => mkdtempSync(join(tmpdir(), 'orivon-dismiss-running-'))
const payments = (dir: string): unknown[] => (JSON.parse(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8')) as { payments: unknown[] }).payments
const spentBy = (signedHex: string): string[] => (readSpendingTransaction(hexToBytes(signedHex))?.inputs ?? []).map((input) => `${input.txid}:${String(input.index)}`)
const keyOf = (coin: { readonly txid: string, readonly index: number }): string => `${coin.txid}:${String(coin.index)}`

/** A moment a test holds a node at: `wait` is called by the node's read, which then waits until `open`. */
function gate (): { readonly reached: Promise<void>, readonly open: () => void, readonly wait: () => Promise<void> } {
  let reach: () => void = () => {}
  let go: () => void = () => {}
  const reached = new Promise<void>((resolve) => { reach = resolve })
  const opened = new Promise<void>((resolve) => { go = resolve })
  return { reached, open: go, wait: async () => { reach(); await opened } }
}

/** The node's read of a transaction, from the call `when` names on, waits at the gate and then answers as it would have. */
function slowConfirmations (port: BtcPort, when: (calls: number) => boolean): ReturnType<typeof gate> {
  const held = gate()
  const original = port.confirmations
  let calls = 0
  port.confirmations = async (txid, signal) => {
    calls += 1
    if (when(calls)) await held.wait()
    return await original(txid, signal)
  }
  return held
}

/** A runner over one executor, whose polls do not wait. */
function runnerOver (executor: LegExecutor, facilitator: string, dir: string): PaymentRunner {
  return createPaymentRunner({
    dir,
    privateSession: false,
    executorFor: (id) => id === facilitator ? executor : undefined,
    knownExecutors: new Set([executor.id]),
    facilitatorFor: () => undefined,
    rules: () => NO_RULES,
    ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount }),
    tabIsLive: () => true,
    now: () => 1_800_000_000_000,
    delay: async () => { await Promise.resolve() },
    log: () => {}
  })
}

function begin (runner: PaymentRunner, plan: ConfirmedPayment): string {
  const begun = runner.begin(plan)
  if (!begun.ok) throw new Error(`the payment was not begun: ${begun.reason}`)
  return begun.id
}

describe('a Bitcoin send dismissed while its driver waits on a node', () => {
  it('is not sent again by a direct transfer, does not hold its coins again, and a new payment is built from other coins', async () => {
    const r = directRig()
    const ledger = createUnresolvedSends()
    const executor = r.executor(ledger)
    const first = fundedCoin(1)
    const other = coinOf(r.btc.world, 2, 1_000_000)
    r.btc.world.coins = [first]
    // The first send is taken and never shown; the second step's read of the node is the one that is slow.
    const node = slowConfirmations(r.btc.port, (calls) => calls === 2)
    const dir = dirOf()
    const runner = runnerOver(executor, DIRECT_TRANSFER_ID, dir)
    const confirmed = await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE)
    const id = begin(runner, confirmedPayment({ payer: PAYER, legs: [confirmed.leg], details: [{ destination: BTC_PAYEE }], first: confirmed.prepared, unit: { symbol: 'BTC', decimals: 8 }, amount: '0.0025', waived: [] }))
    await node.reached
    expect(r.btc.world.attempts).toHaveLength(1)
    expect(ledger.sends().map((send) => send.outpoints)).toEqual([[keyOf(first)]])

    expect(runner.dismiss(id)).toBe(true)
    node.open()
    await runner.settled()

    expect(r.btc.world.attempts).toHaveLength(1)
    expect(ledger.sends()).toEqual([])
    expect(payments(dir)).toEqual([])
    r.btc.world.coins = [other, first]
    const next = await executor.start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal)
    expect(spentBy(next.signedHex)).toEqual([keyOf(other)])
  })

  it('is not sent again by a THORChain deposit, and does not hold its coins again', async () => {
    const r = thorRig()
    const ledger = createUnresolvedSends()
    const executor = r.executor(undefined, ledger)
    const other = coinOf(r.btc.world, 2, 1_000_000)
    const node = slowConfirmations(r.btc.port, (calls) => calls === 3)
    const dir = dirOf()
    const runner = runnerOver(executor, THORCHAIN_ID, dir)
    const confirmed = await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: 10n ** 17n }, ETH_DESTINATION)
    const id = begin(runner, confirmedPayment({ payer: PAYER, legs: [confirmed.leg], details: [{ destination: ETH_DESTINATION }], first: confirmed.prepared, unit: { symbol: 'ETH', decimals: 18 }, amount: '0.1', waived: [] }))
    await node.reached
    expect(r.btc.world.attempts).toHaveLength(1)
    expect(ledger.sends().map((send) => send.outpoints)).toEqual([[`${COIN_TXID}:0`]])

    expect(runner.dismiss(id)).toBe(true)
    node.open()
    await runner.settled()

    expect(r.btc.world.attempts).toHaveLength(1)
    expect(ledger.sends()).toEqual([])
    expect(payments(dir)).toEqual([])
    r.btc.world.coins = [other, { txid: COIN_TXID, index: 0, sats: 1_000_000, address: other.address }]
    const next = await executor.start(await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: 10n ** 17n }, ETH_DESTINATION), r.signal)
    expect(spentBy(next.signedHex)).toEqual([keyOf(other)])
  })

  it('is not sent again by a Boltz lockup, does not hold its coins again, and its swap is settled', async () => {
    const r = boltzRig()
    const ledger = createUnresolvedSends()
    const attempts: Uint8Array[] = []
    // The first send of the lockup times out, so that it may have been taken and no node shows it; the node's tip, which every step reads first, is slow from then on.
    r.w.sendError = new PortError('unknown')
    let slow = false
    const node = gate()
    const executor = createBoltzExecutor({
      ...r.deps,
      unresolved: ledger,
      portsFor: () => {
        const real = boltzPorts(r.w)
        return {
          ...real,
          btc: { ...real.btc, send: async (raw: Uint8Array, signal: AbortSignal) => { attempts.push(raw); slow = true; return await real.btc.send(raw, signal) } },
          chain: { ...real.chain, tip: async (signal: AbortSignal) => { if (slow) { slow = false; await node.wait() } return await real.chain.tip(signal) } }
        }
      }
    })
    const dir = dirOf()
    const runner = runnerOver(executor, BOLTZ_FACILITATOR_ID, dir)
    const confirmed = await r.confirm()
    const id = begin(runner, confirmedPayment({ payer: BOLTZ_PAYER, legs: [confirmed.leg], details: [{ destination: BOLTZ_INVOICE }], first: confirmed.prepared, unit: { symbol: 'BTC', decimals: 8 }, amount: '0.001', waived: [] }))
    await node.reached
    expect(attempts).toHaveLength(1)
    expect(ledger.sends()).toHaveLength(1)

    expect(runner.dismiss(id)).toBe(true)
    node.open()
    await runner.settled()

    expect(attempts).toHaveLength(1)
    expect(ledger.sends()).toEqual([])
    expect(payments(dir)).toEqual([])
    expect([...new Set(r.w.settled)]).toEqual([r.w.record.id])
  })

  it('is not sent again by a step whose signal aborted while the node was read, and notes nothing', async () => {
    const r = directRig()
    const ledger = createUnresolvedSends()
    const executor = r.executor(ledger)
    const signed = await executor.start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal)
    const stopped = new AbortController()
    const node = slowConfirmations(r.btc.port, () => true)
    const stepping = executor.advance(signed, stopped.signal)
    await node.reached
    stopped.abort()
    node.open()
    await stepping
    expect(r.btc.world.attempts).toHaveLength(1)
    expect(ledger.sends()).toEqual([])
  })
})
