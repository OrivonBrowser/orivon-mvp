// Every Ethereum leg holds its paying address from its signature until a block shows it: a direct transfer of Ether or of a token, a swap on Uniswap and a leg of
// an installed facilitator, as a THORChain deposit does. A payment begun from the address meanwhile waits, so a nonce is never taken behind an unsent one (a
// gap that strands every later payment) and a balance is never read that a payment sent and not mined has still to take (a transfer the chain mines as a revert).
import { describe, expect, it } from 'vitest'
import { ethereumAsset } from '../../../../payments/assets.js'
import { createDirectTransferExecutor } from '../direct-transfer.js'
import { REFUSAL_GRACE_MS } from '../executor.js'
import type { LegExecutor, LegState } from '../executor.js'
import { createNonceLedger } from '../nonce-ledger.js'
import type { NonceLedger } from '../nonce-ledger.js'
import { PortError } from '../ports.js'
import { HOLD_STEP_MARGIN_MS } from '../ethereum-holds.js'
import { channelRig } from './channel-rig.js'
import type { EthWorld } from './rig.js'
import { ask, ETH_ADDRESS, NOW, PAYEE, receiptOf, rig } from './rig.js'
import { swapRig } from './uniswap-rig.js'

const KEY = `1:${ETH_ADDRESS.toLowerCase()}`
const ETH = ethereumAsset('mainnet', 'ETH')
const USDC = ethereumAsset('mainnet', 'USDC')
const later = async (ms: number): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, ms)) }
const HELD_FOR_MS = REFUSAL_GRACE_MS + HOLD_STEP_MARGIN_MS

/** Whether the ledger would make a payment from the rig's address wait: asked, and cancelled once it had no answer. */
async function isHeld (nonces: NonceLedger): Promise<boolean> {
  const cancel = new AbortController()
  const outcome = nonces.exclusive(KEY, async () => false, cancel.signal).catch(() => true)
  await later(5)
  cancel.abort()
  return await outcome
}

interface World {
  readonly nonces: NonceLedger
  readonly executor: LegExecutor
  readonly signal: AbortSignal
  /** Begins a payment from the rig's address; resolves with the leg signed. */
  readonly pay: (signal?: AbortSignal) => Promise<LegState>
  readonly signs: () => number
  readonly eth: { readonly world: EthWorld }
  /** Sets the clock the executors and the ledger read. */
  readonly setNow: (ms: number) => void
  /** The chain shows the leg in a block. */
  readonly mine: (state: LegState) => void
  /** What the next launch has: an executor and a ledger of its own over the same chain. */
  readonly restart: () => { readonly executor: LegExecutor, readonly nonces: NonceLedger, readonly pay: World['pay'] }
}

function minedBy (eth: { readonly world: EthWorld }) {
  return (state: LegState): void => {
    eth.world.count = Math.max(eth.world.count, (state.nonce ?? 0) + 1)
    const moved = state.expected.kind === 'token' ? { token: state.expected.token ?? '', to: state.expected.to, amount: BigInt(state.expected.amount) } : undefined
    eth.world.receipts.set(state.txid, { receipt: receiptOf(state.txid, 1, moved), verified: true })
  }
}

function direct (asset: typeof ETH, amount: bigint): () => Promise<World> {
  return async () => {
    const plain = rig()
    const make = (nonces: NonceLedger): LegExecutor => createDirectTransferExecutor({ now: () => plain.clock.now, monotonic: () => plain.clock.now, testNetworks: () => false, receiptsProvable: () => true, portsFor: () => ({ eth: plain.eth.port, btc: plain.btc.port, sign: { ...plain.eth.sign, ...plain.btc.sign } }), nonces })
    const nonces = createNonceLedger(() => plain.clock.now)
    const executor = make(nonces)
    return {
      nonces, executor, signal: plain.signal, eth: plain.eth, mine: minedBy(plain.eth),
      pay: async (signal) => await executor.start(await plain.confirm(ask(asset, amount), PAYEE), signal ?? plain.signal),
      signs: () => plain.eth.world.signs,
      setNow: (ms) => { plain.clock.now = ms },
      restart: () => {
        const fresh = createNonceLedger(() => plain.clock.now)
        const next = make(fresh)
        return { executor: next, nonces: fresh, pay: async (signal) => await next.start(await plain.confirm(ask(asset, amount), PAYEE), signal ?? plain.signal) }
      }
    }
  }
}

