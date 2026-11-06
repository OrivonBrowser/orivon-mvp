// A leg that sent a transaction of its own ahead of the one it returns (an allowance, or an earlier step of an installed facilitator) is never begun
// again: a second beginning signs and sends those transactions a second time, and a step that pulls the input (a lock) pulls it twice.
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bytesToHex } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { NO_RULES } from '../../../payments/rules.js'
import { readSignedTransaction } from '../../../wallet/eth/eth-signed.js'
import { encodeApprove } from '../../../wallet/eth/thorchain-calls.js'
import { LegError, reportSent } from '../executors/executor.js'
import type { ConfirmedLeg } from '../executors/executor.js'
import { CHANNEL_EXECUTOR_ID } from '../executors/facilitator-channel.js'
import { channelRig, CONTRACT, DAI, DAI_INPUT, preparedFor, quoteFor, ROW } from '../executors/tests/channel-rig.js'
import type { ChannelRig } from '../executors/tests/channel-rig.js'
import { NOW, PAYEE, PAYER } from '../executors/tests/rig.js'
import { fileText, MAX_PAYMENTS } from '../in-progress-model.js'
import { IN_PROGRESS_FILE } from '../in-progress-store.js'
import { confirmedPayment, createPaymentRunner } from '../runner.js'
import type { PaymentRunner } from '../runner.js'
import { fakeExecutor, fakeFacilitator, heldOf, legOf, paymentOf, planOf, SITE, storedLeg } from './payments-fixture.js'
import type { Fake } from './payments-fixture.js'

const LOCK = '0xaabbcc'
const COMMIT = '0xddeeff'
const sign = (to: string, data: string): Record<string, unknown> => ({ kind: 'sign', standard: 'ETH_0_1', request: { chainId: 1, to, value: '0', data } })

/** A facilitator whose payment is three transactions: the allowance, a lock that pulls the input, and the commit that is held for the runner. */
function threeSteps (): ChannelRig {
  const r = channelRig()
  r.world.from = 'DAI'
  r.world.quote = () => [quoteFor('DAI', { steps: 3 })]
  r.world.prepare = () => preparedFor('DAI', { steps: [sign(DAI, `0x${bytesToHex(encodeApprove(CONTRACT, DAI_INPUT))}`), sign(CONTRACT, LOCK), sign(CONTRACT, COMMIT), { kind: 'wait' }] })
  return r
}

/** The calls of the transactions the network took, by their data. */
const sentData = (r: ChannelRig): string[] => r.eth.world.sent.map((raw) => `0x${bytesToHex(readSignedTransaction(raw)?.data ?? new Uint8Array())}`)

