// What a payment does when it is begun from an address another payment holds signed and unsent: it waits in the nonce ledger, and after the wait it checks
// again what could have changed (the quote's time, the balance), and the signature sequences of a swap and of an installed facilitator are one turn of the
// ledger so a hold cannot be put between their transactions.
import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../../../../payments/assets.js'
import { BTC_DESTINATION } from '../../../../payments/facilitators/tests/thorchain-support.js'
import type { LegRequest } from '../../../../payments/types.js'
import { createDirectTransferExecutor } from '../direct-transfer.js'
import { confirmedLeg } from '../executor.js'
import type { ConfirmedLeg, LegExecutor, LegState } from '../executor.js'
import { createNonceLedger } from '../nonce-ledger.js'
import { PortError } from '../ports.js'
import type { NonceLedger } from '../nonce-ledger.js'
import { ask, ETH_ADDRESS, NOW, PAYEE, rig } from './rig.js'
import { channelRig } from './channel-rig.js'
import { thorRig } from './thorchain-rig.js'
import { swapRig } from './uniswap-rig.js'

const KEY = `1:${ETH_ADDRESS.toLowerCase()}`
const ETH = ethereumAsset('mainnet', 'ETH')

const later = async (ms: number): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, ms)) }

/** A ledger on `now` that holds the address of the rigs until ten minutes after `now`. */
function heldLedger (now: () => number): NonceLedger {
  const nonces = createNonceLedger(now)
  nonces.take(KEY, 4)
  nonces.hold(KEY, 4, now() + 600_000)
  return nonces
}

const outcomeOf = async (promise: Promise<unknown>): Promise<unknown> => await promise.then(() => undefined, (caught: unknown) => caught)

interface Case {
  readonly nonces: NonceLedger
  /** Begins the payment; `waiting` is what the runner hands the executor to be told when the payment waits for the address. */
  readonly start: (signal: AbortSignal, waiting?: (waiting: boolean) => void) => Promise<unknown>
  readonly signs: () => number
  /** Moves the world past the end of the quote (a leg with none stays as it is). */
  readonly lapse: () => void
  /** Empties the paying address of what it spends, as a payment that signed ahead of this one would have. */
  readonly drain: () => void
}

/** The leg with a callback for the runner's wait, as the runner hands it. */
const told = (leg: ConfirmedLeg, waiting: ((waiting: boolean) => void) | undefined): ConfirmedLeg => waiting === undefined ? leg : confirmedLeg({ leg: leg.leg, prepared: leg.prepared, destination: leg.destination, payer: leg.payer, waiting })

async function direct (): Promise<Case> {
  const plain = rig()
  const clock = { now: NOW }
  const nonces = heldLedger(() => clock.now)
  const executor = createDirectTransferExecutor({ now: () => clock.now, monotonic: () => clock.now, testNetworks: () => false, receiptsProvable: () => true, portsFor: () => ({ eth: plain.eth.port, btc: plain.btc.port, sign: { ...plain.eth.sign, ...plain.btc.sign } }), nonces })
  const leg = await plain.confirm(ask(ETH, 10n ** 17n), PAYEE)
  return { nonces, start: async (signal, waiting) => await executor.start(told(leg, waiting), signal), signs: () => plain.eth.world.signs, lapse: () => {}, drain: () => { plain.eth.world.coin = 0n } }
}

async function swap (): Promise<Case> {
  const r = swapRig()
  const nonces = heldLedger(() => r.world.now)
  const executor: LegExecutor = r.executor({ nonces })
  const leg = await r.confirm({ from: ETH, to: ethereumAsset('mainnet', 'USDC'), amount: 1_500_000_000n } satisfies LegRequest, PAYEE)
  return { nonces, start: async (signal, waiting) => await executor.start(told(leg, waiting), signal), signs: () => r.eth.world.signs, lapse: () => { r.world.now = leg.leg.expiresAt }, drain: () => { r.eth.world.coin = 0n } }
}