async function swap (): Promise<World> {
  const r = swapRig()
  r.world.mine = false
  const nonces = createNonceLedger(() => r.world.now)
  const executor = r.executor({ nonces })
  return {
    nonces, executor, signal: r.signal, eth: r.eth, mine: minedBy(r.eth),
    pay: async (signal) => await executor.start(await r.confirm({ from: ETH, to: USDC, amount: 1_500_000_000n }, PAYEE), signal ?? r.signal),
    signs: () => r.eth.world.signs,
    setNow: (ms) => { r.world.now = ms },
    restart: () => {
      const fresh = createNonceLedger(() => r.world.now)
      const next = r.executor({ nonces: fresh })
      return { executor: next, nonces: fresh, pay: async (signal) => await next.start(await r.confirm({ from: ETH, to: USDC, amount: 1_500_000_000n }, PAYEE), signal ?? r.signal) }
    }
  }
}

async function channel (): Promise<World> {
  const r = channelRig()
  r.world.mine = false
  const nonces = createNonceLedger(() => r.world.now)
  const executor = r.executor({ nonces })
  return {
    nonces, executor, signal: r.signal, eth: r.eth, mine: minedBy(r.eth),
    pay: async (signal) => await executor.start(await r.confirm(PAYEE), signal ?? r.signal),
    signs: () => r.eth.world.signs,
    setNow: (ms) => { r.world.now = ms },
    restart: () => {
      const fresh = createNonceLedger(() => r.world.now)
      const next = r.executor({ nonces: fresh })
      return { executor: next, nonces: fresh, pay: async (signal) => await next.start(await r.confirm(PAYEE), signal ?? r.signal) }
    }
  }
}

const cases: ReadonlyArray<readonly [string, () => Promise<World>]> = [
  ['a direct transfer of Ether', direct(ETH, 10n ** 17n)],
  ['a direct transfer of a token', direct(USDC, 1_000_000n)],
  ['a swap on Uniswap', swap],
  ['a leg of an installed facilitator', channel]
]

