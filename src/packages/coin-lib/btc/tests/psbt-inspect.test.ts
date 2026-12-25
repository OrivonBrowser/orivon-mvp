import { hex } from '@scure/base'
import { RawTx, SigHash } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import { dustLimit } from '../btc-address.js'
import { attachProof, derivationsOf, estimateVSize, hasPsbtMagic, MAX_PSBT_BYTES, pathSegments, pathText, readPsbt, signalsReplacement, signsHashType, viewInput, viewInputs, viewInputsForFee, viewOutputs } from '../psbt-inspect.js'
import { BIP84, BIP86, buildPsbt, funding, MASTER_FINGERPRINT, ownScript, privateKeyAt } from './psbt-fixtures.js'

const pay = { script: ownScript(BIP84(9), 'p2wpkh'), amount: 50_000n }

describe('reading a PSBT', () => {
  it('reads a well-formed version 0 PSBT and nothing else', () => {
    const built = buildPsbt([{ script: ownScript(BIP84(0), 'p2wpkh'), amount: 100_000n, proof: true }], [pay])
    expect(hasPsbtMagic(built.bytes)).toBe(true)
    expect(readPsbt(built.bytes)).not.toBeNull()
    expect(readPsbt(new Uint8Array())).toBeNull()
    expect(readPsbt(Uint8Array.of(0x70, 0x73, 0x62, 0x74, 0xff))).toBeNull()
    expect(readPsbt(built.bytes.subarray(0, built.bytes.length - 3))).toBeNull()
    expect(readPsbt(new Uint8Array(MAX_PSBT_BYTES + 1))).toBeNull()
    expect(readPsbt('psbt' as unknown as Uint8Array)).toBeNull()
  })

  it('refuses a PSBT with no input or no output', () => {
    const noOutputs = buildPsbt([{ script: ownScript(BIP84(0), 'p2wpkh'), amount: 1000n }], [])
    expect(readPsbt(noOutputs.bytes)).toBeNull()
  })

  it('refuses more inputs or outputs than the wallet reads', () => {
    const script = ownScript(BIP84(0), 'p2wpkh')
    const manyInputs = buildPsbt(Array.from({ length: 101 }, () => ({ script, amount: 1000n })), [pay])
    const manyOutputs = buildPsbt([{ script, amount: 1_000_000n }], Array.from({ length: 101 }, () => ({ script, amount: 600n })))
    expect(readPsbt(manyInputs.bytes)).toBeNull()
    expect(readPsbt(manyOutputs.bytes)).toBeNull()
  })
})

describe('what proves an input amount', () => {
  const script = ownScript(BIP84(0), 'p2wpkh')

  it('accepts the previous transaction whose id is the outpoint and whose output is the one claimed', () => {
    const tx = readPsbt(buildPsbt([{ script, amount: 100_000n, proof: true }], [pay]).bytes)
    const view = viewInput(tx as NonNullable<typeof tx>, 0)
    expect(view).toMatchObject({ proof: 'previous-transaction', amount: 100_000n, kind: 'p2wpkh', contradictory: false })
    expect(hex.encode(view.script ?? new Uint8Array())).toBe(hex.encode(script))
  })

  it('does not count a witness amount that nothing proves, for a segwit v0 input', () => {
    const tx = readPsbt(buildPsbt([{ script, amount: 100_000n }], [pay]).bytes)
    expect(viewInput(tx as NonNullable<typeof tx>, 0)).toMatchObject({ proof: 'none', amount: null, kind: 'p2wpkh', contradictory: false })
  })

  it('counts a taproot witness amount, because BIP-341 signs every amount', () => {
    const tap = ownScript(BIP86(0), 'p2tr')
    const tx = readPsbt(buildPsbt([{ script: tap, amount: 80_000n }], [pay]).bytes)
    expect(viewInput(tx as NonNullable<typeof tx>, 0)).toMatchObject({ proof: 'taproot-commitment', amount: 80_000n, kind: 'p2tr' })
  })

  it('refuses a previous transaction that is not the one the outpoint names', () => {
    const wrongId = 'ab'.repeat(32)
    const tx = readPsbt(buildPsbt([{ script, amount: 100_000n, proof: true, txid: wrongId }], [pay]).bytes)
    expect(viewInput(tx as NonNullable<typeof tx>, 0)).toMatchObject({ contradictory: true, amount: null, proof: 'none', script: null })
  })

  /** The reader or the proof refuses it: the library already rejects some contradictions when it parses, and the proof catches the rest. */
  const refused = (bytes: Uint8Array): boolean => {
    const tx = readPsbt(bytes)
    return tx === null || viewInput(tx, 0).contradictory
  }

  it('refuses a witness amount that differs from the previous transaction, and a different script', () => {
    const other = ownScript(BIP84(1), 'p2wpkh')
    expect(refused(buildPsbt([{ script, amount: 100_000n, proof: true, claimed: { script, amount: 900_000n } }], [pay]).bytes)).toBe(true)
    expect(refused(buildPsbt([{ script, amount: 100_000n, proof: true, claimed: { script: other, amount: 100_000n } }], [pay]).bytes)).toBe(true)
  })

  it('refuses an outpoint index the previous transaction does not have', () => {
    expect(refused(buildPsbt([{ script, amount: 100_000n, proof: true, index: 3 }], [pay]).bytes)).toBe(true)
  })

  it('knows nothing about an input with no utxo at all', () => {
    const tx = readPsbt(buildPsbt([{ script, amount: 100_000n, noWitnessUtxo: true }], [pay]).bytes)
    if (tx === null) {
      expect(tx).toBeNull()
      return
    }
    expect(viewInput(tx, 0)).toMatchObject({ proof: 'none', amount: null, script: null, kind: null })
  })

  it('reports each input of a transaction', () => {
    const tx = readPsbt(buildPsbt([{ script, amount: 1000n, proof: true }, { script: ownScript(BIP86(0), 'p2tr'), amount: 2000n }], [pay]).bytes)
    expect(viewInputs(tx as NonNullable<typeof tx>).map((view) => view.proof)).toEqual(['previous-transaction', 'taproot-commitment'])
  })
})

