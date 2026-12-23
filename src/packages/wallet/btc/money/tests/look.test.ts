// What became of a payment: in the pool, in a block, shown by no node, or taken by another transaction that blocks hold and that is proved the person's by its own signature.
import { hex } from '@scure/base'
import { p2wpkh, Transaction } from '@scure/btc-signer'
import { secp256k1 } from '@noble/curves/secp256k1'
import { describe, expect, it } from 'vitest'
import { BIP84, privateKeyAt } from '../../../../../wallet/btc/tests/psbt-fixtures.js'
import { coin, money, outpoint, PAYEE, STRANGER_KEY, world } from './rig.js'
import type { Coin, World } from './rig.js'

/** A signed spend of `funds` by the person's key, or by `key`. */
function spendOf (funds: Coin, amount: bigint, key = privateKeyAt(BIP84(0))) {
  const script = p2wpkh(secp256k1.getPublicKey(key, true)).script
  const tx = new Transaction()
  tx.addInput({ txid: funds.txid, index: 0, witnessUtxo: { script, amount: BigInt(funds.sats) } })
  tx.addOutput({ script: p2wpkh(STRANGER_KEY).script, amount })
  tx.sign(key)
  tx.finalize()
  return { txid: tx.id, raw: tx.extract() }
}

const move = { kind: 'transfer', asset: 'BTC', to: PAYEE, amount: '5000' }

describe('looking at a payment', () => {
  const funds = coin(100_000)
  const mine = spendOf(funds, 50_000n)
  const rbf = spendOf(funds, 40_000n)
  const look = async (w: World, sent: unknown = move): Promise<any> => await money(w)['look']!('BTC_0_1', mine.txid, hex.encode(mine.raw), sent)
  const taken = (by: { txid: string, raw: Uint8Array }, confirmations: number): World => {
    const w = world([funds])
    w.outspends.set(outpoint(funds), { spent: true, txid: by.txid, height: 1, confirmations })
    w.confirmations.set(by.txid, { confirmations, height: 1, raw: by.raw })
    return w
  }

  it('is done at one confirmation with the amount delivered, and known in the pool before it', async () => {
    const w = world([funds])
    w.confirmations.set(mine.txid, { confirmations: 0, height: null, raw: mine.raw })
    expect(await look(w)).toEqual({ state: 'known', proven: false, have: 0, need: 1 })
    w.confirmations.set(mine.txid, { confirmations: 1, height: 812_000, raw: mine.raw })
    expect(await look(w)).toEqual({ state: 'mined', proven: false, have: 1, need: 1, block: 812_000, delivered: '5000' })
    expect(await look(w, { ...move, kind: 'deposit' })).not.toHaveProperty('delivered')
  })

  it('is shown by nobody while its coins are unspent', async () => {
    expect(await look(world([funds]))).toEqual({ state: 'none', proven: false })
  })

  it('is replaced once six blocks hold a transaction that carries the person\'s signature for its coin', async () => {
    expect(await look(taken(rbf, 6))).toEqual({ state: 'replaced', proven: false, by: rbf.txid })
    expect((await look(taken(rbf, 5))).state).toBe('none')
  })

  it('reads nothing of its coins when only whether a node shows it is asked', async () => {
    const w = taken(rbf, 6)
    const rules = money(w)
    expect(await rules['look']!('BTC_0_1', mine.txid, hex.encode(mine.raw), move, true)).toEqual({ state: 'none', proven: false })
    expect(await rules['look']!('BTC_0_1', mine.txid, hex.encode(mine.raw), move, null)).toMatchObject({ state: 'replaced', by: rbf.txid })
  })

  it('is not ended by a node\'s word alone: a spender of another key, bytes that are not it, or bytes not served', async () => {
    const forged = spendOf(funds, 30_000n, Uint8Array.from({ length: 32 }, (_, at) => at + 33))
    expect((await look(taken(forged, 100))).state).toBe('none')
    expect((await look(taken({ txid: rbf.txid, raw: forged.raw }, 100))).state).toBe('none')
    const unserved = taken(rbf, 100)
    unserved.confirmations.delete(rbf.txid)
    expect((await look(unserved)).state).toBe('none')
  })

  it('is not replaced by itself, when the node lists its spend and not yet the transaction: none, naming itself', async () => {
    for (const confirmations of [0, 100]) {
      const w = taken(mine, confirmations)
      w.confirmations.delete(mine.txid)
      expect(await look(w)).toEqual({ state: 'none', proven: false, by: mine.txid })
    }
  })

  it('judges nothing from bytes that are not the payment asked about', async () => {
    const w = taken(rbf, 100)
    expect((await money(w)['look']!('BTC_0_1', 'cd'.repeat(32), hex.encode(mine.raw), move)).state).toBe('none')
  })

  it('is an error, never an answer, when the node cannot be read', async () => {
    const w = world([funds])
    w.confirmations.get = () => { throw new Error('unreachable') }
    await expect(look(w)).rejects.toThrow()
  })
})
