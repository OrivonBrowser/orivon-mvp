// What a later leg paid from coins may cost the network: the fee the plan read with the margin of a later leg, fixed when the person confirmed. The quote of the leg may end and be asked for again
// at the fee of now, more than once, and that moves no bound; past it the leg waits for the person, whoever made the fee rise.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../../../payments/assets.js'
import { checkQuotedLeg } from '../../../payments/check-quote.js'
import type { Facilitator } from '../../../payments/facilitator.js'
import { withLaterLegMargin } from '../../../payments/fees.js'
import type { Leg } from '../../../payments/types.js'
import { ROW } from '../executors/tests/channel-rig.js'
import { FeeOutOfBounds } from '../executors/executor.js'
import { FEE_RISEN_WORDS } from '../executors/move-signer.js'
import { createChannelFacilitator, createChannelMemory } from '../facilitator-channel.js'
import { IN_PROGRESS_FILE } from '../in-progress-store.js'
import { closes, fakeExecutor, heldOf, legOf, NOW, planOf } from './payments-fixture.js'
import type { Fake } from './payments-fixture.js'
import { pricesOver } from './prices.js'
import { rig } from './runner-rig.js'

const INPUT = 100_000n
const OUTPUT = 25_000_000n
const VAULT = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
const MINUTE = 60_000
/** 200 virtual bytes for the payment and 51 for the output of a memo of the 40 bytes the quote allows. */
const costAt = (rate: number): bigint => 251n * BigInt(rate)
const MOST = withLaterLegMargin(costAt(10))

/** The world a vault sells dollars for Bitcoin in: the clock and the rate of the network. */
interface World { now: number, rate: number }

function vault (world: World): Facilitator {
  const wire = { from: { standard: 'BTC_0_1', asset: 'BTC' }, to: { standard: 'ETH_0_1', asset: 'USDC' } }
  const fee = { asset: wire.from, amount: '500' }
  const quoted = () => ({ ...wire, mechanism: 'swap', input: INPUT.toString(), output: OUTPUT.toString(), fee, expiresAt: world.now + MINUTE, duration: { expected: 600, worst: 7_200 }, custody: 'network', whoCanStop: ['network'], ifItFails: 'The vault sends it back.', contracts: [], steps: 1, shape: 'deposit', memoBytes: 40 })
  return createChannelFacilitator({
    entry: () => ({ ...ROW, declaration: { id: 'testswap', name: 'Test Swap', type: 'payment', legs: ['swap:BTC>USDC'] } }),
    call: async (fn) => fn === 'quote' ? { legs: [quoted()] } : { input: INPUT.toString(), output: OUTPUT.toString(), fee, target: VAULT, steps: [{ kind: 'deposit', to: VAULT, amount: INPUT.toString(), memo: '=:ETH.USDC:0xabc' }] },
    memory: createChannelMemory(() => world.now),
    now: () => world.now,
    strike: () => {},
    price: pricesOver({ bitcoinFeeRate: async () => world.rate })('https://shop.eth')
  })
}

/** Signs a leg at the rate of now unless that is past the most it was handed, as the signer of coins does. */
const signsWithin = (world: World): Fake => fakeExecutor(ROW.id, { start: ({ most }) => { if (most !== undefined && costAt(world.rate) > most) throw new FeeOutOfBounds('too-high', FEE_RISEN_WORDS) }, held: () => heldOf({ executor: ROW.id }) })

async function planned (world: World, facilitator: Facilitator): Promise<Leg> {
  const request = { from: BITCOIN_ASSET, to: ethereumAsset('mainnet', 'USDC'), amount: OUTPUT }
  const checked = checkQuotedLeg((await facilitator.quote(request))[0], request, facilitator, world.now, { maxQuoteLifetimeMs: 300_000 })
  if (!('leg' in checked)) throw new Error(`the quote was dropped: ${checked.drop}`)
  return checked.leg
}

