// A transaction a node names as the spender of a coin is believed only when its bytes carry a valid signature for the coin's script, checked over the amounts and scripts of the
// transactions it spends from, which must hash to the ids asked for.
import { secp256k1 } from '@noble/curves/secp256k1'
import { p2tr, p2wpkh, SigHash, TaprootControlBlock, Transaction } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import { funding } from '../../../../../wallet/btc/tests/psbt-fixtures.js'
import { concat, hash160 } from '../../../../../wallet/btc/btc-address.js'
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

type Spender = ReturnType<typeof spend>

/**
 * A transaction that spends `coin`, an output to the key hash `program`, with a witness that carries `key` and a valid signature of `signer` over exactly the digest the proof
 * computes for that program: the signature verifies under `key`, so only what the proof requires of the key itself can refuse it.
 */
function signedByWitnessKey (coin: Coin, program: Uint8Array, sats: bigint, signer: Uint8Array, key: Uint8Array): Spender {
  const tx = new Transaction()
  tx.addInput({ txid: coin.txid, index: coin.index, witnessUtxo: { script: concat(Uint8Array.of(0x00, 0x14), program), amount: sats } })
  tx.addOutput({ script: p2wpkh(secp256k1.getPublicKey(STRANGER, true)).script, amount: 10_000n })
  const digest = tx.preimageWitnessV0(0, concat(Uint8Array.of(0x76, 0xa9, 0x14), program, Uint8Array.of(0x88, 0xac)), SigHash.ALL, sats)
  tx.updateInput(0, { finalScriptWitness: [Uint8Array.of(...secp256k1.sign(digest, signer, { lowS: true }).toDERRawBytes(), SigHash.ALL), key] }, true)
  return { raw: tx.toBytes(true, true), txid: tx.id }
}

/** The same transaction with the witness of its first input changed after it was signed, so that a signature in it is still the key's and only the shape or the type of the witness is wrong. */
function rewitnessed (spender: Spender, change: (witness: readonly Uint8Array[]) => readonly Uint8Array[]): Spender {
  const tx = Transaction.fromRaw(spender.raw, { allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true })
  tx.updateInput(0, { finalScriptWitness: [...change(tx.getInput(0).finalScriptWitness ?? [])] }, true)
  return { raw: tx.toBytes(true, true), txid: spender.txid }
}

/** The same transaction serialized without its witnesses, as a node that dropped them would serve it. */
function unwitnessed (spender: Spender): Spender {
  const tx = Transaction.fromRaw(spender.raw, { allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true })
  return { raw: tx.toBytes(true, false), txid: spender.txid }
}

