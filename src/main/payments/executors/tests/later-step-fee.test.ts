// The network fee of a step that follows one already sent: a rise within the margin the plan keeps for what is paid after funds moved never stops it, one past it is waited out a counted number of times,
// and then the leg ends with the first step recorded. The transactions are built by the wallet package's own functions.
import { describe, expect, it } from 'vitest'
import { withLaterLegMargin } from '../../../../payments/fees.js'
import { readSignedTransaction } from '../../../../../test/support/signed-transactions.js'
import { FeeNotCovered, FeeOutOfBounds, LegError } from '../executor.js'
import { MIN_LEFT_MS, POLL_MS } from '../facilitator-channel.js'
import { FEE_RISEN_WORDS } from '../move-signer.js'
import { LATER_STEP_TRIES, plannedSteps } from '../planned-steps.js'
import { channelRig, quoteFor } from './channel-rig.js'
import type { ChannelRig } from './channel-rig.js'
import { NOW } from './rig.js'

const TIP = 1_000_000_000n
const BASE = 14_000_000_000n
/** What a payment is signed at when the base fee is `percent` of the one the leg began with. */
const feesAt = (percent: bigint): { maxFeePerGas: bigint, maxPriorityFeePerGas: bigint } => ({ maxFeePerGas: BASE * percent / 100n * 2n + TIP, maxPriorityFeePerGas: TIP })
const CAPS = [70_000n, 65_000n] as const
const RESERVE = (CAPS[0] + CAPS[1]) * feesAt(100n).maxFeePerGas

/**
 * A leg of two steps whose address holds exactly what they may cost as it begins. The first costs all it may, and `after` is the fee once it was sent, by how often the leg has waited since.
 */
function rising (after: (waits: number) => bigint | null, quote: Record<string, unknown> = {}): { r: ChannelRig, sleeps: number[], start: (signal?: AbortSignal) => Promise<unknown>, sent: Array<string | undefined> } {
  const r = channelRig()
  r.world.from = 'DAI'
  r.world.quote = () => [quoteFor('DAI', { gas: CAPS.map(Number), ...quote })]
  r.eth.world.fees = feesAt(100n)
  r.eth.world.coin = RESERVE
  const sleeps: number[] = []
  const sent: Array<string | undefined> = []
  const move = (): void => { const percent = after(sleeps.length); r.eth.world.fees = percent === null ? null : feesAt(percent) }
  const send = r.eth.port.send
  r.eth.port.send = async (raw, signal) => {
    const id = await send(raw, signal)
    r.eth.world.coin -= CAPS[0] * feesAt(100n).maxFeePerGas
    move()
    return id
  }
  const executor = r.executor({ sleep: async (ms) => { sleeps.push(ms); r.world.now += ms; move() } })
  return { r, sleeps, sent, start: async (signal = r.signal) => await executor.start({ ...await r.confirm(), sent: (step) => { sent.push(step); return true } }, signal) }
}
const refusal = async (promise: Promise<unknown>): Promise<LegError> => await promise.then(() => { throw new Error('the leg was signed') }, (error: unknown) => error as LegError)

