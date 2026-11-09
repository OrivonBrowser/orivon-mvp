// A refund of a deposit is kept for at most eight addresses the deposit was spent from, which a stored payment is read back with; a deposit from more is refused before it is signed.
import { describe, expect, it } from 'vitest'
import { decodeAddress } from '../../../../wallet/btc/btc-address.js'
import { dataScriptOf } from '../../../../wallet/btc/btc-build.js'
import { BIP84, buildPsbt, funding, ownAddress, ownScript } from '../../../../wallet/btc/tests/psbt-fixtures.js'
import { checkDeposit } from '../thorchain-bitcoin.js'
import type { BitcoinDepositPlan } from '../thorchain-bitcoin.js'
import { MAX_REFUND_ADDRESSES } from '../thorchain-state.js'

const VAULT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const MEMO = '=:ETH.ETH:0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe:12345678'
const PER_COIN = 100_000n
const FEE = 8_000n

/** A deposit that spends one coin from each of `count` addresses of the person's, paying the vault and the memo and the change. */
function depositFrom (count: number) {
  const paths = Array.from({ length: count }, (_, at) => BIP84(at))
  const salt = 40
  const inputs = paths.map((path) => ({ script: ownScript(path, 'p2wpkh'), amount: PER_COIN, proof: true }))
  const paid = PER_COIN * BigInt(count) / 2n
  const built = buildPsbt(inputs, [
    { script: decodeAddress(VAULT)?.script ?? new Uint8Array(), amount: paid },
    { script: dataScriptOf(new TextEncoder().encode(MEMO)), amount: 0n },
    { script: ownScript(BIP84(0, 1), 'p2wpkh'), amount: PER_COIN * BigInt(count) - paid - FEE }
  ], { salt })
  const coins = paths.map((path, at) => ({ txid: funding([{ script: ownScript(path, 'p2wpkh'), amount: PER_COIN }], salt + at).txid, index: 0, sats: Number(PER_COIN), address: ownAddress(path, 'p2wpkh') }))
  const plan: BitcoinDepositPlan = { vault: VAULT, memo: MEMO, amountSats: paid, gasRate: 1 }
  return { built: { psbt: built.bytes, changeAddress: ownAddress(BIP84(0, 1), 'p2wpkh') }, plan, coins }
}

describe('a Bitcoin deposit checked before it is signed', () => {
  it('is accepted when it spends from as many addresses as a refund can be kept for', () => {
    const { built, plan, coins } = depositFrom(MAX_REFUND_ADDRESSES)
    const checked = checkDeposit(built, plan, coins)
    expect(typeof checked).toBe('object')
    expect(typeof checked === 'object' ? checked.spentFrom : []).toHaveLength(MAX_REFUND_ADDRESSES)
  })

  it('is refused when it spends from more, since its refund could not be kept for them all', () => {
    const { built, plan, coins } = depositFrom(MAX_REFUND_ADDRESSES + 1)
    expect(checkDeposit(built, plan, coins)).toBe('the payment spends coins from more addresses than a refund can be kept for')
  })
})
