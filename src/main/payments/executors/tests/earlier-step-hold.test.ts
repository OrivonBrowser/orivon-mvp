// A transaction a leg sends ahead of its own (an allowance, or a call that moves no Ether) holds the paying address from its send, whether or not a block shows it before
// the quote ends: the leg ends, its record keeps the transaction, a payment from the address waits until the chain shows the transaction gone, and a launch that finds the
// leg ended holds the address again. A leg sent behind a nonce nothing is known at is said to be stuck there.
import { describe, expect, it } from 'vitest'
import { ethereumAsset } from '../../../../payments/assets.js'
import { createDirectTransferExecutor } from '../direct-transfer.js'
import { confirmedLeg, LegError, REFUSAL_GRACE_MS } from '../executor.js'
import type { ConfirmedLeg, LegExecutor, LegState, PendingStep, SentStep } from '../executor.js'
import { createNonceLedger, GAP_AFTER_MS, PROBE_EVERY_MS } from '../nonce-ledger.js'
import type { After, NonceLedger } from '../nonce-ledger.js'
import { channelRig, CONTRACT, ETH_INPUT, preparedFor, quoteFor } from './channel-rig.js'
import type { EthWorld } from './rig.js'
import { ask, ETH_ADDRESS, PAYEE, PAYER, receiptOf, rig, waitsForAddress } from './rig.js'
import { swapRig } from './uniswap-rig.js'

const KEY = `1:${ETH_ADDRESS.toLowerCase()}`
const DAI = ethereumAsset('mainnet', 'DAI')
const USDC = ethereumAsset('mainnet', 'USDC')
const later = async (ms: number): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, ms)) }

/** A payment that waits asks the chain again after a moment, whatever the ledger's clock says: the clock is moved by the test, and the wait is not for real time. */
const quickly: After = (_ms, fire) => {
  const timer = setTimeout(fire, 1)
  return () => { clearTimeout(timer) }
}

interface Told { readonly step: SentStep | undefined, readonly pending: PendingStep | undefined }

/** The leg with a record that notes what the runner is told. */
function recorded (leg: ConfirmedLeg, told: Told[]): ConfirmedLeg {
  return confirmedLeg({ leg: leg.leg, prepared: leg.prepared, destination: leg.destination, payer: leg.payer, sent: (step, pending) => { told.push({ step, pending }); return true } })
}

interface World {
  readonly nonces: NonceLedger
  readonly signal: AbortSignal
  readonly eth: { readonly world: EthWorld }
  /** The first payment of the address, whose earlier transaction is sent and never mined: it ends when the quote does. */
  readonly first: (told: Told[]) => Promise<LegError>
  /** A payment begun from the address afterwards, through the same executor. */
  readonly next: (signal?: AbortSignal) => Promise<LegState>
  /** Whether a send is mined at once. */
  readonly mining: (on: boolean) => void
  readonly signs: () => number
  /** Moves the clock the executors and the ledger read. */
  readonly pass: (ms: number) => void
  /** What the next launch has: an executor and a ledger of its own over the same chain. */
  readonly restart: () => { readonly executor: LegExecutor, readonly nonces: NonceLedger }
}

const errorOf = async (run: Promise<unknown>): Promise<LegError> => {
  const caught = await run.then(() => undefined, (error: unknown) => error)
  if (!(caught instanceof LegError)) throw new Error('the payment was expected to end with a LegError')
  return caught
}

async function swap (): Promise<World> {
  const r = swapRig()
  r.eth.world.token = 10n ** 30n
  r.world.mine = false
  const nonces = createNonceLedger(() => r.world.now, quickly)
  const executor = r.executor({ nonces })
  const request = { from: DAI, to: USDC, amount: 1_500_000_000n }
  return {
    nonces, signal: r.signal, eth: r.eth,
    first: async (told) => await errorOf(executor.start(recorded(await r.confirm(request, PAYEE), told), r.signal)),
    next: async (signal) => await executor.start(await r.confirm(request, PAYEE), signal ?? r.signal),
    mining: (on) => { r.world.mine = on },
    signs: () => r.eth.world.signs,
    pass: (ms) => { r.world.now += ms },
    restart: () => {
      const fresh = createNonceLedger(() => r.world.now, quickly)
      return { executor: r.executor({ nonces: fresh }), nonces: fresh }
    }
  }
}