describe('outputs, sequences and sizes', () => {
  it('lists outputs with their amounts and flags replacement from the sequence', () => {
    const script = ownScript(BIP84(0), 'p2wpkh')
    const final = readPsbt(buildPsbt([{ script, amount: 100_000n, proof: true, sequence: 0xffffffff }], [pay, { script, amount: 700n }]).bytes)
    const signalling = readPsbt(buildPsbt([{ script, amount: 100_000n, proof: true }], [pay]).bytes)
    expect(viewOutputs(final as NonNullable<typeof final>).map((output) => output.amount)).toEqual([50_000n, 700n])
    expect(signalsReplacement(viewInputs(final as NonNullable<typeof final>))).toBe(false)
    expect(signalsReplacement(viewInputs(signalling as NonNullable<typeof signalling>))).toBe(true)
    expect(dustLimit(viewOutputs(final as NonNullable<typeof final>)[1]?.script ?? new Uint8Array())).toBe(294)
  })

  it('spells a path and reads it back, and refuses spellings the key layer refuses', () => {
    expect(pathText([0x80000000 + 84, 0x80000000, 0x80000000, 0, 5])).toBe("m/84'/0'/0'/0/5")
    expect(pathSegments("m/84'/0'/0'/0/5")).toEqual([0x80000000 + 84, 0x80000000, 0x80000000, 0, 5])
    expect(pathSegments('m')).toEqual([])
    for (const bad of ['', '84/0', "m/084'", 'm/2147483648', "m/1h", 'm//1', 'm/-1', 'm/1/']) expect(pathSegments(bad), bad).toBeNull()
  })

  it('lists the key origins of an input, for both kinds of key', () => {
    const built = buildPsbt([
      { script: ownScript(BIP84(2), 'p2wpkh'), amount: 5000n, proof: true, path: BIP84(2), kind: 'p2wpkh', fingerprint: MASTER_FINGERPRINT },
      { script: ownScript(BIP86(3), 'p2tr'), amount: 5000n, path: BIP86(3), kind: 'p2tr', fingerprint: MASTER_FINGERPRINT }
    ], [pay])
    const tx = readPsbt(built.bytes) as NonNullable<ReturnType<typeof readPsbt>>
    const [segwit, taproot] = [derivationsOf(tx.getInput(0)), derivationsOf(tx.getInput(1))]
    expect(segwit.ecdsa).toMatchObject([{ fingerprint: MASTER_FINGERPRINT, path: BIP84(2) }])
    expect(segwit.taproot).toEqual([])
    expect(taproot.taproot).toMatchObject([{ fingerprint: MASTER_FINGERPRINT, path: BIP86(3) }])
    expect(taproot.ecdsa).toEqual([])
  })

  it.each([
    ['one segwit input', [{ kind: 'p2wpkh' as const, n: 1 }]],
    ['three segwit inputs', [{ kind: 'p2wpkh' as const, n: 3 }]],
    ['two taproot inputs', [{ kind: 'p2tr' as const, n: 2 }]]
  ])('estimates the size of %s within a byte of the signed transaction', (_name, spec) => {
    const inputs = spec.flatMap(({ kind, n }) => Array.from({ length: n }, (_, at) => {
      const path = kind === 'p2wpkh' ? BIP84(at) : BIP86(at)
      return { script: ownScript(path, kind), amount: 100_000n, proof: kind === 'p2wpkh', path, kind, fingerprint: MASTER_FINGERPRINT }
    }))
    const built = buildPsbt(inputs, [pay, { script: ownScript(BIP84(40), 'p2wpkh'), amount: 20_000n }])
    const tx = readPsbt(built.bytes) as NonNullable<ReturnType<typeof readPsbt>>
    const estimate = estimateVSize(tx, viewInputs(tx))
    inputs.forEach((input, at) => {
      tx.signIdx(privateKeyAt(input.path), at)
      tx.finalizeIdx(at)
    })
    expect(Math.abs(estimate - tx.vsize)).toBeLessThanOrEqual(1)
  })

  it('funding transactions are deterministic, so a vector can name an id', () => {
    const a = funding([{ script: ownScript(BIP84(0), 'p2wpkh'), amount: 1n }])
    const b = funding([{ script: ownScript(BIP84(0), 'p2wpkh'), amount: 1n }])
    expect(a.txid).toBe(b.txid)
    expect(a.txid).toHaveLength(64)
  })
})

