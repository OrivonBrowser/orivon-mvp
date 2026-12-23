// The fee of a payment is read back from the transaction that was built, never taken from what was asked for: one that leaves more over than Orivon pays, or less than the rate its deposit asked, is
// not answered. The builder of this file builds at another rate than it is asked, or leaves the change out.
import { Transaction } from '@scure/btc-signer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type * as Build from '../../../../../wallet/btc/btc-build.js'
import { coin, FROM, money, PAIR, PAYEE, world } from './rig.js'

const builder = vi.hoisted(() => ({ times: 1, change: true }))
vi.mock('../../../../../wallet/btc/btc-build.js', async (original) => {
  const real = await original<typeof Build>()
  const buildTransaction: typeof real.buildTransaction = async (request, ...rest) => {
    const built = await real.buildTransaction({ ...request, feeRate: request.feeRate * builder.times }, ...rest)
    return built.ok && !builder.change ? { ...built, psbt: withoutChange(built.psbt) } : built
  }
  return { ...real, buildTransaction }
})

afterEach(() => { Object.assign(builder, { times: 1, change: true }) })

/** The same payment with its last output, the change, left to the fee. */
function withoutChange (psbt: Uint8Array): Uint8Array {
  const whole = Transaction.fromPSBT(psbt)
  const tx = new Transaction()
  for (let at = 0; at < whole.inputsLength; at += 1) tx.addInput(whole.getInput(at))
  for (let at = 0; at < whole.outputsLength - 1; at += 1) tx.addOutput(whole.getOutput(at), true)
  return tx.toPSBT()
}

const build = async (move: object): Promise<unknown> => await money(world([coin(5_000_000)]))['build']!('BTC_0_1', { to: PAYEE, amount: '250000', ...move }, FROM, null, [], PAIR)
const deposit = (feeRate: string): object => ({ kind: 'deposit', memo: '=:e:0x22', feeRate })

describe('the fee of a built payment', () => {
  it('is answered at the rate asked, up to the most Orivon pays', async () => {
    for (const move of [{ kind: 'transfer', asset: 'BTC' }, deposit('40'), deposit('450')]) expect(await build(move)).toMatchObject({ ok: true })
  })

  it('above 500 satoshis a byte is refused, for a transfer and for a deposit', async () => {
    builder.change = false
    for (const move of [{ kind: 'transfer', asset: 'BTC' }, { kind: 'deposit', feeRate: '40' }]) expect(await build(move)).toMatchObject({ ok: false, words: 'the fee of the payment is above what Orivon pays' })
  })

  it('below the rate a deposit asked is refused, since the vault may not take it in time', async () => {
    builder.times = 0.8
    expect(await build(deposit('40'))).toMatchObject({ ok: false, words: 'the fee of the payment is below the rate asked for this deposit' })
    expect(await build({ kind: 'transfer', asset: 'BTC' })).toMatchObject({ ok: true })
  })
})