describe('a step after one that was sent', () => {
  it('is signed at once whatever the fee has risen by, up to the margin of the plan, from an address that held just what the leg cost when it began', async () => {
    for (const percent of [100n, 101n, 125n, 150n]) {
      const w = rising(() => percent)
      const state = await w.start() as { readonly signedHex: string, readonly nonce: number }
      expect(state.nonce, String(percent)).toBe(6)
      expect(w.sleeps, String(percent)).toEqual([])
      const read = readSignedTransaction(Uint8Array.from(Buffer.from(state.signedHex, 'hex')))
      const cost = (read?.gas ?? 0n) * (read?.maxFeePerGas ?? 0n)
      expect(cost, 'what is signed is what the address can pay').toBeLessThanOrEqual(w.r.eth.world.coin)
      // It is above the fee of now, with room for the base fee to go on rising.
      expect(read?.maxFeePerGas).toBeGreaterThanOrEqual(BASE * percent / 100n * 5n / 4n + TIP)
    }
  })

  it('is asked for again while the fee is past the margin, and signed once it has fallen, one place after the first', async () => {
    const w = rising((waits) => waits < 3 ? 400n : 110n)
    expect(await w.start()).toMatchObject({ phase: 'signed', nonce: 6 })
    expect(w.sleeps).toEqual([POLL_MS, 2 * POLL_MS, 4 * POLL_MS])
    expect(w.r.eth.world.signs).toBe(2)
  })

  it('ends the leg after five more tries, before it is signed, with the first step on the record and in the network\'s hands', async () => {
    const w = rising(() => 400n)
    expect(await refusal(w.start())).toBeInstanceOf(FeeNotCovered)
    expect(w.sleeps).toHaveLength(LATER_STEP_TRIES)
    expect(LATER_STEP_TRIES).toBe(5)
    expect(w.r.eth.world.signs).toBe(1)
    expect(w.r.eth.world.sent).toHaveLength(1)
    expect(w.sent.at(-1)).toBe('step')
  })

  it('is held to the margin though the address could pay more: the person agreed to the plan, not to any fee', async () => {
    const w = rising(() => 400n)
    w.r.eth.world.coin = 10n ** 18n
    const error = await refusal(w.start())
    expect(error).toBeInstanceOf(FeeOutOfBounds)
    expect(error.reason).toBe(FEE_RISEN_WORDS)
    expect(w.sleeps).toHaveLength(LATER_STEP_TRIES)
    expect(w.r.eth.world.signs).toBe(1)
  })

  it('waits out a fee that cannot be read, which says nothing of the money, and no longer than the quote lasts', async () => {
    const back = rising((waits) => waits < 1 ? null : 100n)
    expect(await back.start()).toMatchObject({ phase: 'signed', nonce: 6 })
    const w = rising(() => null, { expiresAt: NOW + MIN_LEFT_MS + 10_000 })
    expect(await refusal(w.start())).toMatchObject({ problem: 'unreadable' })
    expect(w.sleeps).toEqual([POLL_MS, 2 * POLL_MS, 4 * POLL_MS].slice(0, 3))
    expect(w.r.eth.world.signs).toBe(1)
  })

  it('stops waiting when the payment is dismissed, and signs nothing', async () => {
    const stop = new AbortController()
    const w = rising((waits) => { if (waits === 2) stop.abort(); return 400n })
    await refusal(w.start(stop.signal))
    expect(w.sleeps).toHaveLength(2)
    expect(w.r.eth.world.signs).toBe(1)
  })

  it('is asked for once when it is refused for anything but its fee', async () => {
    const w = rising(() => 100n)
    const send = w.r.eth.port.send
    w.r.eth.port.send = async (raw, signal) => { const id = await send(raw, signal); w.r.eth.world.gas = 5_000_000; return id }
    expect((await refusal(w.start())).kind).toBe('refused')
    expect(w.sleeps).toEqual([])
  })
})

describe('the first step of a leg', () => {
  it('is refused at once when the address does not cover the leg: nothing has moved, so nothing is waited for', async () => {
    const w = rising(() => 100n)
    w.r.eth.world.coin = RESERVE - 1n
    expect(await refusal(w.start())).toBeInstanceOf(FeeNotCovered)
    expect(w.sleeps).toEqual([])
    expect(w.r.eth.world.signs).toBe(0)
    expect(w.sent).toEqual([])
  })

  it('has no most of its own, and each step after it its share of what the leg costs, with the margin', () => {
    const move = { kind: 'call', to: 'contract' } as const
    expect(plannedSteps([move, move, move], [1n, 2n, 3n], 600n)).toEqual([{ move }, { move, most: withLaterLegMargin(200n) }, { move, most: withLaterLegMargin(300n) }])
  })
})
