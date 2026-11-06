// A transaction a node names as the spender of a coin is believed only when its bytes carry a valid signature for the coin's script, checked over the amounts and scripts of the
// transactions it spends from, which must hash to the ids asked for.
import { secp256k1 } from '@noble/curves/secp256k1'
import { p2tr, p2wpkh, SigHash, Transaction } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import { funding } from '../../../../wallet/btc/tests/psbt-fixtures.js'
import { MAX_PROOF_INPUTS, spenderSigns } from '../spender-proof.js'

const KEY = Uint8Array.from({ length: 32 }, (_, at) => at + 3)
const OTHER_KEY = Uint8Array.from({ length: 32 }, (_, at) => at + 80)
const wpkh = p2wpkh(secp256k1.getPublicKey(KEY, true))
const taproot = p2tr(secp256k1.getPublicKey(KEY, true).slice(1))
const STRANGER = new Uint8Array(32).fill(7)

interface Coin { readonly txid: string, readonly index: number, readonly parent: Uint8Array }

const coinOf = (script: Uint8Array, sats: bigint, salt: number): Coin => {
  const made = funding([{ script, amount: sats }], salt)
  return { txid: made.txid, index: 0, parent: made.raw }
}

const parentsOf = (...coins: Coin[]) => async (txid: string): Promise<Uint8Array | null> => coins.find((coin) => coin.txid === txid)?.parent ?? null

function spend (coins: readonly { readonly coin: Coin, readonly sats: bigint, readonly script: Uint8Array, readonly taproot?: boolean }[], options: { readonly key?: Uint8Array, readonly sighash?: number } = {}): { readonly raw: Uint8Array, readonly txid: string } {
  const tx = new Transaction()
  for (const { coin, sats, script, taproot: isTaproot } of coins) {
    tx.addInput({ txid: coin.txid, index: coin.index, witnessUtxo: { script, amount: sats }, ...(isTaproot === true ? { tapInternalKey: taproot.tapInternalKey } : {}), ...(options.sighash === undefined ? {} : { sighashType: options.sighash }) })
  }
  tx.addOutput({ script: p2wpkh(secp256k1.getPublicKey(STRANGER, true)).script, amount: 10_000n })
  tx.sign(options.key ?? KEY, options.sighash === undefined ? undefined : [options.sighash])
  tx.finalize()
  return { raw: tx.extract(), txid: tx.id }
}

describe('a spender of a native SegWit coin', () => {
  const coin = coinOf(wpkh.script, 50_000n, 21)
  const entry = { coin, sats: 50_000n, script: wpkh.script }

  it('is proved by a signature of the key the coin pays to', async () => {
    const spender = spend([entry])
    expect(await spenderSigns(spender.raw, spender.txid, coin, parentsOf(coin))).toBe(true)
  })

  it('is not proved when the signature is of another key, or does not verify', async () => {
    const other = spend([{ ...entry, script: p2wpkh(secp256k1.getPublicKey(OTHER_KEY, true)).script }], { key: OTHER_KEY })
    expect(await spenderSigns(other.raw, other.txid, coin, parentsOf(coin))).toBe(false)
    const good = spend([entry])
    const spoiled = Uint8Array.from(good.raw)
    spoiled[spoiled.length - 20] = (spoiled[spoiled.length - 20] ?? 0) ^ 0xff
    expect(await spenderSigns(spoiled, good.txid, coin, parentsOf(coin))).toBe(false)
  })

  it('is not proved when the bytes are not the transaction asked for, or when it does not spend the coin', async () => {
    const spender = spend([entry])
    expect(await spenderSigns(spender.raw, 'ab'.repeat(32), coin, parentsOf(coin))).toBe(false)
    expect(await spenderSigns(spender.raw, spender.txid, { ...coin, index: 1 }, parentsOf(coin))).toBe(false)
    expect(await spenderSigns(new Uint8Array([1, 2, 3]), spender.txid, coin, parentsOf(coin))).toBe(false)
  })

  it('is not proved when the transaction the coin is in cannot be had, or is not the one the coin names', async () => {
    const spender = spend([entry])
    expect(await spenderSigns(spender.raw, spender.txid, coin, async () => null)).toBe(false)
    expect(await spenderSigns(spender.raw, spender.txid, coin, async () => { throw new Error('down') })).toBe(false)
    const stranger = coinOf(wpkh.script, 50_000n, 22)
    expect(await spenderSigns(spender.raw, spender.txid, coin, async () => stranger.parent)).toBe(false)
  })

  it('is not proved by a signature that leaves the outputs to someone else', async () => {
    const spender = spend([entry], { sighash: SigHash.NONE })
    expect(await spenderSigns(spender.raw, spender.txid, coin, parentsOf(coin))).toBe(false)
  })

  it('is not proved when the amount of the coin is not the one the signature commits to', async () => {
    const spender = spend([entry])
    const lighter = coinOf(wpkh.script, 49_000n, 21)
    expect(lighter.txid).not.toBe(coin.txid)
    expect(await spenderSigns(spender.raw, spender.txid, coin, async () => lighter.parent)).toBe(false)
  })
})

describe('a spender of a Taproot coin', () => {
  const first = coinOf(taproot.script, 80_000n, 31)
  const second = coinOf(taproot.script, 30_000n, 32)

  it('is proved by a key-path signature, which commits to every input, so every transaction it spends from is read', async () => {
    const spender = spend([{ coin: first, sats: 80_000n, script: taproot.script, taproot: true }, { coin: second, sats: 30_000n, script: taproot.script, taproot: true }])
    expect(await spenderSigns(spender.raw, spender.txid, first, parentsOf(first, second))).toBe(true)
    expect(await spenderSigns(spender.raw, spender.txid, second, parentsOf(first, second))).toBe(true)
    expect(await spenderSigns(spender.raw, spender.txid, first, parentsOf(first))).toBe(false)
  })

  it('is proved for a single input, and not when the signature is spoiled', async () => {
    const spender = spend([{ coin: first, sats: 80_000n, script: taproot.script, taproot: true }])
    expect(await spenderSigns(spender.raw, spender.txid, first, parentsOf(first))).toBe(true)
    const spoiled = Uint8Array.from(spender.raw)
    spoiled[spoiled.length - 15] = (spoiled[spoiled.length - 15] ?? 0) ^ 0xff
    expect(await spenderSigns(spoiled, spender.txid, first, parentsOf(first))).toBe(false)
  })

  it('is not read for a transaction with more inputs than a signature is checked for', async () => {
    expect(MAX_PROOF_INPUTS).toBeGreaterThan(1)
    const many = Array.from({ length: MAX_PROOF_INPUTS + 1 }, (_, at) => coinOf(taproot.script, 1_000n, 100 + at))
    const spender = spend(many.map((coin) => ({ coin, sats: 1_000n, script: taproot.script, taproot: true })))
    expect(await spenderSigns(spender.raw, spender.txid, many[0] as Coin, parentsOf(...many))).toBe(false)
  })
})

describe('a spender of a coin that pays to another kind of script', () => {
  it('is not proved', async () => {
    const legacy = coinOf(Uint8Array.from([0x76, 0xa9, 0x14, ...new Uint8Array(20).fill(5), 0x88, 0xac]), 40_000n, 41)
    const spender = spend([{ coin: legacy, sats: 40_000n, script: wpkh.script }])
    expect(await spenderSigns(spender.raw, spender.txid, legacy, parentsOf(legacy))).toBe(false)
  })
})