describe('an Ethereum leg that is signed', () => {
  it.each(cases)('holds its address in %s until a block shows it, and the payment begun meanwhile signs the next nonce after it', async (_name, make) => {
    const world = await make()
    const first = await world.pay()
    expect(await isHeld(world.nonces)).toBe(true)
    const second = world.pay()
    await later(30)
    expect(world.signs()).toBe(1)
    world.mine(first)
    await world.executor.advance(first, world.signal)
    expect(await second).toMatchObject({ phase: 'signed', nonce: (first.nonce ?? 0) + 1 })
  })

  it.each(cases)('signs three payments of one address one after the other in %s, each only once the one before is in a block, so no nonce is left behind a gap', async (_name, make) => {
    const world = await make()
    const first = await world.pay()
    const second = world.pay()
    const third = world.pay()
    await later(30)
    expect(world.signs()).toBe(1)
    world.mine(first)
    await world.executor.advance(first, world.signal)
    const next = await second
    await later(30)
    expect(world.signs()).toBe(2)
    world.mine(next)
    await world.executor.advance(next, world.signal)
    expect([first.nonce, next.nonce, (await third).nonce]).toEqual([5, 6, 7])
  })

  it.each(cases)('holds the address through the steps that find it sent and not in a block in %s, and lets it go at the block', async (_name, make) => {
    const world = await make()
    const state = await world.pay()
    const sent = await world.executor.advance(state, world.signal)
    expect(sent.phase).toBe('broadcast')
    expect(await isHeld(world.nonces)).toBe(true)
    world.mine(sent)
    expect(['done', 'confirming']).toContain((await world.executor.advance(sent, world.signal)).phase)
    expect(await isHeld(world.nonces)).toBe(false)
  })

  it.each(cases)('hands the nonce back and lets the address go when the runner ends %s with no step of its own, so the payment waiting signs it', async (_name, make) => {
    const world = await make()
    const state = await world.pay()
    const second = world.pay()
    await later(30)
    expect(world.signs()).toBe(1)
    world.executor.release?.(state)
    expect(await second).toMatchObject({ phase: 'signed', nonce: state.nonce })
  })

  it.each(cases)('is given again by a step that leaves %s unsent because the node cannot be reached, and runs out a grace and a margin after the last step', async (_name, make) => {
    const world = await make()
    const state = await world.pay()
    world.eth.world.sendError = new PortError('unavailable')
    world.setNow(NOW + 10 * 60_000)
    expect(await world.executor.advance(state, world.signal)).toMatchObject({ phase: 'signed' })
    world.setNow(NOW + 10 * 60_000 + HELD_FOR_MS - 1)
    expect(await isHeld(world.nonces)).toBe(true)
    world.setNow(NOW + 10 * 60_000 + HELD_FOR_MS)
    expect(await isHeld(world.nonces)).toBe(false)
  })

  it.each(cases)('lets the address go when the network drops %s, and the nonce goes back', async (_name, make) => {
    const world = await make()
    const state = await world.pay()
    world.eth.world.sendError = new PortError('rejected')
    world.setNow(NOW + REFUSAL_GRACE_MS + 1)
    expect(await world.executor.advance(state, world.signal)).toMatchObject({ phase: 'failed' })
    expect(await isHeld(world.nonces)).toBe(false)
    expect(await world.nonces.exclusive(KEY, async (floor) => floor)).toBe(state.nonce)
  })

  it.each(cases)('lets the address go when %s is given up before it was sent, and the nonce goes back', async (_name, make) => {
    const world = await make()
    const state = await world.pay()
    world.setNow(NOW + REFUSAL_GRACE_MS + 1)
    expect(await world.executor.abandon?.(state, world.signal)).toMatchObject({ phase: 'failed' })
    expect(await isHeld(world.nonces)).toBe(false)
    expect(await world.nonces.exclusive(KEY, async (floor) => floor)).toBe(state.nonce)
  })
})

describe('an Ethereum leg that is taken up at the next launch', () => {
  it.each(cases)('holds the address again for %s that is signed or sent and not in a block, and lets it go at the block', async (_name, make) => {
    const world = await make()
    const state = await world.pay()
    const restarted = world.restart()
    expect(await isHeld(restarted.nonces)).toBe(false)
    restarted.executor.adopt(state)
    expect(await isHeld(restarted.nonces)).toBe(true)
    world.mine(state)
    await restarted.executor.advance(state, world.signal)
    expect(await isHeld(restarted.nonces)).toBe(false)
  })

  it.each(cases)('does not hold the address for %s that is already in a block', async (_name, make) => {
    const world = await make()
    const state = await world.pay()
    const restarted = world.restart()
    restarted.executor.adopt({ ...state, phase: 'confirming' })
    restarted.executor.adopt({ ...state, phase: 'done' })
    expect(await isHeld(restarted.nonces)).toBe(false)
  })

  it.each(cases)('holds the address for %s only a grace and a margin when no step comes after the launch', async (_name, make) => {
    const world = await make()
    const state = await world.pay()
    const restarted = world.restart()
    restarted.executor.adopt(state)
    world.setNow(NOW + HELD_FOR_MS - 1)
    expect(await isHeld(restarted.nonces)).toBe(true)
    world.setNow(NOW + HELD_FOR_MS)
    expect(await isHeld(restarted.nonces)).toBe(false)
  })

  it.each(cases)('makes a payment of the new launch wait behind %s that was sent before the quit and is not in a block, and sign the nonce after it', async (_name, make) => {
    const world = await make()
    const sent = await world.executor.advance(await world.pay(), world.signal)
    const next = world.restart()
    next.executor.adopt(sent)
    const second = next.pay()
    await later(30)
    expect(world.signs()).toBe(1)
    world.mine(sent)
    await next.executor.advance(sent, world.signal)
    expect(await second).toMatchObject({ phase: 'signed', nonce: (sent.nonce ?? 0) + 1 })
  })
})