async function channel (): Promise<Case> {
  const r = channelRig()
  const nonces = heldLedger(() => r.world.now)
  const executor: LegExecutor = r.executor({ nonces })
  const leg: ConfirmedLeg = await r.confirm(PAYEE)
  return { nonces, start: async (signal, waiting) => await executor.start(told(leg, waiting), signal), signs: () => r.eth.world.signs, lapse: () => { r.world.now = leg.leg.expiresAt }, drain: () => { r.eth.world.coin = 0n } }
}

async function deposit (): Promise<Case> {
  const r = thorRig()
  const nonces = heldLedger(() => r.clock.now)
  const executor = r.executor(nonces)
  const leg = await r.confirm({ from: ETH, to: BITCOIN_ASSET, amount: 50_000n }, BTC_DESTINATION)
  return { nonces, start: async (signal, waiting) => await executor.start(told(leg, waiting), signal), signs: () => r.eth.world.signs, lapse: () => { r.clock.now = NOW + 9 * 60_000 }, drain: () => { r.eth.world.coin = 0n } }
}

const cases: ReadonlyArray<readonly [string, () => Promise<Case>]> = [['a direct transfer', direct], ['a swap on Uniswap', swap], ['a leg of an installed facilitator', channel], ['a THORChain deposit', deposit]]

describe('a payment begun from an address another payment holds unsent', () => {
  it.each(cases)('waits for the hold in %s, and signs nothing when it is cancelled meanwhile', async (_name, make) => {
    const world = await make()
    const cancel = new AbortController()
    const run = outcomeOf(world.start(cancel.signal))
    await later(30)
    expect(world.signs()).toBe(0)
    cancel.abort()
    expect(await run).toMatchObject({ name: 'LegError', kind: 'unavailable' })
    expect(world.signs()).toBe(0)
  })

  it.each(cases.slice(1))('checks the quote again after the wait in %s, and asks for no signature on a quote that ended meanwhile', async (_name, make) => {
    const world = await make()
    const run = outcomeOf(world.start(new AbortController().signal))
    await later(30)
    world.lapse()
    world.nonces.unhold(KEY, 4)
    expect(await run).toMatchObject({ name: 'LegError', kind: 'refused' })
    expect(world.signs()).toBe(0)
  })

  it.each(cases)('reads the balance again after the wait in %s, for the payment that held the address may have spent it', async (_name, make) => {
    const world = await make()
    const run = outcomeOf(world.start(new AbortController().signal))
    await later(30)
    world.drain()
    world.nonces.unhold(KEY, 4)
    expect(await run).toMatchObject({ name: 'LegError', kind: 'refused', reason: expect.stringMatching(/does not hold enough/) })
    expect(world.signs()).toBe(0)
  })

  it.each(cases)('tells when it starts and stops waiting for the hold in %s, so the person reads a wait and not a request for a signature', async (_name, make) => {
    const world = await make()
    const calls: boolean[] = []
    const run = outcomeOf(world.start(new AbortController().signal, (waiting) => { calls.push(waiting) }))
    await later(30)
    expect(calls).toEqual([true])
    world.nonces.unhold(KEY, 4)
    await run
    expect(calls).toEqual([true, false])
  })

  it('reads the allowances of a swap again after the wait, for the payment that held the address may have given them', async () => {
    const r = swapRig()
    const nonces = heldLedger(() => r.world.now)
    const leg = await r.confirm({ from: ethereumAsset('mainnet', 'DAI'), to: ethereumAsset('mainnet', 'USDC'), amount: 1_500_000_000n } satisfies LegRequest, PAYEE)
    r.eth.world.token = leg.leg.input
    const run = r.executor({ nonces }).start(leg, r.signal)
    await later(30)
    r.world.tokenAllowance = 2n ** 255n
    r.world.permit2 = { amount: 2n ** 100n, expiration: BigInt(Math.floor(leg.leg.expiresAt / 1000)) + 3_600n }
    nonces.unhold(KEY, 4)
    expect(await run).toMatchObject({ phase: 'signed' })
    expect(r.eth.world.signs).toBe(1)
  })

  it('prices a swap again after the wait, and refuses one whose price moved past the limit that was confirmed', async () => {
    const r = swapRig()
    const nonces = heldLedger(() => r.world.now)
    const leg = await r.confirm({ from: ETH, to: ethereumAsset('mainnet', 'USDC'), amount: 1_500_000_000n } satisfies LegRequest, PAYEE)
    const run = outcomeOf(r.executor({ nonces }).start(leg, r.signal))
    await later(30)
    r.world.pools = () => 5n * 10n ** 18n
    nonces.unhold(KEY, 4)
    expect(await run).toMatchObject({ name: 'LegError', kind: 'refused', reason: expect.stringMatching(/price has moved/) })
    expect(r.eth.world.signs).toBe(0)
  })
})

