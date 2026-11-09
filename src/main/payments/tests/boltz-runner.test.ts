import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { BOLTZ_FACILITATOR_ID } from '../../../payments/facilitators/boltz.js'
import { NO_RULES } from '../../../payments/rules.js'
import { readSignedBitcoinTransaction } from '../../../wallet/btc/btc-signed.js'
import { readSpendingTransaction } from '../../../wallet/btc/swap-spend.js'
import { BOLTZ_EXECUTOR_ID, createBoltzExecutor } from '../executors/boltz.js'
import { REFUSAL_GRACE_MS } from '../executors/executor.js'
import type { LegState } from '../executors/executor.js'
import { BACKGROUND, claimOf, INVOICE, NOW, PAYER, PREIMAGE, rig, STRANGER_ADDRESS, TIMEOUT } from '../executors/tests/boltz-rig.js'
import type { Rig } from '../executors/tests/boltz-rig.js'
import { IN_PROGRESS_FILE } from '../in-progress-store.js'
import { SWAPS_WAIT_WORDS } from '../payments-view.js'
import { confirmedPayment, createPaymentRunner } from '../runner.js'
import type { PaymentRunner, SwapsFile } from '../runner.js'
import { SWAP_ASIDE_PREFIX, SWAP_FILE, openSwapStore } from '../swap-store.js'
import type { BoltzSwapStore } from '../swap-store.js'

/** A runner that is still polling after this many waits is stopped, so a payment that never ends fails its test instead of spinning. */
const RUNAWAY_TICKS = 200

/**
 * A runner over the Boltz executor and the rig's world. `tick` runs at every wait between polls, as the world moves on. `now` is the runner's
 * clock; `hold` stops the runner at its first step on a signed lockup, as a browser closed before the first send leaves it.
 */
function runnerOver (r: Rig, dir: string, options: { live: boolean, tick: (n: number) => void, now?: () => number, hold?: true, log?: (message: string) => void, executor?: ReturnType<Rig['executor']>, swapsFile?: SwapsFile }): PaymentRunner {
  const real = options.executor ?? r.executor()
  const executor = options.hold === true ? { ...real, advance: async (state: LegState) => { runner.stop(); return state } } : real
  let ticks = 0
  const runner: PaymentRunner = createPaymentRunner({
    dir,
    privateSession: false,
    executorFor: (facilitatorId) => facilitatorId === BOLTZ_FACILITATOR_ID ? executor : undefined,
    knownExecutors: new Set([BOLTZ_EXECUTOR_ID]),
    facilitatorFor: () => undefined,
    rules: () => NO_RULES,
    ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount }),
    tabIsLive: () => options.live,
    now: options.now ?? (() => NOW),
    delay: async () => { ticks += 1; options.tick(ticks); if (ticks > RUNAWAY_TICKS) runner.stop(); await Promise.resolve() },
    log: options.log ?? (() => {}),
    ...(options.swapsFile === undefined ? {} : { swapsFile: options.swapsFile })
  })
  return runner
}

async function planOf (r: Rig, deadlineAt?: number) {
  const leg = await r.confirm()
  return confirmedPayment({
    payer: PAYER,
    legs: [leg.leg],
    details: [{ destination: INVOICE }],
    first: leg.prepared,
    unit: { symbol: 'BTC', decimals: 8 },
    amount: '0.001',
    waived: [],
    ...(deadlineAt === undefined ? {} : { deadlineAt })
  })
}

