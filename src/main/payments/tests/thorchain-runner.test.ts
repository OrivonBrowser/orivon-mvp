import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../../../payments/assets.js'
import { THORCHAIN_ID } from '../../../payments/facilitators/thorchain.js'
import { BTC_DESTINATION, ETH_DESTINATION, ROUTER } from '../../../payments/facilitators/tests/thorchain-support.js'
import { NO_RULES } from '../../../payments/rules.js'
import { REFUSAL_GRACE_MS } from '../executors/executor.js'
import type { LegExecutor } from '../executors/executor.js'
import { PAYER } from '../executors/tests/rig.js'
import { deposited, NOW, out, payoutLog, routerReceipt, status, thorRig } from '../executors/tests/thorchain-rig.js'
import { isThorchainState, THORCHAIN_EXECUTOR_ID } from '../executors/thorchain-state.js'
import type { ThorchainState } from '../executors/thorchain-state.js'
import { fileText, readFile, readHeld } from '../in-progress-model.js'
import { IN_PROGRESS_FILE } from '../in-progress-store.js'
import { confirmedPayment, createPaymentRunner } from '../runner.js'
import type { PaymentRunner } from '../runner.js'
import { legOf, paymentOf, storedLeg } from './payments-fixture.js'

const ETH = ethereumAsset('mainnet', 'ETH')
const USDC = ethereumAsset('mainnet', 'USDC')
const KNOWN = new Set([THORCHAIN_EXECUTOR_ID])
const OUT_ID = 'ab'.repeat(32)
const dirOf = (): string => mkdtempSync(join(tmpdir(), 'orivon-thorchain-run-'))
const stored = (dir: string): { payments: { legs: { state: string, held?: { txid: string, swap?: { stage: string } } }[] }[], unreadable: string[] } => JSON.parse(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8'))

/** A runner that is still polling after this many waits is stopped, so a payment that never ends fails its test instead of spinning. */
const RUNAWAY_TICKS = 200

/** `now` is the runner's clock; `tick` runs at every wait between polls, as the world moves on. */
function runnerOver (executor: LegExecutor, dir: string, options: { readonly now?: () => number, readonly tick?: (n: number) => void } = {}): PaymentRunner {
  let ticks = 0
  const runner: PaymentRunner = createPaymentRunner({
    dir,
    privateSession: false,
    executorFor: (facilitatorId) => facilitatorId === THORCHAIN_ID ? executor : undefined,
    knownExecutors: KNOWN,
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

describe('a THORChain leg carried by the runner across a restart', () => {
  it('keeps the swap in the file while its deposit swaps, and after a relaunch watches the payout and ends paid', async () => {
    const r = thorRig()
    const dir = dirOf()
    const confirmed = await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: 10n ** 17n }, ETH_DESTINATION)
    const real = r.executor()
    const first = runnerOver({
      ...real,
      advance: async (state, signal) => {
        r.btc.world.confirmations.set(state.txid, 1)
        const next = await real.advance(state, signal)
        if (isThorchainState(next) && next.swap.stage === 'swapping') first.stop()
        return next
      }
    }, dir)
    first.begin(confirmedPayment({ payer: PAYER, legs: [confirmed.leg], details: [{ destination: ETH_DESTINATION }], first: confirmed.prepared, unit: { symbol: 'ETH', decimals: 18 }, amount: '0.1', waived: [] }))
    await first.settled()
    const [leg] = stored(dir).payments[0]?.legs ?? []
    expect(leg).toMatchObject({ state: 'confirming', held: { swap: { stage: 'swapping' } } })

    // The relaunch: the file is read, the leg is adopted, and the payout THORChain made is what ends it.
    const txid = leg?.held?.txid ?? ''
    r.chain.status = status([out('ETH', OUT_ID)])
    r.eth.world.receipts.set(`0x${OUT_ID}`, { receipt: routerReceipt(`0x${OUT_ID}`, [payoutLog(ROUTER, { memo: `OUT:${txid.toUpperCase()}`, amount: confirmed.prepared.output })]), verified: true })
    const second = runnerOver(r.executor(), dir)
    second.resume()
    await second.settled()
    expect(r.chain.statusFor).toContain(txid)
    expect(second.problems()).toEqual([])
    expect(second.view().items).toEqual([])
    expect(stored(dir)).toEqual({ version: 1, payments: [], unreadable: [] })
  })
})

describe('a THORChain deposit signed and not yet sent when the site stops accepting the payment', () => {
  const DEADLINE = NOW + 180_000
  const sentOf = (r: ReturnType<typeof thorRig>): number => r.eth.world.sent.length + r.btc.world.sent.length

  it.each([
    ['Bitcoin into Ether', { from: BITCOIN_ASSET, to: ETH, amount: 10n ** 17n }, ETH_DESTINATION],
    ['Ether into Bitcoin', { from: ETH, to: BITCOIN_ASSET, amount: 50_000n }, BTC_DESTINATION],
    ['USDC into Bitcoin, with its allowance', { from: USDC, to: BITCOIN_ASSET, amount: 50_000n }, BTC_DESTINATION]
  ])('is not sent after the deadline, and the leg ends past it with nothing sent: %s', async (_name, request, destination) => {
    const r = thorRig()
    const dir = dirOf()
    const confirmed = await r.confirm(request, destination)
    const real = r.executor()
    // The first launch signs the deposit and stops before the first send.
    const first: PaymentRunner = runnerOver({ ...real, advance: async (state) => { first.stop(); return state } }, dir)
    first.begin(confirmedPayment({ payer: PAYER, legs: [confirmed.leg], details: [{ destination }], first: confirmed.prepared, unit: { symbol: 'USD', decimals: 2 }, amount: '25.00', waived: [], deadlineAt: DEADLINE }))
    await first.settled()
    expect(stored(dir).payments[0]?.legs[0]).toMatchObject({ state: 'broadcast', held: { phase: 'signed' } })
    expect(sentOf(r)).toBe(0)

    // The next launch is after the deadline, and inside the grace a send that timed out may still show: nothing is sent either way.
    const seen: number[] = []
    const second = runnerOver(r.executor(), dir, { now: () => DEADLINE + 1, tick (n) { seen.push(sentOf(r)); if (n === 2) r.clock.now = NOW + REFUSAL_GRACE_MS + 1 } })
    second.resume()
    await second.settled()
    expect(seen.length).toBeGreaterThan(0)
    expect(sentOf(r)).toBe(0)
    expect(stored(dir).payments[0]?.legs[0]).toMatchObject({ state: 'failed', held: { phase: 'failed', swap: { stage: 'deposit' } } })
    expect(second.problems()).toMatchObject([{ reason: 'deadline-passed' }])
    expect(second.view().items[0]).toMatchObject({ status: 'stopped', now: 'It stopped: the deadline the site set for this payment passed.', ifItStops: 'Nothing was sent.' })
  })
})

describe('the held state of a THORChain leg in the file', () => {
  it.each([
    ['Bitcoin into Ether', { from: BITCOIN_ASSET, to: ETH, amount: 10n ** 17n }, ETH_DESTINATION],
    ['Bitcoin into USDC', { from: BITCOIN_ASSET, to: USDC, amount: 100_000_000n }, ETH_DESTINATION],
    ['Ether into Bitcoin', { from: ETH, to: BITCOIN_ASSET, amount: 50_000n }, BTC_DESTINATION],
    ['USDC into Bitcoin, with its allowance', { from: USDC, to: BITCOIN_ASSET, amount: 50_000n }, BTC_DESTINATION]
  ])('reads back as it was written, swap and all: %s', async (_name, request, destination) => {
    const r = thorRig()
    const { state } = await deposited(r, request, destination)
    const payment = paymentOf({ legs: [storedLeg({ leg: legOf(false, THORCHAIN_ID), state: 'confirming', held: state })] })
    const read = readFile(fileText([payment], []), KNOWN)
    expect(read.unreadable).toEqual([])
    expect(read.payments[0]?.legs[0]?.held).toEqual(state)
  })

  it('is an unreadable record, never acted on, when the swap is missing or does not fit the shape the executor writes', async () => {
    const r = thorRig()
    const { state } = await deposited(r, { from: USDC, to: BITCOIN_ASSET, amount: 50_000n }, BTC_DESTINATION)
    const text = (held: unknown): unknown => JSON.parse(JSON.stringify(held))
    const swap = (change: (value: Record<string, any>) => void): unknown => { const held = text(state) as { swap: Record<string, any> }; change(held.swap); return held }
    const bad: [string, unknown][] = [
      ['no swap', (() => { const { swap: _swap, ...rest } = state; return rest })()],
      ['a swap that is not an object', { ...(text(state) as object), swap: 'swapping' }],
      ['a stage that does not exist', swap((s) => { s.stage = 'refunding' })],
      ['a source that is not a chain it swaps', swap((s) => { s.source = 'LTC' })],
      ['a source that is not the chain of the deposit', swap((s) => { s.source = 'BTC' })],
      ['a payout on the chain it is deposited on', swap((s) => { s.payout.chain = 'ETH'; s.payout.kind = 'ether' })],
      ['a payout of a kind that does not exist', swap((s) => { s.payout.kind = 'nft' })],
      ['a payout whose kind does not belong to its chain', swap((s) => { s.payout.kind = 'token' })],
      ['a payout destination with spaces', swap((s) => { s.payout.destination = 'not an address' })],
      ['a payout least that is not a decimal', swap((s) => { s.payout.minimum = '-1' })],
      ['a payout least that is a number', swap((s) => { s.payout.minimum = 1 })],
      ['a token on a payout that is not a token', swap((s) => { s.payout.token = '0x2222222222222222222222222222222222222222' })],
      ['a refund list that is not a list', swap((s) => { s.refundTo = '0x1' })],
      ['a refund list of more than eight', swap((s) => { s.refundTo = Array.from({ length: 9 }, () => '0x1') })],
      ['a refund address that is not an address', swap((s) => { s.refundTo = ['a b'] })],
      ['no deposit for an Ethereum source', swap((s) => { delete s.deposit })],
      ['a deposit without its router', swap((s) => { delete s.deposit.router })],
      ['a deposit amount that is not a decimal', swap((s) => { s.deposit.amount = '1e18' })],
      ['a deposit asset that is a number', swap((s) => { s.deposit.asset = 5 })],
      ['an expiration that is not a decimal', swap((s) => { s.deposit.expiration = 'soon' })],
      ['an allowance whose bytes are not hexadecimal', swap((s) => { s.approval.signedHex = 'zz' })],
      ['an allowance whose id is not an id', swap((s) => { s.approval.txid = '0x12' })],
      ['an allowance whose nonce is negative', swap((s) => { s.approval.nonce = -1 })]
    ]
    for (const [name, held] of bad) {
      const payment = paymentOf({ legs: [storedLeg({ leg: legOf(false, THORCHAIN_ID), state: 'confirming', held: held as ThorchainState })] })
      const read = readFile(fileText([payment], []), KNOWN)
      expect({ name, payments: read.payments.length, unreadable: read.unreadable.length }).toEqual({ name, payments: 0, unreadable: 1 })
    }
    expect(readHeld(text(state), KNOWN)).toBeDefined()
  })

  it('does not keep a swap on the held state of another executor', () => {
    const read = readHeld({ executor: 'fake', phase: 'signed', network: 'ethereum', payer: 'https://shop.eth', from: '0x1', signedHex: '02', txid: `0x${'ab'.repeat(32)}`, expected: { kind: 'ether', to: '0x2', amount: '1' }, signedAt: 1, swap: { stage: 'swapping' } }, new Set(['fake']))
    expect(read).toBeDefined()
    expect(read).not.toHaveProperty('swap')
  })

  it('leaves the held state as a swap that already ended: a failed leg keeps its swap too', async () => {
    const r = thorRig()
    const { state } = await deposited(r, { from: BITCOIN_ASSET, to: ETH, amount: 10n ** 17n }, ETH_DESTINATION)
    const ended = { ...state, phase: 'failed' as const, failure: 'THORChain could not finish the swap and sent the deposit back, less its fees' }
    expect(readHeld(JSON.parse(JSON.stringify(ended)), KNOWN)).toEqual(ended)
  })
})
