// A relaunch between two legs, inside the later leg's quote: the facilitator remembers nothing of that quote, and what it offers now is priced at the network fee and the rate
// of now. The first leg has moved the person's funds, so the later one is quoted again and goes on at once, held to what the payee is owed and to what the first leg delivered.
import { describe, expect, it } from 'vitest'
import { TRANSFER_ID, transferFacilitator } from '../../../packages/wallet/transfer/tests/transfer-facilitator.js'
import { ethereumAsset } from '../../../payments/assets.js'
import { checkQuotedLeg } from '../../../payments/check-quote.js'
import type { Facilitator } from '../../../payments/facilitator.js'
import type { Leg, LegRequest } from '../../../payments/types.js'
import { channelRig, ETH_INPUT, OUTPUT, quoteFor, preparedFor, ROW } from '../executors/tests/channel-rig.js'
import { channelRig, ETH_INPUT, OUTPUT, preparedFor, quoteFor, ROW } from '../executors/tests/channel-rig.js'
import { closes, fakeExecutor, legOf, NOW, PAYEE, planOf } from './payments-fixture.js'
import { rig } from './runner-rig.js'

const GWEI = 10n ** 9n
const ETH = ethereumAsset('mainnet', 'ETH')
const USDC = ethereumAsset('mainnet', 'USDC')

/** The wallet's plain transfer as one launch of the browser has it, with the network at `gwei` per gas. */
const transferAt = (gwei: bigint, chain: () => Promise<number | null> = async () => 1): Facilitator => transferFacilitator({ now: () => NOW, testNetworks: () => false, receiptsProvable: () => true, ethereumChain: chain, ethereumFees: async () => ({ maxFeePerGas: gwei * GWEI, maxPriorityFeePerGas: GWEI }), bitcoinFeeRate: async () => null })

async function quotedBy (facilitator: Facilitator, request: LegRequest): Promise<Leg> {
  const checked = checkQuotedLeg((await facilitator.quote(request))[0], request, facilitator, NOW, { maxQuoteLifetimeMs: 300_000 })
  if (!('leg' in checked)) throw new Error(`the quote was dropped: ${checked.drop}`)
  return checked.leg
}

/** The folder of a payment whose first leg is done and delivered `delivered`, and whose second was asked and is not signed. */
async function stoppedBetween (first: Leg, later: Leg, facilitator: Facilitator, delivered: bigint): Promise<string> {
  const launch = rig({ executors: [fakeExecutor('fake', { delivered: delivered.toString() }), fakeExecutor(later.facilitator, { start: closes })], facilitator: facilitator as never })
  launch.runner.begin(planOf([first, later]))
  await launch.runner.settled()
  expect(JSON.parse(launch.file()).payments[0].legs.map((leg: { state: string }) => leg.state)).toEqual(['done', 'awaiting-signature'])
  launch.runner.stop()
  return launch.dir
}

/** The next launch: what it asked to be signed, how many times it had waited before it asked, and what it keeps. */
async function relaunched (dir: string, id: string, facilitator: Facilitator, onWait: (waits: number) => void = () => {}) {
  let waits = 0
  let waited = -1
  const executor = fakeExecutor(id, { start: () => { waited = waits } })
  const launch = rig({ dir, executors: [fakeExecutor(), executor], facilitator: facilitator as never, delay: async () => { waits += 1; onWait(waits); await Promise.resolve() } })
  launch.runner.resume()
  await launch.runner.settled()
  return { executor, waited, view: launch.runner.view().items, problems: launch.runner.problems() }
}

describe('a later leg after a relaunch inside its quote', () => {
  it.each([['fell', 5n], ['rose', 60n]])('is paid at once when it is a plain transfer and the network fee %s since', async (_word, gwei) => {
    const before = transferAt(30n)
    const later = await quotedBy(before, { from: USDC, to: USDC, amount: 25_000_000n })
    const dir = await stoppedBetween(legOf(false), later, before, 25_000_000n)
    const after = await relaunched(dir, TRANSFER_ID, transferAt(gwei))
    expect(after.executor.started.map(({ leg, destination }) => [leg.input, leg.output, destination])).toEqual([[25_000_000n, 25_000_000n, PAYEE]])
    expect(after.waited).toBe(0)
    expect(after.view).toEqual([])
    expect(after.problems).toEqual([])
  })

  it('waits for a node that is not up yet at the launch, and pays once it answers', async () => {
    const before = transferAt(30n)
    const later = await quotedBy(before, { from: USDC, to: USDC, amount: 25_000_000n })
    const dir = await stoppedBetween(legOf(false), later, before, 25_000_000n)
    let up = false
    const starting = transferAt(5n, async () => up ? 1 : null)
    const after = await relaunched(dir, TRANSFER_ID, starting, (waits) => { up = waits === 2 })
    expect(after.waited).toBe(2)
    expect(after.executor.started).toHaveLength(1)
    expect(after.view).toEqual([])
  })

  /** A swap of Ether as the later leg, quoted in one launch; the next launch's facilitator asks `input` for the same output. */
  async function swapAfter (input: bigint, delivered: bigint) {
    const before = channelRig()
    const later = await quotedBy(before.facilitator, before.request())
    const dir = await stoppedBetween(legOf(false, 'fake', { to: ETH, output: ETH_INPUT }), later, before.facilitator, delivered)
    const next = channelRig()
    next.world.quote = () => [quoteFor('ETH', { input: input.toString() })]
    next.world.prepare = () => preparedFor('ETH', { input: input.toString() })
    return await relaunched(dir, ROW.id, next.facilitator)
  }

  it('is paid at once at the price of now when it is a swap whose rate moved, as long as the first leg delivered enough', async () => {
    const after = await swapAfter(ETH_INPUT + 7n, ETH_INPUT + 7n)
    expect(after.executor.started.map(({ leg, prepared }) => [leg.input, prepared.input, leg.output])).toEqual([[ETH_INPUT + 7n, ETH_INPUT + 7n, OUTPUT]])
    expect(after.waited).toBe(0)
    expect(after.view).toEqual([])
  })

  it('is not signed when the price of now takes more than the first leg delivered', async () => {
    const after = await swapAfter(ETH_INPUT + 7n, ETH_INPUT + 6n)
    expect(after.executor.started).toEqual([])
    expect(after.problems).toMatchObject([{ reason: 'delivered-less' }])
  })
})