/** A facilitator whose first request is an allowance (a token goes in) or a call that moves no Ether (Ether goes in), then the request that pays. */
async function channel (from: 'DAI' | 'ETH'): Promise<World> {
  const r = channelRig()
  r.world.from = from
  r.world.mine = false
  r.world.quote = () => [quoteFor(from, { expiresAt: r.world.now + 120_000, ...from === 'ETH' ? { steps: 2 } : {} })]
  if (from === 'ETH') {
    const request = (value: bigint, data: string) => ({ kind: 'sign', standard: 'ETH_0_1', request: { chainId: 1, to: CONTRACT, value: value.toString(), data } })
    r.world.prepare = () => preparedFor('ETH', { steps: [request(0n, '0x11'), request(ETH_INPUT, '0xaabbcc'), { kind: 'wait' }] })
  }
  const nonces = createNonceLedger(() => r.world.now, quickly)
  const executor = r.executor({ nonces })
  return {
    nonces, signal: r.signal, eth: r.eth,
    first: async (told) => await errorOf(executor.start(recorded(await r.confirm(), told), r.signal)),
    next: async (signal) => await executor.start(await r.confirm(), signal ?? r.signal),
    mining: (on) => { r.world.mine = on },
    signs: () => r.eth.world.signs,
    pass: (ms) => { r.world.now += ms },
    restart: () => {
      const fresh = createNonceLedger(() => r.world.now, quickly)
      return { executor: r.executor({ nonces: fresh }), nonces: fresh }
    }
  }
}

const cases: ReadonlyArray<readonly [string, () => Promise<World>, SentStep]> = [
  ['an allowance of a swap on Uniswap', swap, 'allowance'],
  ['an allowance ahead of a leg of an installed facilitator', async () => await channel('DAI'), 'step'],
  ['a call that moves no Ether ahead of a leg of an installed facilitator that takes Ether in', async () => await channel('ETH'), 'step']
]

/** Whether the ledger makes a payment from the address wait: asked, and cancelled once it had no answer. */
async function isHeld (nonces: NonceLedger): Promise<boolean> {
  const cancel = new AbortController()
  const outcome = nonces.exclusive(KEY, async () => false, cancel.signal).catch(() => true)
  await later(5)
  cancel.abort()
  return await outcome
}