describe('the signatures of one swap, or of one leg of an installed facilitator', () => {
  /** The transactions signed, with another payment of the address asked for its turn at the first one. */
  it('are one turn of the ledger, so a payment of the address that asks meanwhile goes after all of them', async () => {
    const r = swapRig()
    const nonces = createNonceLedger(() => r.world.now)
    const events: string[] = []
    let asked = false
    const base = r.ports.sign.ethereum
    r.ports.sign.ethereum = async (transaction, payer, signal) => {
      events.push('sign')
      if (!asked) {
        asked = true
        void nonces.exclusive(KEY, async () => { events.push('other') }) // orivon:floating-ok -- the test awaits the end of the swap and then the queue
      }
      return await base(transaction, payer, signal)
    }
    const leg = await r.confirm({ from: ethereumAsset('mainnet', 'DAI'), to: ethereumAsset('mainnet', 'USDC'), amount: 1_500_000_000n }, PAYEE)
    r.eth.world.token = leg.leg.input
    // The swap holds its address once signed, and the payment that asked meanwhile waits for that hold too: the chain shows the swap in a block.
    const state = await r.executor({ nonces }).start(leg, r.signal)
    nonces.unhold(KEY, state.nonce as number)
    await nonces.exclusive(KEY, async () => undefined)
    expect(events.filter((event) => event === 'sign').length).toBeGreaterThan(1)
    expect(events[events.length - 1]).toBe('other')
  })

  it('are one turn of the ledger in a leg of an installed facilitator whose steps are several', async () => {
    const r = channelRig()
    r.world.from = 'DAI'
    const nonces = createNonceLedger(() => r.world.now)
    const events: string[] = []
    let asked = false
    const base = r.ports.sign.ethereum
    r.ports.sign.ethereum = async (transaction, payer, signal) => {
      events.push('sign')
      if (!asked) {
        asked = true
        void nonces.exclusive(KEY, async () => { events.push('other') }) // orivon:floating-ok -- the test awaits the end of the leg and then the queue
      }
      return await base(transaction, payer, signal)
    }
    const state = await r.executor({ nonces }).start(await r.confirm(PAYEE), r.signal)
    nonces.unhold(KEY, state.nonce as number)
    await nonces.exclusive(KEY, async () => undefined)
    expect(events.filter((event) => event === 'sign').length).toBeGreaterThan(1)
    expect(events[events.length - 1]).toBe('other')
  })
})