const dirOf = (): string => mkdtempSync(join(tmpdir(), 'orivon-boltz-run-'))
const stored = (dir: string): { legs: { state: string, held?: { phase: string, txid: string, signedHex: string, preimage?: string } }[] } => JSON.parse(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8')).payments[0]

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

describe('a Lightning payment through Boltz, carried by the runner', () => {
  it('locks the coins on the paying tab, watches the swap and ends paid when the claim shows the preimage', async () => {
    const r = rig()
    const dir = dirOf()
    const runner = runnerOver(r, dir, {
      live: true,
      tick (n) {
        if (n === 1) mine(r)
        if (n === 2) {
          const raw = r.w.sent[0] ?? new Uint8Array()
          const lockup = readSignedBitcoinTransaction(raw)
          const vout = lockup?.outputs.findIndex((output) => bytesToHex(output.script) === `5120${r.w.record.outputKey}`) ?? 0
          const claim = claimOf(r.w, lockup?.txid ?? '', vout)
          const id = readSpendingTransaction(claim)?.txid ?? ''
          r.w.word = 'invoice.paid'
          r.w.history = [lockup?.txid ?? '', id]
          r.w.raws.set(id, claim)
        }
      }
    })
    const begun = runner.begin(await planOf(r))
    expect(begun.ok).toBe(true)
    await runner.settled()
    if (begun.ok) {
      expect(await begun.outcome).toBe('paid')
      // The receipt of a Lightning payment is the preimage the claim showed, and only that.
      expect(await begun.preimage).toBe(bytesToHex(PREIMAGE))
    }
    expect(r.w.lockupSigns).toBe(1)
    expect(r.w.sent).toHaveLength(1)
    expect(r.w.refundSigns).toBe(0)
    expect(runner.view().items).toEqual([])
    expect(r.w.settled).toEqual([r.w.record.id])
    expect(bytesToHex(PREIMAGE)).toHaveLength(64)
  })

  it('leaves the refund due when the sheet is cancelled, shows it as waiting, and takes it up again on a request', async () => {
    const r = rig()
    const dir = dirOf()
    const runner = runnerOver(r, dir, { live: true, tick (n) { if (n === 1) mine(r); if (n === 2) r.w.tip = TIMEOUT } })
    r.w.refundAnswer = 'cancel'
    const begun = runner.begin(await planOf(r))
    await runner.settled()
    expect(stored(dir).legs[0]?.state).toBe('refund-pending')
    expect(runner.problems()).toMatchObject([{ reason: 'waiting-refund' }])
    expect(r.w.refundSigns).toBe(1)
    expect(r.w.sent).toHaveLength(1)
    r.w.refundAnswer = 'sign'
    const id = begun.ok ? begun.id : ''
    expect(runner.askAgain(id)).toBe(true)
    await runner.settled()
    expect(stored(dir).legs[0]?.state).toBe('refunded')
    expect(r.w.sent).toHaveLength(2)
    expect(r.w.refundSigns).toBe(2)
    expect(runner.problems()).toEqual([])
  })

  it('ends paid, and holds no slot, when Boltz claims after the refund became due and the person had not signed it', async () => {
    const r = rig()
    const dir = dirOf()
    const runner = runnerOver(r, dir, { live: true, tick (n) { if (n === 1) mine(r); if (n === 2) r.w.tip = TIMEOUT } })
    r.w.refundAnswer = 'cancel'
    const begun = runner.begin(await planOf(r))
    await runner.settled()
    expect(stored(dir).legs[0]?.state).toBe('refund-pending')
    const lockup = readSignedBitcoinTransaction(r.w.sent[0] ?? new Uint8Array())
    const vout = lockup?.outputs.findIndex((output) => bytesToHex(output.script) === `5120${r.w.record.outputKey}`) ?? 0
    const claim = claimOf(r.w, lockup?.txid ?? '', vout)
    const claimId = readSpendingTransaction(claim)?.txid ?? ''
    r.w.history = [lockup?.txid ?? '', claimId]
    r.w.raws.set(claimId, claim)
    r.w.utxos = []
    expect(runner.askAgain(begun.ok ? begun.id : '')).toBe(true)
    await runner.settled()
    if (begun.ok) expect(await begun.outcome).toBe('paid')
    expect(runner.view().items).toEqual([])
    expect(runner.problems()).toEqual([])
    expect(r.w.refundSigns).toBe(1)
    expect(r.w.settled).toEqual([r.w.record.id])
  })

  it('keeps a refund that no block has yet, asks nothing more of the person, and ends it when a block has it', async () => {
    const r = rig()
    const dir = dirOf()
    r.w.refundConfirmations = 0
    let refundId = ''
    const runner = runnerOver(r, dir, {
      live: true,
      tick (n) {
        if (n === 1) mine(r)
        if (n === 2) r.w.tip = TIMEOUT
        if (n === 5) { refundId = readSpendingTransaction(r.w.signedRefund ?? new Uint8Array())?.txid ?? ''; r.w.confirmations.set(refundId, 1) }
      }
    })
    runner.begin(await planOf(r))
    await runner.settled()
    expect(refundId).not.toBe('')
    expect(stored(dir).legs[0]?.state).toBe('refunded')
    expect(r.w.refundSigns).toBe(1)
    expect(r.w.sent.length).toBeGreaterThan(2)
  })

  it('carries a payment whose invoice was given in capitals, which the file reads back', async () => {
    const r = rig()
    const dir = dirOf()
    const runner = runnerOver(r, dir, { live: true, tick () {} })
    const plan = await planOf(r)
    const begun = runner.begin(confirmedPayment({ ...plan, details: [{ destination: INVOICE.toUpperCase() }] }))
    expect(begun.ok).toBe(true)
    expect(JSON.parse(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8')).payments[0].legs[0].destination).toBe(INVOICE)
    runner.stop()
  })

  it('asks a refund that is due at the next launch over the wallet\'s page, and stays refund-pending when that is declined', async () => {
    const r = rig()
    const dir = dirOf()
    const first = runnerOver(r, dir, { live: true, tick (n) { if (n === 1) mine(r); if (n === 2) { r.w.tip = TIMEOUT; first.stop() } } })
    first.begin(await planOf(r))
    await first.settled()
    expect(stored(dir).legs[0]?.state).toBe('confirming')

    const second = runnerOver(r, dir, { live: false, tick () {} })
    r.w.refundAnswer = 'decline'
    second.resume()
    await second.settled()
    expect(stored(dir).legs[0]?.state).toBe('refund-pending')
    expect(r.w.refundPayers).toEqual([BACKGROUND])
    expect(r.w.lockupSigns).toBe(1)
    expect(second.problems()).toMatchObject([{ reason: 'waiting-refund' }])

    const closed = runnerOver(r, dir, { live: false, tick () {} })
    r.w.refundAnswer = 'cancel'
    closed.resume()
    await closed.settled()
    expect(stored(dir).legs[0]?.state).toBe('refund-pending')
    expect(closed.problems()).toMatchObject([{ reason: 'waiting-refund' }])
    expect(r.w.refundPayers).toEqual([BACKGROUND, BACKGROUND])

    const third = runnerOver(r, dir, { live: false, tick () {} })
    r.w.refundAnswer = 'sign'
    third.resume()
    await third.settled()
    expect(stored(dir).legs[0]?.state).toBe('refunded')
    expect(r.w.refundPayers).toEqual([BACKGROUND, BACKGROUND, BACKGROUND])
    expect(hexToBytes(stored(dir).legs[0]?.held?.signedHex ?? '').length).toBeGreaterThan(0)
  })
})

describe('a refund that falls due while the file of swaps cannot be read', () => {
  it('waits, is not parked as a failed check, signs nothing, and is signed by itself once the file can be read again', async () => {
    const r = rig()
    const dir = dirOf()
    const first = runnerOver(r, dir, { live: true, tick (n) { if (n === 1) mine(r); if (n === 2) r.w.tip = TIMEOUT } })
    r.w.refundAnswer = 'cancel'
    first.begin(await planOf(r))
    await first.settled()
    expect(stored(dir).legs[0]?.state).toBe('refund-pending')
    const swap = r.w.kept
    r.w.kept = undefined
    r.w.blocked = 'the swaps file could not be read: EBUSY'
    r.w.refundAnswer = 'sign'
    const signsBefore = r.w.refundSigns
    let seen: { problems: unknown, now: unknown } | undefined
    const second = runnerOver(r, dir, {
      live: false,
      swapsFile: { blocked: () => r.w.blocked, kept: () => 0, aside: () => [] },
      tick (n) {
        if (n === 2) seen = { problems: second.problems(), now: second.view().items[0]?.now }
        if (n === 3) { r.w.kept = swap; r.w.blocked = undefined }
      }
    })
    second.resume()
    await second.settled()
    expect(seen?.problems).toMatchObject([{ reason: 'waiting-swaps-file' }])
    expect(seen?.now).toContain('cannot use its file of Lightning swaps')
    expect(r.w.refundSigns).toBe(signsBefore + 1)
    expect(stored(dir).legs[0]?.state).toBe('refunded')
    expect(second.problems()).toEqual([])
  })
})

/** A runner over the Boltz executor and the real file of swaps, which holds `text` before the runner starts. */
async function overRealSwaps (r: Rig, swapsText: string, pause = true, onTick: (n: number, second: PaymentRunner) => void = () => {}) {
  const dir = dirOf()
  const first = runnerOver(r, dir, { live: true, tick (n) { if (n === 1) mine(r); if (n === 2) r.w.tip = TIMEOUT } })
  r.w.refundAnswer = 'cancel'
  const begun = first.begin(await planOf(r))
  await first.settled()
  expect(stored(dir).legs[0]?.state).toBe('refund-pending')
  r.w.refundAnswer = 'sign'
  const signsBefore = r.w.refundSigns
  const swapsDir = dirOf()
  writeFileSync(join(swapsDir, SWAP_FILE), swapsText)
  const store: BoltzSwapStore = openSwapStore({ dir: swapsDir, now: () => NOW, log: () => {} })
  const executor = createBoltzExecutor({ ...r.deps, swaps: { find: store.find, blocked: store.blocked, settle: store.settle, update: store.update } })
  const logs: string[] = []
  const second: PaymentRunner = runnerOver(r, dir, {
    live: false,
    tick: (n) => { onTick(n, second) },
    executor,
    log: (message) => { logs.push(message) },
    swapsFile: store
  })
  second.resume()
  if (pause) await second.settled()
  return { dir, swapsDir, store, second, logs, signs: () => r.w.refundSigns - signsBefore, id: begun.ok ? begun.id : '' }
}

describe('a refund that falls due over the real file of swaps', () => {
  const fileOf = (r: Rig, over: Record<string, unknown> = {}): string => JSON.stringify({ version: 2, nextIndex: 1, swaps: [r.w.record], ...over })

  it('is signed when the file starts with a byte order mark, which an editor on Windows puts there', async () => {
    const r = rig()
    const ctx = await overRealSwaps(r, `\ufeff${fileOf(r)}`)
    expect(ctx.signs()).toBe(1)
    expect(stored(ctx.dir).legs[0]?.state).toBe('refunded')
    expect(readdirSync(ctx.swapsDir).filter((name) => name.startsWith(SWAP_ASIDE_PREFIX))).toEqual([])
  })

  it('waits and signs nothing when the file is of a version this one does not read: it stays as it is with a copy beside it, and the person can set it aside', async () => {
    const r = rig()
    const text = fileOf(r, { version: 3 })
    let before: { problems: unknown, row: unknown, swap: unknown } | undefined
    const ctx = await overRealSwaps(r, text, false, (n, second) => {
      if (n === 3) before = { problems: second.problems(), row: second.view().items.find((item) => item.id === 'swaps-file'), swap: second.view().items[0] }
      if (n === 4) expect(second.setAside('swaps-file')).toBe(true)
      if (n === 8) second.stop()
    })
    await ctx.second.settled()
    expect(before?.problems).toMatchObject([{ reason: 'waiting-swaps-file' }])
    expect(before?.swap).toMatchObject({ status: 'waiting', actions: [], now: SWAPS_WAIT_WORDS })
    expect(before?.row).toMatchObject({ status: 'stopped', actions: ['set-aside'] })
    const copies = readdirSync(ctx.swapsDir).filter((name) => name.startsWith(SWAP_ASIDE_PREFIX))
    expect(copies).toHaveLength(1)
    expect(readFileSync(join(ctx.swapsDir, copies[0] as string), 'utf8')).toBe(text)
    expect(JSON.parse(readFileSync(join(ctx.swapsDir, SWAP_FILE), 'utf8'))).toMatchObject({ version: 2, swaps: [] })
    expect(ctx.signs()).toBe(0)
    expect(stored(ctx.dir).legs[0]?.state).toBe('refund-pending')
    expect(ctx.second.problems()).toMatchObject([{ reason: 'swap-in-copy' }])
    expect(ctx.second.view().items.find((item) => item.id === ctx.id)).toMatchObject({ status: 'waiting', actions: [], now: expect.stringContaining(copies[0] as string) })
    expect(ctx.second.view().items.map((item) => item.id)).toContain('swaps-aside')
  })

  it('leaves the file as it is and signs nothing while the person has not set it aside', async () => {
    const r = rig()
    const text = fileOf(r, { version: 3 })
    const ctx = await overRealSwaps(r, text, false, (n, second) => { if (n === 8) second.stop() })
    await ctx.second.settled()
    expect(readFileSync(join(ctx.swapsDir, SWAP_FILE), 'utf8')).toBe(text)
    expect(ctx.signs()).toBe(0)
    expect(ctx.second.problems()).toMatchObject([{ reason: 'waiting-swaps-file' }])
  })

  it('is signed for a swap this build saved under an Account name longer than it reads: the name is cut, the record is read back, and the refund goes on', async () => {
    const name = `${'😀'.repeat(40)} from https://accounts.wallet-provider.example.com`
    const r = rig({ account: name })
    const seed = dirOf()
    await openSwapStore({ dir: seed, now: () => NOW, log: () => {} }).save(r.w.record)
    const ctx = await overRealSwaps(r, readFileSync(join(seed, SWAP_FILE), 'utf8'))
    expect(ctx.store.kept()).toBe(0)
    expect(ctx.signs()).toBe(1)
    expect(stored(ctx.dir).legs[0]?.state).toBe('refunded')
    expect(ctx.second.problems()).toEqual([])
  })

  it('parks the refund as a swap that is not there, with nothing to ask again, when the file is read and does not hold the swap', async () => {
    const r = rig()
    const ctx = await overRealSwaps(r, fileOf(r, { swaps: [] }))
    expect(ctx.signs()).toBe(0)
    expect(ctx.second.problems()).toMatchObject([{ reason: 'swap-not-found' }])
    expect(ctx.second.view().items.find((item) => item.id === ctx.id)).toMatchObject({ status: 'waiting', actions: [] })
    expect(ctx.logs.filter((line) => line.includes('a refund that is due was not signed'))).toEqual([])
  })

  it('never refunds a swap the file keeps unread, because a newer version wrote it, and leaves it in the file as written', async () => {
    const r = rig()
    const newer = JSON.stringify({ ...r.w.record, refundIndex: 'two', newerMember: [1, 2.0] })
    const text = `{"version":2,"nextIndex":1,"swaps":[${newer}]}`
    const ctx = await overRealSwaps(r, text)
    expect(ctx.store.kept()).toBe(1)
    expect(ctx.signs()).toBe(0)
    expect(stored(ctx.dir).legs[0]?.state).toBe('refund-pending')
    expect(ctx.second.problems()).toMatchObject([{ reason: 'swap-not-found' }])
    expect(ctx.second.view().items.map((item) => item.id)).toContain('kept-swaps')
    expect(readFileSync(join(ctx.swapsDir, SWAP_FILE), 'utf8')).toBe(text)
  })
})

describe('a refund that falls due while another Account is main', () => {
  const OTHER_KEY = new Uint8Array([2, ...new Uint8Array(32).fill(1)])

  it('waits for the Account the swap was made with, by name, signs nothing, and is signed once that Account is main again', async () => {
    const r = rig({ account: 'Savings' })
    const dir = dirOf()
    const swapsKey = r.w.walletKeyAt
    const runner = runnerOver(r, dir, { live: true, tick (n) { if (n === 1) mine(r); if (n === 2) { r.w.tip = TIMEOUT; r.w.walletKeyAt = () => OTHER_KEY } } })
    const begun = runner.begin(await planOf(r))
    await runner.settled()
    expect(stored(dir).legs[0]?.state).toBe('refund-pending')
    expect(runner.problems()).toMatchObject([{ reason: 'waiting-refund-account' }])
    expect(runner.view().items[0]).toMatchObject({
      status: 'waiting',
      now: 'Now: your refund waits for Savings, the Account this swap was made with. Make it the main Account to sign the refund, then use Ask again.',
      ifItStops: expect.stringContaining('refund after block'),
      actions: ['ask-again']
    })
    expect(r.w.refundSigns).toBe(0)
    r.w.walletKeyAt = swapsKey
    expect(runner.askAgain(begun.ok ? begun.id : '')).toBe(true)
    await runner.settled()
    expect(stored(dir).legs[0]?.state).toBe('refunded')
    expect(r.w.refundSigns).toBe(1)
    expect(runner.problems()).toEqual([])
  })

  it('says the same without a name for a swap kept before the Account was kept, and waits again at the next launch', async () => {
    const r = rig()
    const dir = dirOf()
    const first = runnerOver(r, dir, { live: true, tick (n) { if (n === 1) mine(r); if (n === 2) { r.w.tip = TIMEOUT; r.w.walletKeyAt = () => OTHER_KEY } } })
    first.begin(await planOf(r))
    await first.settled()
    expect(first.view().items[0]?.now).toBe('Now: your refund waits for the Account this swap was made with. Make it the main Account to sign the refund, then use Ask again.')

    const second = runnerOver(r, dir, { live: false, tick () {} })
    second.resume()
    await second.settled()
    expect(stored(dir).legs[0]?.state).toBe('refund-pending')
    expect(second.problems()).toMatchObject([{ reason: 'waiting-refund-account' }])
    expect(r.w.refundSigns).toBe(0)
  })

  it('still waits on the Account, never on a signature, when the refund bytes the leg held no longer fit the main Account', async () => {
    const r = rig({ account: 'Savings' })
    const dir = dirOf()
    r.w.refundConfirmations = 0
    const first = runnerOver(r, dir, { live: true, tick (n) { if (n === 1) mine(r); if (n === 2) r.w.tip = TIMEOUT; if (n === 4) first.stop() } })
    first.begin(await planOf(r))
    await first.settled()
    expect(stored(dir).legs[0]).toMatchObject({ state: 'refund-pending', held: { refundHex: expect.any(String) } })
    r.w.walletKeyAt = () => OTHER_KEY
    r.w.address = STRANGER_ADDRESS
    const second = runnerOver(r, dir, { live: false, tick (n) { if (n > 3) second.stop() } })
    second.resume()
    await second.settled()
    expect(second.problems()).toMatchObject([{ reason: 'waiting-refund-account' }])
  })
})

describe('a lockup signed and not yet sent when the site stops accepting the payment', () => {
  const DEADLINE = NOW + 180_000

  /** The first launch signs the lockup and stops before the send; returns the rig, the file's folder and the id of the payment. */
  async function signedAndHeld () {
    const r = rig()
    const dir = dirOf()
    const first = runnerOver(r, dir, { live: true, tick () {}, hold: true })
    const begun = first.begin(await planOf(r, DEADLINE))
    await first.settled()
    expect(stored(dir).legs[0]).toMatchObject({ state: 'broadcast', held: { phase: 'signed' } })
    expect(r.w.sent).toEqual([])
    return { r, dir, id: begun.ok ? begun.id : '' }
  }

  it('is not sent after the deadline: the coins never leave, the leg ends past its deadline, and the swap is let go', async () => {
    const { r, dir } = await signedAndHeld()
    const second = runnerOver(r, dir, { live: false, now: () => DEADLINE + 1, tick (n) { if (n === 1) r.w.now = NOW + REFUSAL_GRACE_MS + 1 } })
    second.resume()
    await second.settled()
    expect(r.w.sent).toEqual([])
    expect(r.w.lockupSigns).toBe(1)
    expect(r.w.refundSigns).toBe(0)
    expect(stored(dir).legs[0]).toMatchObject({ state: 'failed', held: { phase: 'failed' } })
    expect(second.problems()).toMatchObject([{ reason: 'deadline-passed' }])
    expect(second.view().items[0]).toMatchObject({ status: 'stopped', now: 'It stopped: the deadline the site set for this payment passed.', ifItStops: 'Nothing was sent.' })
    expect(r.w.settled).toEqual([r.w.record.id])
  })

  it('waits, sending nothing, while the node cannot say whether it holds the lockup, and ends once it says it does not', async () => {
    const { r, dir } = await signedAndHeld()
    r.w.confirmationsDown = true
    const second = runnerOver(r, dir, { live: false, now: () => DEADLINE + 1, tick (n) { if (n === 1) r.w.now = NOW + REFUSAL_GRACE_MS + 1; if (n === 2) r.w.confirmationsDown = false } })
    second.resume()
    await second.settled()
    expect(r.w.sent).toEqual([])
    expect(stored(dir).legs[0]?.state).toBe('failed')
    expect(second.problems()).toMatchObject([{ reason: 'deadline-passed' }])
  })

  it('goes on as a lockup the node already holds, which the refund height and the claim then decide', async () => {
    const { r, dir } = await signedAndHeld()
    r.w.confirmations.set(stored(dir).legs[0]?.held?.txid ?? '', 0)
    r.w.now = NOW + REFUSAL_GRACE_MS + 1
    const second = runnerOver(r, dir, { live: false, now: () => DEADLINE + 1, tick (n) { if (n === 3) second.stop() } })
    second.resume()
    await second.settled()
    expect(stored(dir).legs[0]?.state).not.toBe('failed')
    expect(second.problems()).toEqual([])
    expect(r.w.lockupSigns).toBe(1)
  })
})
