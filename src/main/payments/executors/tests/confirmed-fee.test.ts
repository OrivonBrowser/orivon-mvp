// A later leg paid by calls is held to the most the person confirmed: all its calls together, at the fee of the moment each is signed. The legs are quoted and priced by the real reader of quotes.
import { describe, expect, it, vi } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../../../../payments/assets.js'
import { checkQuotedLeg } from '../../../../payments/check-quote.js'
import { transferLeg } from '../../../../payments/facilitators/transfer.js'
import { withLaterLegMargin } from '../../../../payments/fees.js'
import type { Leg } from '../../../../payments/types.js'
import { readSignedTransaction } from '../../../../../test/support/signed-transactions.js'
import { confirmedPayment, storedPaymentOf } from '../../confirmed-payment.js'
import { legOf } from '../../tests/payments-fixture.js'
import { FeeNotCovered, FeeOutOfBounds } from '../executor.js'
import type { ConfirmedLeg, LegError } from '../executor.js'
import { FEE_RISEN_WORDS } from '../move-signer.js'
import { createPlaceLedger } from '../place-ledger.js'
import type { PlaceLedger } from '../place-ledger.js'
import { channelRig, quoteFor } from './channel-rig.js'
import type { ChannelRig } from './channel-rig.js'
import { PAYEE, PAYER } from './rig.js'

const TIP = 1_000_000_000n
const BASE = 14_000_000_000n
const feesAt = (percent: bigint): { maxFeePerGas: bigint, maxPriorityFeePerGas: bigint } => ({ maxFeePerGas: BASE * percent / 100n * 2n + TIP, maxPriorityFeePerGas: TIP })
const CAPS = [70_000n, 65_000n] as const

/** A leg confirmed at today's fee, with the most its plan allows: the quoted network cost with the margin of a later leg. */
async function confirmed (from: 'ETH' | 'DAI'): Promise<{ r: ChannelRig, leg: ConfirmedLeg, most: bigint }> {
  const r = channelRig()
  r.world.from = from
  if (from === 'DAI') r.world.quote = () => [quoteFor('DAI', { gas: CAPS.map(Number) })]
  r.eth.world.fees = feesAt(100n)
  r.eth.world.coin = 10n ** 20n
  const leg = await r.confirm()
  const network = leg.leg.network
  if (network === undefined) throw new Error('the leg was not priced')
  const most = withLaterLegMargin(network.amount)
  return { r, leg: { ...leg, most }, most }
}

const refusal = async (promise: Promise<unknown>): Promise<LegError> => await promise.then(() => { throw new Error('the leg was signed') }, (error: unknown) => error as LegError)

/** A ledger whose turn comes after `during` ran: what changes while a leg waits for an earlier payment from its address. */
function waited (during: () => void): PlaceLedger {
  const ledger = createPlaceLedger(() => 0)
  return { ...ledger, exclusive: async (key, work, signal, waiting) => await ledger.exclusive(key, async (floor) => { during(); return await work(floor) }, signal, waiting) }
}

