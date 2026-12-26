// A payment carries the transaction that funded each coin, and the whole request crosses to the browser as one bounded text: what does not fit is left out when other coins pay, and said plainly when
// none can.
import { describe, expect, it } from 'vitest'
import { BIP84, funding, ownAddress, ownScript } from '../../../../coin-lib/btc/tests/psbt-fixtures.js'
import { readPsbt } from '../../../../coin-lib/btc/psbt-inspect.js'
import { decodePlain } from '../../../../../wallet/plain-wire.js'
import { FROM, money, PAIR, PAYEE, world } from './rig.js'
import type { Coin } from './rig.js'

/** A coin paid by a transaction that pays `others` other people too, as an exchange's batch does. */
function batchCoin (sats: number, others: number, salt: number): Coin {
  const script = ownScript(BIP84(0), 'p2wpkh')
  const made = funding([{ script, amount: BigInt(sats) }, ...Array.from({ length: others }, () => ({ script, amount: 1000n }))], salt)
  return { txid: made.txid, index: 0, sats, address: ownAddress(BIP84(0), 'p2wpkh'), raw: made.raw, height: 800_000 }
}

const pay = async (coins: Coin[], amount: number): Promise<any> => await money(world(coins))['build']!('BTC_0_1', { kind: 'transfer', asset: 'BTC', to: PAYEE, amount: String(amount) }, FROM, null, [], PAIR)
const inputsOf = (operation: string): number => readPsbt((decodePlain(operation, 262_144) as { args: [Uint8Array] }).args[0])?.inputsLength ?? 0

describe('coins paid by very large transactions', () => {
  it('are left out when the other coins pay', async () => {
    const heavy = Array.from({ length: 3 }, (_, at) => batchCoin(2_000_000, 2500, 10 + at))
    const light = batchCoin(1_500_000, 1, 20)
    const built = await pay([...heavy, light], 3_000_000)
    expect(built).toMatchObject({ ok: true })
    expect(built.operation.length).toBeLessThan(262_144)
    expect(inputsOf(built.operation)).toBe(2)
  })

  it('refuses in words that say a smaller amount may work, and builds the smaller one', async () => {
    const heavy = Array.from({ length: 3 }, (_, at) => batchCoin(2_000_000, 2500, 30 + at))
    expect(await pay(heavy, 5_500_000)).toMatchObject({ ok: false, words: 'the transactions that paid these coins are too large to sign here; try a smaller amount' })
    expect(await pay(heavy, 1_000_000)).toMatchObject({ ok: true })
  })
})
