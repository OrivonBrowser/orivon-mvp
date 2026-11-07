// An allowance the network holds when its THORChain deposit ends unsent holds the paying address on its own, as the allowance of a swap does, and the ended leg's record names it,
// so a launch that finds the leg ended holds the address again.
import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../../../../payments/assets.js'
import { BTC_DESTINATION } from '../../../../payments/facilitators/tests/thorchain-support.js'
import { createDirectTransferExecutor } from '../direct-transfer.js'
import { advanceEthereum } from '../ethereum-transfer.js'
import { settleHold } from '../ethereum-holds.js'
import { createGraces, REFUSAL_GRACE_MS } from '../executor.js'
import { createNonceLedger, GAP_AFTER_MS } from '../nonce-ledger.js'
import { PortError } from '../ports.js'
import type { ThorchainState } from '../thorchain-state.js'
import { earlierStep, heldSteps } from '../../payment-holds.js'
import { storedLeg } from '../../tests/payments-fixture.js'
import { ETH_ADDRESS } from './rig.js'
import { thorRig } from './thorchain-rig.js'

const USDC = ethereumAsset('mainnet', 'USDC')
const SATS = 50_000n
const KEY = `1:${ETH_ADDRESS.toLowerCase()}`

async function endedUnsent () {
  const r = thorRig()
  const nonces = createNonceLedger(() => r.clock.now)
  const executor = r.executor(nonces)
  const state = await executor.start(await r.confirm({ from: USDC, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION), r.signal) as ThorchainState
  const approval = state.swap.approval
  if (approval === undefined) throw new Error('a token deposit with no allowance')
  r.eth.world.known.add(approval.txid)
  r.clock.now += REFUSAL_GRACE_MS + 1
  const ended = await executor.abandon?.(state, r.signal) as ThorchainState
  return { r, nonces, executor, state, approval, ended }
}

describe('a THORChain deposit that ends unsent while the network holds its allowance', () => {
  it('holds the address with the allowance, the deposit\'s own hold gone', async () => {
    const { nonces, state, approval, ended } = await endedUnsent()
    expect(ended.phase).toBe('failed')
    expect(nonces.heldAt(KEY, state.nonce ?? -1)).toBe(false)
    expect(nonces.heldAt(KEY, approval.nonce)).toBe(true)
    expect(nonces.holdOn(approval.txid)).toEqual({})
  })

  it('lets the address go once the chain shows the allowance in a block', async () => {
    const { r, nonces, approval } = await endedUnsent()
    r.eth.world.count = approval.nonce + 1
    expect(await nonces.exclusive(KEY, async (floor) => floor)).toBe(approval.nonce + 1)
    expect(nonces.heldAt(KEY, approval.nonce)).toBe(false)
  })

  it('is named by the ended leg\'s record, which reads as a transaction no block has shown while the ledger holds it', async () => {
    const { nonces, approval, ended, state } = await endedUnsent()
    const stored = storedLeg({ state: 'failed', held: ended, stop: 'check-failed' })
    expect(earlierStep(stored)).toEqual({ chainId: 1, from: ETH_ADDRESS, nonce: approval.nonce, txid: approval.txid, sentAt: state.signedAt })
    expect(heldSteps({ id: 'a1b2c3d4e5f60718', payer: 'https://shop.eth', unit: { symbol: 'USD', decimals: 2 }, amount: '1', waived: [], createdAt: 0, legs: [stored] }, nonces)).toHaveLength(1)
  })

  it('is named by no record when the deposit ended with the allowance unknown to the network', async () => {
    const r = thorRig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm({ from: USDC, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION), r.signal) as ThorchainState
    r.clock.now += REFUSAL_GRACE_MS + 1
    const ended = await executor.abandon?.(state, r.signal) as ThorchainState
    expect(ended.phase).toBe('failed')
    expect(earlierStep(storedLeg({ state: 'failed', held: ended, stop: 'check-failed' }))).toBeUndefined()
  })

  it('holds the address again at a launch, from the record alone, through the direct transfer\'s executor', async () => {
    const { r, approval, ended, state } = await endedUnsent()
    const fresh = createNonceLedger(() => r.clock.now)
    const direct = createDirectTransferExecutor({ now: () => r.clock.now, monotonic: () => r.clock.now, testNetworks: () => false, receiptsProvable: () => true, portsFor: () => ({ eth: r.ports.eth, btc: r.ports.btc, sign: r.ports.sign }), nonces: fresh })
    const step = earlierStep(storedLeg({ state: 'failed', held: JSON.parse(JSON.stringify(ended)) as ThorchainState, stop: 'check-failed' }))
    expect(step).toBeDefined()
    if (step !== undefined) direct.adoptStep?.(step, state.payer)
    expect(fresh.holdOn(approval.txid)).toEqual({})
    expect(fresh.heldAt(KEY, approval.nonce)).toBe(true)
  })
})

describe('a THORChain deposit the network drops', () => {
  /** A token deposit sent, then refused by the network that no longer lists it, long after its last send; `allowanceKnown` says whether the network still lists the allowance. */
  async function droppedAfterSend (allowanceKnown: boolean) {
    const r = thorRig()
    const nonces = createNonceLedger(() => r.clock.now)
    const executor = r.executor(nonces)
    const state = await executor.start(await r.confirm({ from: USDC, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION), r.signal) as ThorchainState
    const approval = state.swap.approval
    if (approval === undefined) throw new Error('a token deposit with no allowance')
    const sent = await executor.advance(state, r.signal)
    expect(sent).toMatchObject({ phase: 'broadcast' })
    if (allowanceKnown) r.eth.world.known.add(approval.txid)
    r.eth.world.sendError = new PortError('rejected')
    r.clock.now += GAP_AFTER_MS + REFUSAL_GRACE_MS
    const ended = await executor.advance(sent, r.signal)
    const next = await nonces.exclusive(KEY, async (floor) => nonces.free(KEY, Math.max(r.eth.world.count, floor)))
    return { approval, state, ended, next }
  }

  /**
   * A token deposit that never left: signed in this launch, and the network refuses its bytes when they are first sent, after the grace of signing. The step is `advanceEthereum`'s own,
   * since the deposit's driver ends a signed deposit at its expiry, which falls with that grace, before it gets here.
   */
  async function droppedUnsent (allowanceKnown: boolean) {
    const r = thorRig()
    const nonces = createNonceLedger(() => r.clock.now)
    const state = await r.executor(nonces).start(await r.confirm({ from: USDC, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION), r.signal) as ThorchainState
    const approval = state.swap.approval
    if (approval === undefined) throw new Error('a token deposit with no allowance')
    if (allowanceKnown) r.eth.world.known.add(approval.txid)
    r.eth.world.sendError = new PortError('rejected')
    const graces = createGraces(() => r.clock.now, () => r.clock.now)
    r.clock.now += REFUSAL_GRACE_MS + 1
    const ended = await advanceEthereum({ now: () => r.clock.now, graces, testNetworks: () => false, receiptsProvable: () => true, eth: r.ports.eth, sign: r.ports.sign, nonces }, state, r.signal)
    settleHold(nonces, ended, r.clock.now)
    const next = await nonces.exclusive(KEY, async (floor) => nonces.free(KEY, Math.max(r.eth.world.count, floor)))
    return { r, approval, state, ended, next }
  }

  it('keeps the nonce of an allowance no node lists when the deposit was sent, so the next payment signs at the deposit\'s number and only one of the two can be mined', async () => {
    const { approval, state, ended, next } = await droppedAfterSend(false)
    expect(ended).toMatchObject({ phase: 'failed', failure: 'the network dropped the payment' })
    expect([approval.nonce, state.nonce]).toEqual([5, 6])
    expect(next).toBe(state.nonce)
  })

  it('keeps the nonce of an allowance that the network still lists when the deposit was sent', async () => {
    const { ended, state, next } = await droppedAfterSend(true)
    expect(ended).toMatchObject({ phase: 'failed' })
    expect(next).toBe(state.nonce)
  })

  it('gives back the allowance\'s nonce with its own when the deposit was never sent and no node lists the allowance, so the next payment signs at the allowance\'s number and leaves no gap', async () => {
    const { r, approval, state, ended, next } = await droppedUnsent(false)
    expect(ended).toMatchObject({ phase: 'failed', failure: 'the network did not accept the payment' })
    expect(r.eth.world.sent).toHaveLength(0)
    expect([approval.nonce, state.nonce]).toEqual([5, 6])
    expect(next).toBe(approval.nonce)
  })

  it('keeps the nonce of an allowance that the network lists when the deposit was never sent', async () => {
    const { ended, state, next } = await droppedUnsent(true)
    expect(ended).toMatchObject({ phase: 'failed', failure: 'the network did not accept the payment' })
    expect(next).toBe(state.nonce)
  })
})