const TYPES_A_WALLET_DOES_NOT_MAKE = [
  ['NONE', SigHash.NONE],
  ['SINGLE', SigHash.SINGLE],
  ['ALL | ANYONECANPAY', SigHash.ALL_ANYONECANPAY],
  ['NONE | ANYONECANPAY', SigHash.NONE_ANYONECANPAY],
  ['SINGLE | ANYONECANPAY', SigHash.SINGLE_ANYONECANPAY]
] as const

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

  // The digest of a signature is always built with the type a wallet makes, so a signature of another type fails here whether or not the type byte is checked: the test below it
  // is the one that catches the type byte being left unchecked.
  it.each(TYPES_A_WALLET_DOES_NOT_MAKE)('is not proved by a valid signature of the key that commits to less than every input and output (%s)', async (_name, type) => {
    const spender = spend([entry], { sighash: type })
    expect(await spenderSigns(spender.raw, spender.txid, coin, parentsOf(coin))).toBe(false)
  })

  it.each(TYPES_A_WALLET_DOES_NOT_MAKE)('is not proved by a signature of every input and output that names another type (%s) in its last byte', async (_name, type) => {
    const spender = rewitnessed(spend([entry]), ([signature, publicKey]) => [Uint8Array.of(...(signature as Uint8Array).subarray(0, -1), type), publicKey as Uint8Array])
    expect(await spenderSigns(spender.raw, spender.txid, coin, parentsOf(coin))).toBe(false)
  })

  it('is not proved by a valid signature of another key that the witness carries as its own: the key must hash to the coin\'s script', async () => {
    const program = hash160(secp256k1.getPublicKey(KEY, true))
    const spender = signedByWitnessKey(coin, program, 50_000n, OTHER_KEY, secp256k1.getPublicKey(OTHER_KEY, true))
    expect(await spenderSigns(spender.raw, spender.txid, coin, parentsOf(coin))).toBe(false)
    const own = signedByWitnessKey(coin, program, 50_000n, KEY, secp256k1.getPublicKey(KEY, true))
    expect(await spenderSigns(own.raw, own.txid, coin, parentsOf(coin))).toBe(true)
  })

  it('is not proved by a key that is not a compressed one, though it hashes to the coin\'s script and signs validly: segwit pays only to compressed keys', async () => {
    const uncompressed = secp256k1.getPublicKey(KEY, false)
    const program = hash160(uncompressed)
    const paid = coinOf(concat(Uint8Array.of(0x00, 0x14), program), 50_000n, 23)
    const spender = signedByWitnessKey(paid, program, 50_000n, KEY, uncompressed)
    expect(uncompressed.length).toBe(65)
    expect(await spenderSigns(spender.raw, spender.txid, paid, parentsOf(paid))).toBe(false)
  })

  it('is not proved when the witness is not exactly a signature and the key', async () => {
    const spender = spend([entry])
    expect(await spenderSigns(spender.raw, spender.txid, coin, parentsOf(coin))).toBe(true)
    const extra = rewitnessed(spender, (witness) => [...witness, Uint8Array.of(0x50, 1, 2)])
    expect(await spenderSigns(extra.raw, extra.txid, coin, parentsOf(coin))).toBe(false)
    const stripped = rewitnessed(spender, ([signature]) => [signature as Uint8Array])
    expect(await spenderSigns(stripped.raw, stripped.txid, coin, parentsOf(coin))).toBe(false)
    const bare = unwitnessed(spender)
    expect(await spenderSigns(bare.raw, bare.txid, coin, parentsOf(coin))).toBe(false)
  })
})