function runnerOver (r: ChannelRig): PaymentRunner {
  const executor = r.executor()
  return createPaymentRunner({
    dir: mkdtempSync(join(tmpdir(), 'orivon-sent-leg-')),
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

async function channelPlan (r: ChannelRig) {
  const confirmed = await r.confirm()
  return confirmedPayment({ payer: PAYER, legs: [confirmed.leg], details: [{ destination: PAYEE }], first: confirmed.prepared, unit: { symbol: 'USDC', decimals: 6 }, amount: '1500', waived: [] })
}

describe('a leg of an installed facilitator whose first steps were sent and whose last step could not be prepared', () => {
  it('is never begun again: the lock goes to the network once, and the person is told what was sent', async () => {
    const r = threeSteps()
    const estimate = r.eth.port.estimateGas
    r.eth.port.estimateGas = async (call, signal) => {
      if (call.data !== undefined && `0x${bytesToHex(call.data)}` === COMMIT) throw new Error('the node did not answer')
      return await estimate(call, signal)
    }
    const runner = runnerOver(r)
    const begun = runner.begin(await channelPlan(r))
    await runner.settled()
    expect(begun.ok && await begun.outcome).toBe('failed')
    expect(sentData(r).filter((data) => data === LOCK)).toHaveLength(1)
    expect(sentData(r).filter((data) => data.startsWith('0x095ea7b3'))).toHaveLength(1)
    expect(runner.view().items[0]).toMatchObject({ status: 'stopped', ifItStops: expect.stringMatching(/An earlier transaction was sent, and the payment itself was not/) })
  })
})

/** A runner over fake executors on a folder, with the tab live or gone as a test says. */
function fakeRunner (executors: Fake[], options: { dir?: string, live?: () => boolean } = {}) {
  const dir = options.dir ?? mkdtempSync(join(tmpdir(), 'orivon-sent-leg-'))
  const facilitator = fakeFacilitator()
  const runner = createPaymentRunner({
    dir,
    privateSession: false,
    executorFor: (id) => executors.find((executor) => executor.id === id),
    knownExecutors: new Set(executors.map((executor) => executor.id)),
    facilitatorFor: (id) => id === facilitator.id ? facilitator : undefined,
    rules: () => NO_RULES,
    ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount }),
    tabIsLive: options.live ?? (() => true),
    now: () => NOW,
    delay: async () => { await Promise.resolve() },
    log: () => {}
  })
  return { runner, dir, file: (): string => readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8') }
}

const sends = (input: ConfirmedLeg, step: 'allowance' | 'step' = 'allowance'): void => { input.sent?.(step) }
const unavailable = (): never => { throw new LegError('unavailable', 'the network did not answer') }
const TWO = [legOf(false), legOf(true)]

describe('a leg that sent a step and could not go on', () => {
  it('is not tried again when the network did not answer: one beginning, and the payment ends saying what was sent', async () => {
    const executor = fakeExecutor('fake', { start: (input) => { sends(input); unavailable() } })
    const { runner } = fakeRunner([executor])
    const begun = runner.begin(planOf([legOf(true)]))
    await runner.settled()
    expect(begun.ok && await begun.outcome).toBe('failed')
    expect(executor.started).toHaveLength(1)
    expect(runner.view().items[0]).toMatchObject({ status: 'stopped', now: expect.stringContaining('the network did not carry a step'), ifItStops: expect.stringMatching(/An allowance was sent, and the payment itself was not/) })
  })

  it('is not parked for the person to ask again when it is a later leg: it ends, for Ask again would begin it a second time', async () => {
    const executor = fakeExecutor('fake', { start: (input, call) => { if (call === 2) { sends(input, 'step'); unavailable() } } })
    const { runner, file } = fakeRunner([executor])
    runner.begin(planOf(TWO))
    await runner.settled()
    expect(executor.started).toHaveLength(2)
    expect(JSON.parse(file()).payments[0].legs[1]).toMatchObject({ state: 'failed', stop: 'network-failed', sent: 'step' })
    expect(runner.view().items[0]).toMatchObject({ status: 'stopped', actions: ['dismiss'], ifItStops: expect.stringMatching(/What the earlier steps delivered is in your own wallet\..*earlier transaction was sent for a later step/) })
  })

  it('is not asked a second time over the wallet\'s page when its sheet on the tab closed after a step went out, and ends', async () => {
    const executor = fakeExecutor('fake', { start: (input, call) => { if (call === 2) { sends(input, 'step'); throw new LegError('cancelled', 'the page left') } } })
    const { runner, file } = fakeRunner([executor])
    runner.begin(planOf(TWO))
    await runner.settled()
    expect(executor.started).toHaveLength(2)
    expect(JSON.parse(file()).payments[0].legs[1]).toMatchObject({ state: 'failed', stop: 'interrupted', sent: 'step' })
  })

  it('is asked a second time over the wallet\'s page when nothing was sent, as ever', async () => {
    const executor = fakeExecutor('fake', { start: (_input, call) => { if (call === 2) throw new LegError('cancelled', 'the page left') } })
    const { runner } = fakeRunner([executor])
    runner.begin(planOf(TWO))
    await runner.settled()
    expect(executor.started).toHaveLength(3)
    expect(executor.started[2]?.payer).toEqual({ origin: SITE, background: true })
  })

  it('is not begun at the next launch when a later leg sent a step before the quit: it ends, saying so', async () => {
    const first = fakeExecutor('fake', { start: (input, call) => { if (call === 2) { sends(input, 'step'); runnerA.runner.stop(); throw new LegError('cancelled', 'the app quit') } } })
    const runnerA = fakeRunner([first])
    runnerA.runner.begin(planOf(TWO))
    await runnerA.runner.settled()
    expect(JSON.parse(runnerA.file()).payments[0].legs[1]).toMatchObject({ state: 'awaiting-signature', sent: 'step' })

    const after = fakeExecutor()
    const runnerB = fakeRunner([after], { dir: runnerA.dir })
    runnerB.runner.resume()
    await runnerB.runner.settled()
    expect(after.started).toEqual([])
    expect(runnerB.runner.view().items[0]).toMatchObject({ status: 'stopped', ifItStops: expect.stringMatching(/earlier transaction was sent for a later step/) })
    expect(JSON.parse(runnerB.file()).payments[0].legs[1]).toMatchObject({ state: 'failed', stop: 'interrupted', sent: 'step' })
  })
})

describe('the record of a step that is about to be sent', () => {
  it('is on disk when the executor is told it was kept, so a quit inside the send leaves it', async () => {
    let onDisk: unknown
    const { runner, file } = fakeRunner([fakeExecutor('fake', { start: (input) => { input.sent?.('allowance'); onDisk = JSON.parse(file()).payments[0].legs[0].sent } })])
    runner.begin(planOf([legOf(true)]))
    await runner.settled()
    expect(onDisk).toBe('allowance')
  })

  it('is taken back when the network refused the step, so the leg that sent nothing is tried again as ever', async () => {
    const executor = fakeExecutor('fake', { start: (input, call) => { if (call === 1) { input.sent?.('allowance'); input.sent?.(undefined); unavailable() } } })
    const { runner, file } = fakeRunner([executor])
    const begun = runner.begin(planOf([legOf(true)]))
    await runner.settled()
    expect(executor.started).toHaveLength(2)
    expect(begun.ok && await begun.outcome).toBe('paid')
    expect(file()).not.toContain('"sent"')
  })

  it('is told to the executor as not kept when the disk refuses it, and the leg then has nothing recorded that was not sent', async () => {
    if (process.platform === 'win32' || process.getuid?.() === 0) return
    const kept: boolean[] = []
    const ctx: { dir: string } = { dir: '' }
    const executor = fakeExecutor('fake', {
      start: (input, call) => {
        if (call === 1) {
          chmodSync(ctx.dir, 0o500)
          try { kept.push(reportSent(input.sent).announce('allowance')) } finally { chmodSync(ctx.dir, 0o700) }
          unavailable()
        }
      }
    })
    const made = fakeRunner([executor])
    ctx.dir = made.dir
    const begun = made.runner.begin(planOf([legOf(true)]))
    await made.runner.settled()
    expect(kept).toEqual([false])
    expect(executor.started).toHaveLength(2)
    expect(begun.ok && await begun.outcome).toBe('paid')
    expect(made.runner.view().items).toEqual([])
  })
})

describe('a full list of payments', () => {
  const failedWith = (id: string, over: Parameters<typeof storedLeg>[0]) => paymentOf({ id, legs: [storedLeg({ state: 'failed', stop: 'check-failed', ...over })] })
  const idOf = (at: number): string => at.toString(16).padStart(16, '0')
  const seeded = (records: Parameters<typeof fileText>[0]): { dir: string } => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-sent-leg-'))
    writeFileSync(join(dir, IN_PROGRESS_FILE), fileText(records, []))
    return { dir }
  }
  const room = (kept: (at: number) => Parameters<typeof storedLeg>[0]) => Array.from({ length: MAX_PAYMENTS }, (_, at) => failedWith(idOf(at), kept(at)))

  it('makes room by dropping a record that tells the person nothing, and keeps every record that was sent, held or paid', async () => {
    const records = room((at) => at === 3 ? {} : at % 3 === 0 ? { sent: 'allowance' } : at % 3 === 1 ? { held: heldOf({ phase: 'failed', failure: 'x' }) } : { sent: 'step', stop: 'network-failed' })
    const { dir } = seeded(records)
    const { runner, file } = fakeRunner([fakeExecutor()], { dir })
    expect(runner.begin(planOf([legOf(true)])).ok).toBe(true)
    const ids = (JSON.parse(file()).payments as Array<{ id: string }>).map((payment) => payment.id)
    expect(ids).not.toContain(idOf(3))
    expect(ids).toEqual(expect.arrayContaining(records.filter((record) => record.id !== idOf(3)).map((record) => record.id)))
    await runner.settled()
  })

  it('refuses a new payment when every record is one that was sent or held, rather than drop what tells the person', async () => {
    const records = room((at) => at % 2 === 0 ? { sent: 'allowance' } : { held: heldOf({ phase: 'failed', failure: 'x' }) })
    const { dir } = seeded(records)
    const { runner, file } = fakeRunner([fakeExecutor()], { dir })
    expect(runner.begin(planOf([legOf(true)]))).toEqual({ ok: false, reason: 'busy' })
    expect(JSON.parse(file()).payments).toHaveLength(MAX_PAYMENTS)
  })
})