describe.each(cases)('%s', (_name, make, kind) => {
  it('is told to the runner as the transaction that went out and is not in a block, with its nonce and its id', async () => {
    const world = await make()
    const told: Told[] = []
    await world.first(told)
    expect(told).toHaveLength(1)
    expect(told[0]).toMatchObject({ step: kind, pending: { chainId: 1, from: ETH_ADDRESS, nonce: 5, txid: expect.stringMatching(/^0x[0-9a-f]{64}$/) } })
  })

  it('holds the address after the quote ended on it, and the leg ended on an error that says it was not mined', async () => {
    const world = await make()
    const told: Told[] = []
    const error = await world.first(told)
    expect(error).toMatchObject({ kind: 'unavailable' })
    expect(error.reason).toMatch(/not mined before the quote ended/)
    expect(world.nonces.holdOn(told[0]?.pending?.txid ?? '')).toEqual({})
    expect(await isHeld(world.nonces)).toBe(true)
  })

  it('makes a later payment from the address wait without signing, and lets it begin when a block has the nonce', async () => {
    const world = await make()
    await world.first([])
    const signed = world.signs()
    const second = world.next()
    await later(30)
    expect(world.signs()).toBe(signed)
    world.mining(true)
    world.eth.world.count = 6
    world.pass(PROBE_EVERY_MS)
    expect(await second).toMatchObject({ phase: 'signed' })
    expect(world.signs()).toBeGreaterThan(signed)
  })

  it('checks the balance of a later payment again once the nonce is in a block, so it counts what the transaction spent', async () => {
    const world = await make()
    await world.first([])
    const second = world.next().then(() => 'signed', (caught: unknown) => caught)
    await later(30)
    world.eth.world.coin = 1n
    world.eth.world.count = 6
    world.pass(PROBE_EVERY_MS)
    expect(await second).toMatchObject({ kind: 'refused', reason: expect.stringContaining('does not hold enough') })
  })

  it('lets the address go when the network dropped the transaction a grace after the send, and gives its nonce back', async () => {
    const world = await make()
    await world.first([])
    expect(await isHeld(world.nonces)).toBe(true)
    world.pass(REFUSAL_GRACE_MS + 1)
    expect(await isHeld(world.nonces)).toBe(false)
    expect(await world.nonces.exclusive(KEY, async (floor) => floor)).toBe(5)
  })

  it('keeps holding it while the network still knows the transaction, however long that is', async () => {
    const world = await make()
    const told: Told[] = []
    await world.first(told)
    world.eth.world.known.add(told[0]?.pending?.txid ?? '')
    world.pass(REFUSAL_GRACE_MS * 4)
    expect(await isHeld(world.nonces)).toBe(true)
  })

  it('is held again by the next launch from the leg\'s record, which takes the nonce back, and lets go when the chain shows it gone', async () => {
    const world = await make()
    const told: Told[] = []
    await world.first(told)
    const pending = told[0]?.pending as PendingStep
    world.eth.world.known.add(pending.txid)
    const next = world.restart()
    expect(await isHeld(next.nonces)).toBe(false)
    next.executor.adoptStep?.(pending, PAYER.origin)
    expect(await isHeld(next.nonces)).toBe(true)
    next.nonces.unhold(KEY, 5)
    expect(await next.nonces.exclusive(KEY, async (floor) => floor)).toBe(6)
    next.executor.adoptStep?.(pending, PAYER.origin)
    world.eth.world.count = 6
    expect(await isHeld(next.nonces)).toBe(false)
  })

  it('is let go on the person\'s word, so the address is free for the next payment', async () => {
    const world = await make()
    const told: Told[] = []
    await world.first(told)
    world.eth.world.known.add(told[0]?.pending?.txid ?? '')
    world.nonces.letGo(told[0]?.pending?.txid ?? '')
    expect(await isHeld(world.nonces)).toBe(false)
  })
})