describe('a later leg paid by calls', () => {
  it('signs nothing when its one call would cost more than the person confirmed', async () => {
    const { r, leg } = await confirmed('ETH')
    const error = await refusal(r.executor().start({ ...leg, most: 1n }, r.signal))
    expect(error).toBeInstanceOf(FeeOutOfBounds)
    expect(error.reason).toBe(FEE_RISEN_WORDS)
    expect(r.eth.world.signs).toBe(0)
  })

  it('signs neither of two calls when the fee is ten times what the plan was made at', async () => {
    const { r, leg } = await confirmed('DAI')
    r.eth.world.fees = feesAt(1_000n)
    expect(await refusal(r.executor().start(leg, r.signal))).toBeInstanceOf(FeeOutOfBounds)
    expect(r.eth.world.signs).toBe(0)
    expect(r.eth.world.sent).toEqual([])
  })

  it('holds the two calls together to the confirmed most, when the fee rose within it at the start and again after the first', async () => {
    const { r, leg, most } = await confirmed('DAI')
    r.eth.world.fees = feesAt(140n)
    const send = r.eth.port.send
    r.eth.port.send = async (raw, signal) => { const id = await send(raw, signal); r.eth.world.fees = feesAt(200n); return id }
    const error = await refusal(r.executor().start(leg, r.signal))
    expect(error).toBeInstanceOf(FeeOutOfBounds)
    expect(r.eth.world.signs).toBe(1)
    const first = readSignedTransaction(r.eth.world.sent[0] as Uint8Array)
    expect((first?.gas ?? 0n) * (first?.maxFeePerGas ?? 0n)).toBeLessThanOrEqual(most * CAPS[0] / (CAPS[0] + CAPS[1]))
  })

  it('is signed at a fee that rose within the margin', async () => {
    const { r, leg, most } = await confirmed('DAI')
    r.eth.world.fees = feesAt(145n)
    const state = await r.executor().start(leg, r.signal) as { readonly signedHex: string }
    expect(r.eth.world.signs).toBe(2)
    const spent = [r.eth.world.sent[0] as Uint8Array, Uint8Array.from(Buffer.from(state.signedHex, 'hex'))]
      .reduce((sum, raw) => { const read = readSignedTransaction(raw); return sum + (read?.gas ?? 0n) * (read?.maxFeePerGas ?? 0n) }, 0n)
    expect(spent).toBeLessThanOrEqual(most)
  })

  it('reads what it costs again at its turn: a rise during the wait sends no first call the address cannot follow', async () => {
    const r = channelRig()
    r.world.from = 'DAI'
    r.world.quote = () => [quoteFor('DAI', { gas: CAPS.map(Number) })]
    r.eth.world.fees = feesAt(100n)
    r.eth.world.coin = (CAPS[0] + CAPS[1]) * feesAt(100n).maxFeePerGas
    const leg = await r.confirm()
    // The Crypto shares a fee read for some seconds: the wait is a minute, past them.
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    try {
      const rise = (): void => { clock.mockReturnValue(1_060_000); r.eth.world.fees = feesAt(140n) }
      expect(await refusal(r.executor({ nonces: waited(rise) }).start(leg, r.signal))).toBeInstanceOf(FeeNotCovered)
      expect(r.eth.world.signs).toBe(0)
    } finally {
      clock.mockRestore()
    }
  })
})

describe('the most a later leg paid by gas may cost', () => {
  it('is stored as the person confirms, for a leg of calls and for a plain transfer of Ether or a token, and not for the first', async () => {
    const r = channelRig()
    const asked = r.request('ETH')
    const [quoted] = await r.facilitator.quote(asked)
    const checked = checkQuotedLeg(quoted, asked, r.facilitator, r.world.now, { maxQuoteLifetimeMs: 300_000 })
    if (!('leg' in checked)) throw new Error(`the quote was dropped: ${checked.drop}`)
    const calls = checked.leg
    const transfers = [ethereumAsset('mainnet', 'ETH'), ethereumAsset('mainnet', 'USDC')].map((asset): Leg => {
      const leg = transferLeg({ ...calls, whoCanStop: calls.inputs.whoCanStop, mechanism: 'transfer', from: asset, to: asset }, { fee: 100n, reserve: 200n })
      return { ...calls, ...leg }
    })
    const first = legOf(false, 'fake', { to: BITCOIN_ASSET })
    for (const later of [calls, ...transfers]) {
      const stored = storedPaymentOf(confirmedPayment({ payer: PAYER, legs: [first, later], details: [{ destination: PAYEE }, { destination: PAYEE }], first: {} as never, unit: { symbol: 'USDC', decimals: 6 }, amount: '1', waived: [] }), 'id', r.world.now)
      expect(stored.legs[0]?.most).toBeUndefined()
      expect(later.network?.kind).toBe('gas')
      expect(stored.legs[1]?.most).toBe(withLaterLegMargin(later.network?.amount ?? 0n).toString())
    }
  })
})