describe('a leg the runner ends without a step of its own', () => {
  interface Signed {
    readonly nonces: NonceLedger
    readonly executor: LegExecutor
    readonly state: LegState
    /** The rig of a direct transfer, whose node a test can make time out. */
    readonly plain?: ReturnType<typeof rig>
  }

  async function signedDirect (): Promise<Signed> {
    const plain = rig()
    const nonces = createNonceLedger(() => NOW)
    const executor = createDirectTransferExecutor({ now: () => NOW, monotonic: () => NOW, testNetworks: () => false, receiptsProvable: () => true, portsFor: () => ({ eth: plain.eth.port, btc: plain.btc.port, sign: { ...plain.eth.sign, ...plain.btc.sign } }), nonces })
    return { nonces, executor, plain, state: await executor.start(await plain.confirm(ask(ETH, 10n ** 17n), PAYEE), plain.signal) }
  }

  async function signedSwap (): Promise<Signed> {
    const r = swapRig()
    const nonces = createNonceLedger(() => r.world.now)
    const executor = r.executor({ nonces })
    // A token swap sends and mines its two allowances first: only the swap's own transaction is left unsent.
    const leg = await r.confirm({ from: ethereumAsset('mainnet', 'DAI'), to: ethereumAsset('mainnet', 'USDC'), amount: 1_500_000_000n } satisfies LegRequest, PAYEE)
    r.eth.world.token = leg.leg.input
    return { nonces, executor, state: await executor.start(leg, r.signal) }
  }

  async function signedChannel (): Promise<Signed> {
    const r = channelRig()
    r.world.from = 'DAI'
    const nonces = createNonceLedger(() => r.world.now)
    const executor = r.executor({ nonces })
    return { nonces, executor, state: await executor.start(await r.confirm(PAYEE), r.signal) }
  }

  const signed: ReadonlyArray<readonly [string, () => Promise<Signed>]> = [['a direct transfer', signedDirect], ['a swap on Uniswap', signedSwap], ['a leg of an installed facilitator', signedChannel]]
  const floorOf = async (nonces: NonceLedger): Promise<number> => await nonces.exclusive(KEY, async (floor) => floor)

  it.each(signed)('gives the nonce of %s back when nothing of it reached the network, and only that one', async (_name, make) => {
    const { nonces, executor, state } = await make()
    const nonce = state.nonce as number
    // The leg holds its address: the chain shows it in a block for the floor to be read, and the nonce stays taken.
    nonces.unhold(KEY, nonce)
    expect(await floorOf(nonces)).toBe(nonce + 1)
    executor.release?.(state)
    // The nonces of the sequence's earlier transactions, sent and mined, stay taken: the next payment signs at this one, behind no gap.
    expect(await floorOf(nonces)).toBe(nonce)
  })

  it('gives a nonce back on the chain it was taken on, and only there', async () => {
    const { nonces, executor, state } = await signedDirect()
    const test = `11155111:${ETH_ADDRESS.toLowerCase()}`
    nonces.take(test, 9)
    executor.release?.({ ...state, chainId: 11155111, nonce: 9 })
    expect(await nonces.exclusive(test, async (floor) => floor)).toBe(9)
    nonces.unhold(KEY, state.nonce as number)
    expect(await floorOf(nonces)).toBe((state.nonce as number) + 1)
  })

  it.each(signed)('keeps the nonce of %s once a send was tried or the bytes went out', async (_name, make) => {
    const { nonces, executor, state } = await make()
    const nonce = state.nonce as number
    executor.release?.({ ...state, broadcastAt: NOW })
    executor.release?.({ ...state, phase: 'broadcast' })
    expect(await floorOf(nonces)).toBe(nonce + 1)
  })

  it.each(signed)('keeps the nonce of %s signed before this executor began, for a launch that was cut off may have sent it with its stamp lost', async (_name, make) => {
    const { nonces, executor, state } = await make()
    executor.release?.({ ...state, signedAt: NOW - 1 })
    expect(await floorOf(nonces)).toBe((state.nonce as number) + 1)
  })

  it('keeps the nonce of a direct transfer a step of this launch tried to send, though the state it is let go with carries no stamp', async () => {
    const { nonces, executor, state, plain } = await signedDirect()
    const world = plain as ReturnType<typeof rig>
    world.eth.world.sendError = new PortError('unknown')
    expect((await executor.advance(state, world.signal)).broadcastAt).toBeDefined()
    expect(state.broadcastAt).toBeUndefined()
    executor.release?.(state)
    expect(await floorOf(nonces)).toBe((state.nonce as number) + 1)
  })
})