describe('a spender of a native SegWit coin that spends many coins', () => {
  it('is proved whatever their number, with one transaction read beside it, since its signature commits to the coin alone', async () => {
    const many = Array.from({ length: 101 }, (_, at) => coinOf(wpkh.script, 1_000n, 500 + at))
    const spender = spend(many.map((coin) => ({ coin, sats: 1_000n, script: wpkh.script })))
    const read: string[] = []
    const parents = parentsOf(...many)
    expect(await spenderSigns(spender.raw, spender.txid, many[60] as Coin, async (txid) => { read.push(txid); return await parents(txid) })).toBe(true)
    expect(read).toEqual([many[60]?.txid])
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

  it('is proved for a transaction of as many inputs as a payment may have', async () => {
    const many = Array.from({ length: 100 }, (_, at) => coinOf(taproot.script, 1_000n, 300 + at))
    const spender = spend(many.map((coin) => ({ coin, sats: 1_000n, script: taproot.script, taproot: true })))
    expect(await spenderSigns(spender.raw, spender.txid, many[0] as Coin, parentsOf(...many))).toBe(true)
  })

  it('is not read for a transaction with more inputs than a signature is checked for', async () => {
    expect(MAX_PROOF_INPUTS).toBe(100)
    const many = Array.from({ length: MAX_PROOF_INPUTS + 1 }, (_, at) => coinOf(taproot.script, 1_000n, 100 + at))
    const spender = spend(many.map((coin) => ({ coin, sats: 1_000n, script: taproot.script, taproot: true })))
    expect(await spenderSigns(spender.raw, spender.txid, many[0] as Coin, parentsOf(...many))).toBe(false)
  })
})

describe('a spender of a Taproot coin whose witness is not the one a wallet makes for a payment', () => {
  const coin = coinOf(taproot.script, 80_000n, 51)
  const entry = { coin, sats: 80_000n, script: taproot.script, taproot: true }
  const proves = async (spender: Spender): Promise<boolean> => await spenderSigns(spender.raw, spender.txid, coin, parentsOf(coin))

  it('is proved by the two signatures a wallet makes: the default type and an explicit ALL', async () => {
    const standard = spend([entry])
    expect(await proves(standard)).toBe(true)
    const explicit = spend([entry], { sighash: SigHash.ALL })
    expect(await proves(explicit)).toBe(true)
  })

  it.each(TYPES_A_WALLET_DOES_NOT_MAKE)('is not proved by a valid signature that commits to less than every input and output (%s)', async (_name, type) => {
    expect(await proves(spend([entry], { sighash: type }))).toBe(false)
  })

  it('is not proved by the default signature carrying the type byte of the default, or the type of ALL', async () => {
    const standard = spend([entry])
    expect(await proves(rewitnessed(standard, ([signature]) => [Uint8Array.of(...(signature as Uint8Array), SigHash.DEFAULT)]))).toBe(false)
    expect(await proves(rewitnessed(standard, ([signature]) => [Uint8Array.of(...(signature as Uint8Array), SigHash.ALL)]))).toBe(false)
  })

  it('is not proved by a signature of the default type followed by two more bytes: the 64 bytes of it alone would verify', async () => {
    expect(await proves(rewitnessed(spend([entry]), ([signature]) => [Uint8Array.of(...(signature as Uint8Array), SigHash.ALL, 0)]))).toBe(false)
  })

  it('is not proved when the transaction has no witness', async () => {
    expect(await proves(unwitnessed(spend([entry])))).toBe(false)
  })

  it('is not proved when the signature of the key is followed by an annex', async () => {
    const standard = spend([entry])
    expect(await proves(rewitnessed(standard, (witness) => [...witness, Uint8Array.of(0x50, 1, 2, 3)]))).toBe(false)
  })

  it('is not proved when the signature of the key is followed by a script and a control block, which is how a script path is spent', async () => {
    const standard = spend([entry])
    const controlBlock = Uint8Array.of(0xc0, ...taproot.tapInternalKey)
    expect(await proves(rewitnessed(standard, (witness) => [...witness, Uint8Array.of(0x51), controlBlock]))).toBe(false)
  })

  // A script-path witness is a script and a control block, never a signature of the key, so it fails more than one check: this pins that such a spend is no proof, and the
  // single checks are each caught by the tests above (an annex, a script and a control block after a good signature, a signature of the wrong length).
  it('is not proved by a spend of the script path of a coin that also pays to the key', async () => {
    const leaf = p2tr(taproot.tapInternalKey, [{ script: Uint8Array.of(0x51) }], undefined, true)
    const pathCoin = coinOf(leaf.script, 60_000n, 52)
    const [control, script] = leaf.tapLeafScript?.[0] as NonNullable<typeof leaf.tapLeafScript>[number]
    const tx = new Transaction({ allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true })
    tx.addInput({ txid: pathCoin.txid, index: pathCoin.index, witnessUtxo: { script: leaf.script, amount: 60_000n } })
    tx.addOutput({ script: p2wpkh(secp256k1.getPublicKey(STRANGER, true)).script, amount: 10_000n })
    tx.updateInput(0, { finalScriptWitness: [script.subarray(0, -1), TaprootControlBlock.encode(control)] }, true)
    expect(await spenderSigns(tx.toBytes(true, true), tx.id, pathCoin, parentsOf(pathCoin))).toBe(false)
  })
})

describe('a spender of a coin that pays to another kind of script', () => {
  it('is not proved', async () => {
    const legacy = coinOf(Uint8Array.from([0x76, 0xa9, 0x14, ...new Uint8Array(20).fill(5), 0x88, 0xac]), 40_000n, 41)
    const spender = spend([{ coin: legacy, sats: 40_000n, script: wpkh.script }])
    expect(await spenderSigns(spender.raw, spender.txid, legacy, parentsOf(legacy))).toBe(false)
  })
})
