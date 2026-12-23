// A fixture facilitator whose leg locks coins and takes a later step: the real runner and the real step over a fake chain and wallet.
import { chmodSync } from 'node:fs'
import { bytesToHex } from '@noble/hashes/utils.js'
import { createLaterStep } from '../executors/facilitator-step.js'
import type { LaterStepDeps } from '../executors/facilitator-step.js'
import type { LegState, Payer } from '../executors/executor.js'
import { sendOver } from '../executors/tests/send-over.js'
import type { RigPorts as PaymentPorts } from '../executors/tests/rig-nodes.js'
import type { AwayIntegration } from '../runner-types.js'
import { createPaymentRunner } from '../runner.js'
import { fakeExecutor, heldOf, legOf, planOf, SITE } from './payments-fixture.js'
import type { Fake } from './payments-fixture.js'
import { rig } from './runner-rig.js'

export const INDEX = 1234
export const KEY = new Uint8Array(33).fill(2)
export const OTHER_KEY = new Uint8Array(33).fill(3)
export const FRESH = { address: 'bc1qfresh', path: "m/84'/0'/0'/1/5" }
export const PAYING = 'bc1qpaying'
export const KEEP = 'v1;the lock'
export const DEPOSIT = 'cd'.repeat(32)
export const STEP_TXID = 'ef'.repeat(32)
export const RAW = new Uint8Array([2, 0, 0, 0, 9])
export const legKeyOf = { index: INDEX, publicKey: bytesToHex(KEY), account: 'Savings' }

export const LOCK_LEG = legOf(false, 'fake', { mechanism: 'lightning', from: { code: 'BTC_0_1', asset: 'BTC' }, to: { code: 'LN_0_1', asset: 'BTC' }, provider: 'fixture' })

export const lockHeld = (over: Partial<LegState> = {}): LegState => {
  const { chainId: _chain, nonce: _nonce, ...held } = heldOf({ network: 'bitcoin', from: PAYING, txid: DEPOSIT, expected: { kind: 'bitcoin', to: 'bc1qlock', amount: '25000000' }, keep: KEEP, key: legKeyOf })
  return { ...held, ...over }
}

export interface World {
  readonly calls: { fresh: number, next: Array<{ address: string, feeRate: number }>, signed: Array<{ index: number, path: string | undefined, payer: Payer }>, sent: string[], keys: number }
  key: Uint8Array
  /** Confirmations of the step once it was sent. */
  seen: number | null
  /** Runs inside the named port call, before it answers. */
  during: Partial<Record<'fresh' | 'next' | 'sign' | 'send', () => void>>
  fresh: () => Promise<Awaited<ReturnType<PaymentPorts['btc']['freshAddress']>>>
  sign: () => void
  feeRate: number | null
}

export function world (): World {
  return {
    calls: { fresh: 0, next: [], signed: [], sent: [], keys: 0 },
    key: KEY,
    seen: 1,
    during: {},
    fresh: async () => ({ ok: true, ...FRESH }),
    sign: () => {},
    feeRate: 3
  }
}

export function portsOf (w: World): (origin: string) => PaymentPorts {
  const unused = async (): Promise<never> => { throw new Error('not used') }
  return () => ({
    eth: {} as PaymentPorts['eth'],
    btc: {
      legKey: async () => { w.calls.keys += 1; return w.key },
      freshAddress: async () => { w.calls.fresh += 1; w.during.fresh?.(); return await w.fresh() },
      address: async () => PAYING,
      feeRate: async () => w.feeRate,
      send: async (raw: Uint8Array) => { w.during.send?.(); w.calls.sent.push(bytesToHex(raw)); return STEP_TXID },
      confirmations: async () => w.calls.sent.length === 0 ? null : w.seen,
      coins: unused, outspend: unused, raw: unused
    },
    sign: {
      leafSpend: async (_psbt, index, payer, _signal, path) => {
        w.during.sign?.()
        w.sign()
        w.calls.signed.push({ index, path, payer })
        return { raw: RAW, txid: STEP_TXID }
      },
      ethereum: unused,
      bitcoin: unused
    }
  })
}

export const stepDeps = (w: World, over: Partial<LaterStepDeps> = {}): LaterStepDeps => ({
  portsFor: portsOf(w),
  send: sendOver(portsOf(w)),
  next: async (_origin, _transaction, _keep, details) => { w.during.next?.(); w.calls.next.push(details); return { kind: 'spend', standard: 'BTC_0_1', psbt: new Uint8Array([1]), ends: 'returned' } },
  log: () => {},
  ...over
})

export const disk = { refuse: (dir: string): void => { chmodSync(dir, 0o500) }, allow: (dir: string): void => { chmodSync(dir, 0o700) } }

/** The fixture's executor: the deposit goes out, the facilitator then says a step is due, and the step is the browser's later step. */
export function lockExecutor (w: World, over: Partial<LaterStepDeps> = {}, onDue: () => void = () => {}): Fake {
  const executor = fakeExecutor('fake', {
    held: () => lockHeld(),
    advance: (state) => { if (state.phase === 'refund-pending') return state; onDue(); return { ...state, phase: 'refund-pending', words: 'the service did not pay' } }
  })
  executor.refund = async (state, payer, signal) => { executor.refunds.push(state); return await createStep(state, payer, signal) }
  const createStep = createLaterStep(stepDeps(w, over))
  return executor
}

export interface Lock {
  readonly run: ReturnType<typeof rig>
  readonly executor: Fake
  readonly w: World
  readonly id: string
}

/** A confirmed payment through the fixture, run until nothing moves without the clock or the person. `afterPolls` runs between polls. */
export async function runLock (w: World, options: { executor?: Fake, onDue?: (dir: () => string) => void, afterPolls?: (polls: number, dir: string) => void, away?: () => AwayIntegration | undefined, dir?: string } = {}): Promise<Lock> {
  let dir = ''
  const executor = options.executor ?? lockExecutor(w, {}, () => { options.onDue?.(() => dir) })
  let polls = 0
  const run = rig({
    executors: [executor],
    ...(options.dir === undefined ? {} : { dir: options.dir }),
    delay: async () => {
      polls += 1
      if (polls > 40) await new Promise<never>(() => {})
      options.afterPolls?.(polls, dir)
    }
  })
  dir = run.dir
  if (options.away !== undefined) Object.assign(run.deps, { awayOf: options.away })
  const runner = options.away === undefined ? run.runner : createPaymentRunner(run.deps)
  const begun = runner.begin(planOf([LOCK_LEG], { payer: { origin: SITE, sender: 7 }, first: { input: LOCK_LEG.input, output: LOCK_LEG.output, fee: LOCK_LEG.fee, target: 'bc1qlock', keep: KEEP, key: legKeyOf } }))
  if (!begun.ok) throw new Error(begun.reason)
  return { run: { ...run, runner }, executor, w, id: begun.id }
}