describe('attaching a proof', () => {
  const script = ownScript(BIP84(0), 'p2wpkh')

  it('attaches the previous transaction that proves the input, and only that one', () => {
    const built = buildPsbt([{ script, amount: 100_000n }], [pay])
    const tx = readPsbt(built.bytes) as NonNullable<ReturnType<typeof readPsbt>>
    expect(viewInput(tx, 0).proof).toBe('none')
    const right = funding([{ script, amount: 100_000n }], 1)
    const wrongAmount = funding([{ script, amount: 99_999n }], 1)
    const wrongTx = funding([{ script, amount: 100_000n }], 2)
    expect(attachProof(tx, 0, wrongAmount.raw)).toBe(false)
    expect(attachProof(tx, 0, wrongTx.raw)).toBe(false)
    expect(attachProof(tx, 0, new Uint8Array(12))).toBe(false)
    expect(viewInput(tx, 0).proof).toBe('none')
    expect(attachProof(tx, 0, right.raw)).toBe(true)
    expect(viewInput(tx, 0)).toMatchObject({ proof: 'previous-transaction', amount: 100_000n })
  })

  it('proves an input by a segwit funding transaction, whose id is that of its serialisation without witnesses', () => {
    const script = ownScript(BIP84(0), 'p2wpkh')
    const plain = funding([{ script, amount: 100_000n }], 4)
    const decoded = RawTx.decode(plain.raw)
    const segwit = RawTx.encode({ ...decoded, segwitFlag: true, witnesses: decoded.inputs.map(() => [new Uint8Array(72), new Uint8Array(33)]) })
    expect(segwit.length).toBeGreaterThan(plain.raw.length)
    const built = buildPsbt([{ script, amount: 100_000n, txid: plain.txid }], [pay])
    const tx = readPsbt(built.bytes) as NonNullable<ReturnType<typeof readPsbt>>
    expect(attachProof(tx, 0, segwit)).toBe(true)
    expect(viewInput(tx, 0)).toMatchObject({ proof: 'previous-transaction', amount: 100_000n })
    // The witnesses prove nothing the id does not, and would only make the request larger.
    expect(RawTx.encode(tx.getInput(0).nonWitnessUtxo as Parameters<typeof RawTx.encode>[0])).toEqual(plain.raw)
  })

  it('counts a taproot amount as unproven beside a segwit v0 input, and as proven beside taproot inputs only', () => {
    const v0 = { script: ownScript(BIP84(0), 'p2wpkh'), amount: 100_000n, proof: true }
    const tr = { script: ownScript(BIP86(0), 'p2tr'), amount: 100_000n, path: BIP86(0), kind: 'p2tr' as const }
    expect(viewInputsForFee(readPsbt(buildPsbt([v0, tr], [pay]).bytes) as NonNullable<ReturnType<typeof readPsbt>>).map((view) => view.proof)).toEqual(['previous-transaction', 'none'])
    expect(viewInputsForFee(readPsbt(buildPsbt([tr], [pay]).bytes) as NonNullable<ReturnType<typeof readPsbt>>).map((view) => view.proof)).toEqual(['taproot-commitment'])
  })
})

describe('the hash types the wallet signs', () => {
  it('signs a SegWit input with ALL, and one that names none', () => {
    expect(signsHashType('p2wpkh', undefined)).toBe(true)
    expect(signsHashType('p2wpkh', SigHash.ALL)).toBe(true)
  })

  it('signs a Taproot key-path input with DEFAULT or ALL, and one that names none', () => {
    expect(signsHashType('p2tr', undefined)).toBe(true)
    expect(signsHashType('p2tr', SigHash.DEFAULT)).toBe(true)
    expect(signsHashType('p2tr', SigHash.ALL)).toBe(true)
  })

  it('signs nothing that commits to less than the whole transaction, nor DEFAULT on a SegWit input, nor a type nobody defined', () => {
    for (const type of [SigHash.NONE, SigHash.SINGLE, SigHash.ALL_ANYONECANPAY, SigHash.NONE_ANYONECANPAY, SigHash.SINGLE_ANYONECANPAY, 0x04, 0xff]) {
      expect(signsHashType('p2wpkh', type), `p2wpkh ${String(type)}`).toBe(false)
      expect(signsHashType('p2tr', type), `p2tr ${String(type)}`).toBe(false)
    }
    expect(signsHashType('p2wpkh', SigHash.DEFAULT)).toBe(false)
  })
})
