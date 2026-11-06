// What a payment does when it is begun from an address another payment holds signed and unsent: it waits in the nonce ledger, and after the wait it checks
// again what could have changed (the quote's time, the balance), and the signature sequences of a swap and of an installed facilitator are one turn of the
// ledger so a hold cannot be put between their transactions.
import { describe, expect, it } from 'vitest'
import { ethereumAsset } from '../../../../payments/assets.js'
import type { LegRequest } from '../../../../payments/types.js'
import { createDirectTransferExecutor } from '../direct-transfer.js'
import { LegError } from '../executor.js'
import type { ConfirmedLeg, LegExecutor } from '../executor.js'
import { createNonceLedger } from '../nonce-ledger.js'
import type { NonceLedger } from '../nonce-ledger.js'
import { ask, ETH_ADDRESS, NOW, PAYEE, rig } from './rig.js'
import { channelRig } from './channel-rig.js'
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
  readonly start: (signal: AbortSignal) => Promise<unknown>
  readonly signs: () => number
  /** Moves the world past the end of the quote (a leg with none stays as it is). */
  readonly lapse: () => void
}

async function direct (): Promise<Case & { drain: () => void }> {
  const plain = rig()
  const clock = { now: NOW }
  const nonces = heldLedger(() => clock.now)
  const executor = createDirectTransferExecutor({ now: () => clock.now, monotonic: () => clock.now, testNetworks: () => false, receiptsProvable: () => true, portsFor: () => ({ eth: plain.eth.port, btc: plain.btc.port, sign: { ...plain.eth.sign, ...plain.btc.sign } }), nonces })
  const leg = await plain.confirm(ask(ETH, 10n ** 17n), PAYEE)
  return { nonces, start: async (signal) => await executor.start(leg, signal), signs: () => plain.eth.world.signs, lapse: () => {}, drain: () => { plain.eth.world.coin = 0n } }
}

async function swap (): Promise<Case> {
  const r = swapRig()
  const nonces = heldLedger(() => r.world.now)
  const executor: LegExecutor = r.executor({ nonces })
  const leg = await r.confirm({ from: ETH, to: ethereumAsset('mainnet', 'USDC'), amount: 1_500_000_000n } satisfies LegRequest, PAYEE)
  return { nonces, start: async (signal) => await executor.start(leg, signal), signs: () => r.eth.world.signs, lapse: () => { r.world.now = leg.leg.expiresAt } }
}

async function channel (): Promise<Case> {
  const r = channelRig()
  const nonces = heldLedger(() => r.world.now)
  const executor: LegExecutor = r.executor({ nonces })
  const leg: ConfirmedLeg = await r.confirm(PAYEE)
  return { nonces, start: async (signal) => await executor.start(leg, signal), signs: () => r.eth.world.signs, lapse: () => { r.world.now = leg.leg.expiresAt } }
}

const cases: ReadonlyArray<readonly [string, () => Promise<Case>]> = [['a direct transfer', direct], ['a swap on Uniswap', swap], ['a leg of an installed facilitator', channel]]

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

  it('reads the balance again after the wait in a direct transfer, for the payment that held the address may have spent it', async () => {
    const world = await direct()
    const run = outcomeOf(world.start(new AbortController().signal))
    await later(30)
    world.drain()
    world.nonces.unhold(KEY, 4)
    expect(await run).toBeInstanceOf(LegError)
    expect(world.signs()).toBe(0)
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
    await r.executor({ nonces }).start(leg, r.signal)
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
    await r.executor({ nonces }).start(await r.confirm(PAYEE), r.signal)
    await nonces.exclusive(KEY, async () => undefined)
    expect(events.filter((event) => event === 'sign').length).toBeGreaterThan(1)
    expect(events[events.length - 1]).toBe('other')
  })
})