describe('a leg sent behind a nonce nothing is known at', () => {
  /** A direct transfer of Ether signed at nonce 6 while the chain's count is 5 and nothing is held at 5. */
  async function behindGap () {
    const plain = rig()
    const nonces = createNonceLedger(() => plain.clock.now)
    const executor = createDirectTransferExecutor({ now: () => plain.clock.now, monotonic: () => plain.clock.now, testNetworks: () => false, receiptsProvable: () => true, portsFor: () => ({ eth: plain.eth.port, btc: plain.btc.port, sign: { ...plain.eth.sign, ...plain.btc.sign } }), nonces })
    nonces.take(KEY, 5)
    const state = await executor.start(await plain.confirm(ask(ethereumAsset('mainnet', 'ETH'), 10n ** 17n), PAYEE), plain.signal)
    expect(state.nonce).toBe(6)
    return { plain, nonces, executor, state }
  }

  it('is said to be stuck at the missing nonce only after it has waited there a long time, and the next payment then takes that nonce when the person gives it up', async () => {
    const { plain, nonces, executor, state } = await behindGap()
    const sent = await executor.advance(state, plain.signal)
    expect(sent.phase).toBe('broadcast')
    expect(nonces.holdOn(state.txid)).toEqual({})
    plain.clock.now += GAP_AFTER_MS
    await executor.advance(sent, plain.signal)
    expect(nonces.holdOn(state.txid)).toEqual({ missing: 5 })
    nonces.letGo(state.txid)
    expect(await nonces.exclusive(KEY, async (floor) => floor)).toBe(5)
  })

  it('is let go of the address and not of the payment: its steps hold nothing, the next payments take the missing nonce and then pass the leg\'s own, and a block shows the leg', async () => {
    const { plain, nonces, executor, state } = await behindGap()
    const eth = ethereumAsset('mainnet', 'ETH')
    const sent = await executor.advance(state, plain.signal)
    plain.clock.now += GAP_AFTER_MS
    await executor.advance(sent, plain.signal)
    nonces.letGo(state.txid)
    expect(await executor.advance(sent, plain.signal)).toMatchObject({ phase: 'broadcast' })
    expect(nonces.holdOn(state.txid)).toEqual({ letGo: 5 })

    const second = await executor.start(await plain.confirm(ask(eth, 10n ** 17n), PAYEE), plain.signal)
    expect(second.nonce).toBe(5)
    // A block shows the second payment; the leg's transaction, at the next nonce, is still in the pool.
    plain.eth.world.count = 6
    plain.eth.world.receipts.set(second.txid, { receipt: receiptOf(second.txid, 1), verified: true })
    expect(await executor.advance(second, plain.signal)).toMatchObject({ phase: 'done' })
    const third = await executor.start(await plain.confirm(ask(eth, 10n ** 17n), PAYEE), plain.signal)
    expect(third.nonce).toBe(7)
    // The third payment waits behind the leg, which the ledger still follows: it is not a transaction missing from the address.
    const thirdSent = await executor.advance(third, plain.signal)
    plain.clock.now += GAP_AFTER_MS
    await executor.advance(thirdSent, plain.signal)
    expect(nonces.holdOn(third.txid)).toEqual({})

    plain.eth.world.count = 8
    plain.eth.world.receipts.set(state.txid, { receipt: receiptOf(state.txid, 1), verified: true })
    expect(await executor.advance(sent, plain.signal)).toMatchObject({ phase: 'done' })
    expect(nonces.holdOn(state.txid)).toBeUndefined()
    expect(nonces.heldAt(KEY, 6)).toBe(false)
  })

  it('is not said to be stuck while a hold is on the nonce it waits behind, which is a payment still on its way', async () => {
    const { plain, nonces, executor, state } = await behindGap()
    nonces.hold(KEY, 5, nonces.now() + 24 * 3_600_000, { txid: `0x${'cd'.repeat(32)}` })
    const sent = await executor.advance(state, plain.signal)
    plain.clock.now += GAP_AFTER_MS
    await executor.advance(sent, plain.signal)
    expect(nonces.holdOn(state.txid)).toEqual({})
  })

  it('is no longer said to be stuck once the chain\'s count reaches its nonce', async () => {
    const { plain, nonces, executor, state } = await behindGap()
    const sent = await executor.advance(state, plain.signal)
    plain.clock.now += GAP_AFTER_MS
    await executor.advance(sent, plain.signal)
    plain.eth.world.count = 6
    await executor.advance(sent, plain.signal)
    expect(nonces.holdOn(state.txid)).toEqual({})
  })
})

describe('a clock stepped forward', () => {
  it('does not end the hold of a payment signed and not in a block, because the ledger reads the executor\'s monotonic clock', async () => {
    const plain = rig()
    const executor = plain.executor()
    await executor.start(await plain.confirm(ask(ethereumAsset('mainnet', 'ETH'), 10n ** 17n), PAYEE), plain.signal)
    plain.clock.now += 20 * 60_000
    plain.clock.skew += 20 * 60_000
    const waits = await waitsForAddress(async (signal) => await executor.start(await plain.confirm(ask(ethereumAsset('mainnet', 'ETH'), 10n ** 17n), PAYEE), signal), () => plain.eth.world.signs)
    expect(waits).toBe(true)
  })
})