/** A payment planned at 10 satoshis per virtual byte whose first leg took an hour, over which the network rose to `rate`. */
async function begunAt (rate: number) {
  const world: World = { now: NOW, rate: 10 }
  const facilitator = vault(world)
  const later = await planned(world, facilitator)
  const executor = signsWithin(world)
  const ctx = rig({ executors: [fakeExecutor('fake', { delivered: INPUT.toString(), start: () => { pass(60); world.rate = rate } }), executor], facilitator: facilitator as never })
  const pass = (minutes: number): void => { world.now += minutes * MINUTE; ctx.clock.at = world.now }
  const begun = ctx.runner.begin(planOf([legOf(false, 'fake', { to: BITCOIN_ASSET, output: INPUT }), later]))
  await ctx.runner.settled()
  const again = async (): Promise<void> => { expect(ctx.runner.askAgain(ctx.runner.view().items[0]?.id as string)).toBe(true); await ctx.runner.settled() }
  return { world, ctx, executor, begun, pass, again }
}

describe('what a later leg paid from coins may cost the network', () => {
  it('waits for the person when the whole network rose past the margin of the plan, and is paid once it has fallen back', async () => {
    const { world, ctx, executor, begun, pass, again } = await begunAt(200)
    expect(executor.started.map(({ most }) => most)).toEqual([MOST])
    expect(ctx.runner.view().items[0]).toMatchObject({ status: 'waiting', actions: ['ask-again'], ifItStops: 'What the earlier steps delivered is in your own wallet.' })
    expect(ctx.runner.view().items[0]?.now).toMatch(/the network asks a fee, paid in Bitcoin, above what Orivon pays or this payment was planned with/)
    pass(30)
    await again()
    expect(executor.started.map(({ most }) => most), 'a quote taken again at the fee of now moves no bound').toEqual([MOST, MOST])
    pass(30)
    world.rate = 15
    await again()
    expect(begun.ok && await begun.outcome).toBe('paid')
  })

  it('goes on at a rise inside the margin, and no first leg is bounded so', async () => {
    const { ctx, executor, begun } = await begunAt(15)
    expect(begun.ok && await begun.outcome).toBe('paid')
    expect(executor.started.map(({ most }) => most)).toEqual([MOST])
    expect(ctx.executors[0]?.started.map(({ most }) => most)).toEqual([undefined])
  })

  /** What the leg may cost at the launch after one that stopped at 14 satoshis per virtual byte with its signature asked; `drop` takes the bound out of the file. */
  async function nextLaunch (drop: boolean): Promise<bigint | undefined> {
    const world: World = { now: NOW, rate: 14 }
    const facilitator = vault({ now: NOW, rate: 10 })
    const later = await planned({ now: NOW, rate: 10 }, facilitator)
    const first = rig({ executors: [fakeExecutor('fake', { delivered: INPUT.toString() }), fakeExecutor(ROW.id, { start: closes })], facilitator: facilitator as never })
    first.runner.begin(planOf([legOf(false, 'fake', { to: BITCOIN_ASSET, output: INPUT }), later]))
    await first.runner.settled()
    first.runner.stop()
    if (drop) {
      const written = JSON.parse(first.file()) as { payments: { legs: Record<string, unknown>[] }[] }
      for (const leg of written.payments[0]?.legs ?? []) delete leg['most']
      writeFileSync(join(first.dir, IN_PROGRESS_FILE), JSON.stringify(written))
    }
    const executor = signsWithin(world)
    const second = rig({ dir: first.dir, executors: [fakeExecutor(), executor], facilitator: vault(world) as never })
    second.runner.resume()
    await second.runner.settled()
    return executor.started[0]?.most
  }

  it('is kept over a relaunch, and a record of an earlier version is held to the margin above the fee it was priced at', async () => {
    expect(await nextLaunch(false)).toBe(MOST)
    expect(await nextLaunch(true)).toBe(MOST)
  })
})
