import { hex } from '@scure/base'
import { SigHash } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import { checkPsbtAnswer } from '../psbt-answer.js'
import { readPsbt } from '../psbt-inspect.js'
import { OWNED, OWNED_TAPROOT, digestV0, ecdsaOver, edited, honest, keyAt, pubAt, schnorrOver, withPartial, withWitness } from './answer-fixtures.js'
import { BIP84, BIP86, buildPsbt, ownScript } from './psbt-fixtures.js'

const destination = ownScript(BIP84(30), 'p2wpkh')
const pays = [{ script: destination, amount: 90_000n }]
const spend = (index = 0, over: Record<string, unknown> = {}) => ({ script: ownScript(BIP84(index), 'p2wpkh'), amount: 100_000n, proof: true, path: BIP84(index), kind: 'p2wpkh' as const, ...over })
const taproot = (index = 0, over: Record<string, unknown> = {}) => ({ script: ownScript(BIP86(index), 'p2tr'), amount: 100_000n, path: BIP86(index), kind: 'p2tr' as const, ...over })
/** An input of somebody else's: no key of the person's, no origin. */
const foreign = (over: Record<string, unknown> = {}) => ({ script: ownScript(BIP84(500), 'p2wpkh'), amount: 50_000n, proof: true, ...over })

const refused = (sent: Uint8Array, answer: Uint8Array, owned = OWNED): string => {
  const verdict = checkPsbtAnswer(sent, owned, answer)
  return verdict.ok ? 'accepted' : verdict.reason
}

/** Whose a refusal is, with its reason: `answer:` is the Account's, `request:` is nobody's because the request could not be judged. */
const blamed = (sent: Uint8Array, answer: Uint8Array, owned = OWNED): string => {
  const verdict = checkPsbtAnswer(sent, owned, answer)
  return verdict.ok ? 'accepted' : `${verdict.side}:${verdict.reason}`
}

/** What the answer's signature on `index` is, written as an Account that did not finalize would: a partial signature by the key at `path`. */
function partialBy (sent: Uint8Array, index: number, path: string, hashType: number, high = false): Uint8Array {
  const tx = readPsbt(sent)
  if (tx === null) throw new Error('not a PSBT')
  return withPartial(sent, index, pubAt(path), ecdsaOver(digestV0(tx, index, pubAt(path), hashType), keyAt(path), hashType, high))
}

describe('an honest answer', () => {
  it('is the carried PSBT with the signature written in and finalized, and the transaction it gives is the signer\'s', () => {
    const sent = buildPsbt([spend(0)], pays).bytes
    const answer = honest(sent)
    const verdict = checkPsbtAnswer(sent, OWNED, answer)
    expect(verdict.ok).toBe(true)
    if (!verdict.ok) return
    const signersTx = readPsbt(answer)?.extract()
    expect(verdict.txHex).toBe(hex.encode(signersTx ?? new Uint8Array()))
    expect(readPsbt(verdict.psbt)?.getInput(0).finalScriptWitness).toHaveLength(2)
  })

  it('is the same for a Taproot key-path spend', () => {
    const sent = buildPsbt([taproot(0)], pays).bytes
    const answer = honest(sent, BIP86(0))
    const verdict = checkPsbtAnswer(sent, OWNED_TAPROOT, answer)
    expect(verdict.ok && verdict.txHex).toBe(hex.encode(readPsbt(answer)?.extract() ?? new Uint8Array()))
    expect(verdict.ok && readPsbt(verdict.psbt)?.getInput(0).finalScriptWitness).toHaveLength(1)
  })

  it('is accepted for a Taproot input whose own sighash type is ALL, signed with the 65-byte form', () => {
    const sent = buildPsbt([taproot(0, { sighashType: SigHash.ALL })], pays).bytes
    const verdict = checkPsbtAnswer(sent, OWNED_TAPROOT, honest(sent, BIP86(0)))
    expect(verdict.ok).toBe(true)
  })

  it('signs the person\'s change key and every own input, and the owned set is all the answer needs to name them', () => {
    const sent = buildPsbt([spend(0), spend(0, { path: BIP84(0, 1), script: ownScript(BIP84(0, 1), 'p2wpkh') })], pays).bytes
    const verdict = checkPsbtAnswer(sent, OWNED, honest(sent))
    expect(verdict.ok && verdict.txHex).not.toBeNull()
  })

  it('gives the PSBT and no transaction while an input of another party is unsigned', () => {
    const sent = buildPsbt([spend(0), foreign()], pays).bytes
    const verdict = checkPsbtAnswer(sent, OWNED, honest(sent))
    expect(verdict.ok && verdict.txHex).toBeNull()
    expect(verdict.ok && readPsbt(verdict.psbt)?.getInput(0).finalScriptWitness).toHaveLength(2)
    expect(verdict.ok && readPsbt(verdict.psbt)?.getInput(1).finalScriptWitness).toBeUndefined()
  })

  it('finalizes a partial signature, and gives the transaction the signer\'s witness gives', () => {
    const sent = buildPsbt([spend(0)], pays).bytes
    const partial = partialBy(sent, 0, BIP84(0), SigHash.ALL)
    const verdict = checkPsbtAnswer(sent, OWNED, partial)
    expect(verdict.ok).toBe(true)
    const input = verdict.ok ? readPsbt(verdict.psbt)?.getInput(0) : undefined
    expect(input?.finalScriptWitness).toHaveLength(2)
    expect(input?.partialSig).toBeUndefined()
  })

  it('finalizes the witness an Account finished on its own, by the same route', () => {
    const sent = buildPsbt([spend(0)], pays).bytes
    const tx = readPsbt(sent)
    if (tx === null) throw new Error('not a PSBT')
    const signature = ecdsaOver(digestV0(tx, 0, pubAt(BIP84(0)), SigHash.ALL), keyAt(BIP84(0)), SigHash.ALL)
    const viaWitness = checkPsbtAnswer(sent, OWNED, withWitness(sent, 0, [signature, pubAt(BIP84(0))]))
    const viaPartial = checkPsbtAnswer(sent, OWNED, withPartial(sent, 0, pubAt(BIP84(0)), signature))
    expect(viaWitness.ok && viaWitness.txHex).toBe(viaPartial.ok ? viaPartial.txHex : 'refused')
    expect(viaWitness.ok && viaWitness.txHex).not.toBeNull()
  })

  it('passes nothing the answer added beyond the checked signatures: not an unknown field, not another key origin, not a changed output', () => {
    const sent = buildPsbt([spend(0)], pays).bytes
    const padded = edited(partialBy(sent, 0, BIP84(0), SigHash.ALL), (tx) => {
      tx.updateInput(0, { unknown: [[{ type: 0xf0, key: Uint8Array.of(1) }, Uint8Array.of(2, 3)]], bip32Derivation: [[pubAt(BIP84(9)), { fingerprint: 7, path: [1, 2] }]] }, true)
      tx.updateOutput(0, { bip32Derivation: [[pubAt(BIP84(9)), { fingerprint: 7, path: [1] }]] })
    })
    const verdict = checkPsbtAnswer(sent, OWNED, padded)
    if (!verdict.ok) throw new Error(`refused: ${verdict.reason}`)
    const kept = readPsbt(verdict.psbt)
    expect(kept?.getInput(0).unknown).toBeUndefined()
    expect((kept?.getInput(0).bip32Derivation ?? []).some(([key]) => hex.encode(key) === hex.encode(pubAt(BIP84(9))))).toBe(false)
    expect(kept?.getOutput(0).bip32Derivation).toBeUndefined()
    expect(verdict.txHex).toBe(hex.encode(readPsbt(honest(sent))?.extract() ?? new Uint8Array()))
  })

  it('passes no changed prevout: the amount the carried PSBT states is the one the result states', () => {
    const sent = buildPsbt([spend(0, { proof: false })], pays).bytes
    const lied = edited(partialBy(sent, 0, BIP84(0), SigHash.ALL), (tx) => tx.updateInput(0, { witnessUtxo: { script: ownScript(BIP84(0), 'p2wpkh'), amount: 1n } }, true))
    expect(readPsbt(lied)?.getInput(0).witnessUtxo?.amount).toBe(1n)
    const verdict = checkPsbtAnswer(sent, OWNED, lied)
    expect(verdict.ok && readPsbt(verdict.psbt)?.getInput(0).witnessUtxo?.amount).toBe(100_000n)
  })

  it('passes no Taproot internal key the answer added when the carried PSBT had none, and still finalizes', () => {
    const sent = edited(buildPsbt([taproot(0)], pays).bytes, (tx) => tx.updateInput(0, { tapInternalKey: undefined } as never, true))
    expect(readPsbt(sent)?.getInput(0).tapInternalKey).toBeUndefined()
    const tx = readPsbt(sent)
    if (tx === null) throw new Error('not a PSBT')
    const internal = pubAt(BIP86(0)).slice(1)
    const answer = edited(sent, (copy) => copy.updateInput(0, { tapInternalKey: internal, tapKeySig: schnorrOver(tx, 0, keyAt(BIP86(0)), SigHash.DEFAULT) }, true))
    expect(readPsbt(answer)?.getInput(0).tapInternalKey).toBeDefined()
    const verdict = checkPsbtAnswer(sent, OWNED_TAPROOT, answer)
    expect(verdict.ok && readPsbt(verdict.psbt)?.getInput(0).tapInternalKey).toBeUndefined()
    expect(verdict.ok && verdict.txHex).not.toBeNull()
  })
})

describe('an answer for another transaction', () => {
  const sent = buildPsbt([spend(0)], pays).bytes
  const answer = honest(sent)

  it('is refused when an output amount, an output script, an added output, a time lock, a sequence or the version differs', () => {
    const changes: Array<[string, (tx: NonNullable<ReturnType<typeof readPsbt>>) => void]> = [
      ['an amount', (tx) => tx.updateOutput(0, { amount: 95_000n }, true)],
      ['a script', (tx) => tx.updateOutput(0, { script: ownScript(BIP84(31), 'p2wpkh') }, true)],
      ['an added output', (tx) => { tx.addOutput({ script: destination, amount: 1000n }, true) }]
    ]
    for (const [what, change] of changes) {
      const unsigned = edited(sent, change)
      expect(refused(sent, withPartial(unsigned, 0, pubAt(BIP84(0)), Uint8Array.of(1)), OWNED), what).toBe('altered')
    }
    expect(refused(sent, edited(answer, (tx) => tx.updateOutput(0, { amount: 95_000n }, true)))).toBe('altered')
    expect(refused(sent, edited(answer, (tx) => tx.updateOutput(0, { script: ownScript(BIP84(31), 'p2wpkh') }, true)))).toBe('altered')
  })

  it('is refused when the answer is not a PSBT, or has other inputs', () => {
    expect(refused(sent, new Uint8Array(20))).toBe('unreadable')
    expect(refused(sent, new Uint8Array())).toBe('unreadable')
    const bigger = buildPsbt([spend(0), foreign()], pays).bytes
    expect(refused(sent, honest(bigger))).toBe('altered')
    expect(refused(bigger, answer)).toBe('altered')
  })

  it('is refused when the time lock or an input\'s sequence differs', () => {
    const locked = buildPsbt([spend(0)], pays, { lockTime: 800_000 }).bytes
    expect(refused(sent, honest(locked))).toBe('altered')
    const sequenced = buildPsbt([spend(0, { sequence: 0xffffffff })], pays).bytes
    expect(refused(sent, honest(sequenced))).toBe('altered')
  })
})

describe('an answer that signs what it should not', () => {
  const sent = buildPsbt([spend(0)], pays).bytes

  it('is refused when it has no new signature: the carried PSBT back, or only what was there', () => {
    expect(refused(sent, sent)).toBe('nothing-new')
    const finished = honest(sent)
    expect(refused(finished, finished)).toBe('nothing-new')
  })

  it('is refused when the signature is by another key, in the witness or as a partial signature', () => {
    const tx = readPsbt(sent)
    if (tx === null) throw new Error('not a PSBT')
    const otherKey = BIP84(1)
    const signature = ecdsaOver(digestV0(tx, 0, pubAt(otherKey), SigHash.ALL), keyAt(otherKey), SigHash.ALL)
    expect(refused(sent, withPartial(sent, 0, pubAt(otherKey), signature))).toBe('form')
    expect(refused(sent, withWitness(sent, 0, [signature, pubAt(otherKey)]))).toBe('form')
  })

  it('is refused when the key is the input\'s but the signature is another key\'s', () => {
    const tx = readPsbt(sent)
    if (tx === null) throw new Error('not a PSBT')
    const digest = digestV0(tx, 0, pubAt(BIP84(0)), SigHash.ALL)
    expect(refused(sent, withPartial(sent, 0, pubAt(BIP84(0)), ecdsaOver(digest, keyAt(BIP84(1)), SigHash.ALL)))).toBe('signature')
    expect(refused(sent, withPartial(sent, 0, pubAt(BIP84(0)), ecdsaOver(new Uint8Array(32).fill(9), keyAt(BIP84(0)), SigHash.ALL)))).toBe('signature')
  })

  it('is refused when the signature commits to less than the whole transaction: NONE, SINGLE, ALL with ANYONECANPAY', () => {
    for (const type of [SigHash.NONE, SigHash.SINGLE, SigHash.ALL_ANYONECANPAY, SigHash.NONE_ANYONECANPAY]) {
      expect(refused(sent, partialBy(sent, 0, BIP84(0), type)), String(type)).toBe('sighash')
    }
  })

  it('is refused when the signature carries no hash type, or one that is not ALL, though the input names none', () => {
    const tx = readPsbt(sent)
    if (tx === null) throw new Error('not a PSBT')
    const digest = digestV0(tx, 0, pubAt(BIP84(0)), SigHash.ALL)
    const bare = ecdsaOver(digest, keyAt(BIP84(0)), SigHash.ALL).slice(0, -1)
    expect(refused(sent, withPartial(sent, 0, pubAt(BIP84(0)), bare))).not.toBe('accepted')
    expect(refused(sent, withPartial(sent, 0, pubAt(BIP84(0)), new Uint8Array()))).not.toBe('accepted')
  })

  it('is refused as the Account\'s when the signature\'s hash type is not ALL, whatever the input names', () => {
    const wanted = buildPsbt([spend(0, { sighashType: SigHash.ALL })], pays).bytes
    expect(blamed(wanted, partialBy(wanted, 0, BIP84(0), SigHash.ALL))).toBe('accepted')
    expect(blamed(wanted, partialBy(wanted, 0, BIP84(0), SigHash.NONE))).toBe('answer:sighash')
  })

  it('is refused when the signature has a high S, though it verifies', () => {
    expect(refused(sent, partialBy(sent, 0, BIP84(0), SigHash.ALL, true))).toBe('form')
  })

  it('is refused when the DER is not strict: a long-form length, trailing bytes, a padded or a negative integer, a stray byte', () => {
    const tx = readPsbt(sent)
    if (tx === null) throw new Error('not a PSBT')
    const good = ecdsaOver(digestV0(tx, 0, pubAt(BIP84(0)), SigHash.ALL), keyAt(BIP84(0)), SigHash.ALL)
    const der = good.slice(0, -1)
    const rLength = der[3] as number
    const r = der.slice(4, 4 + rLength)
    const s = der.slice(6 + rLength)
    const encode = (rBytes: Uint8Array, sBytes: Uint8Array, over: { lengthByte?: number[], tail?: number[] } = {}): Uint8Array => {
      const body = [0x02, rBytes.length, ...rBytes, 0x02, sBytes.length, ...sBytes, ...(over.tail ?? [])]
      return Uint8Array.of(0x30, ...(over.lengthByte ?? [body.length]), ...body, SigHash.ALL)
    }
    expect(refused(sent, withPartial(sent, 0, pubAt(BIP84(0)), encode(r, s)))).toBe('accepted')
    const shapes: Array<[string, Uint8Array]> = [
      ['a long-form length', encode(r, s, { lengthByte: [0x81, 2 + r.length + 2 + s.length] })],
      ['a byte after the integers', encode(r, s, { tail: [0x00] })],
      ['a padded r', encode(Uint8Array.of(0x00, ...r), s)],
      ['a negative r', encode(r[0] === 0x00 ? r.slice(1) : Uint8Array.of((r[0] as number) | 0x80, ...r.slice(1)), s)],
      ['a stray byte before the signature', Uint8Array.of(0x00, ...good)],
      ['a zero-length s', encode(r, new Uint8Array())]
    ]
    for (const [what, signature] of shapes) expect(refused(sent, withPartial(sent, 0, pubAt(BIP84(0)), signature)), what).toBe('form')
  })

  it('is refused when the witness is not exactly [signature, key]', () => {
    const tx = readPsbt(sent)
    if (tx === null) throw new Error('not a PSBT')
    const signature = ecdsaOver(digestV0(tx, 0, pubAt(BIP84(0)), SigHash.ALL), keyAt(BIP84(0)), SigHash.ALL)
    const key = pubAt(BIP84(0))
    expect(refused(sent, withWitness(sent, 0, [signature, key, Uint8Array.of(1)]))).toBe('form')
    expect(refused(sent, withWitness(sent, 0, [signature]))).toBe('form')
    expect(refused(sent, withWitness(sent, 0, [key, signature]))).toBe('form')
    expect(refused(sent, withWitness(sent, 0, [signature, key.slice(0, 32)]))).toBe('form')
  })

  it('is refused when a segwit input also gets a script signature', () => {
    const answer = edited(honest(sent), (tx) => tx.updateInput(0, { finalScriptSig: Uint8Array.of(0x01, 0x51) }, true))
    expect(refused(sent, answer)).toBe('form')
  })

  it('is refused when it signs an input of somebody else\'s', () => {
    const mixed = buildPsbt([spend(0), foreign()], pays).bytes
    const signedBoth = edited(honest(mixed), (tx) => {
      const other = readPsbt(partialBy(mixed, 1, BIP84(500), SigHash.ALL))
      tx.updateInput(1, { partialSig: other?.getInput(1).partialSig ?? [] }, true)
    })
    expect(refused(mixed, signedBoth)).toBe('not-own')
  })

  it('is refused when it signs an input of the person\'s that is not at this request\'s index, or any other address of the account', () => {
    const elsewhere = buildPsbt([spend(0), spend(1)], pays).bytes
    const answer = edited(honest(elsewhere), (tx) => {
      const other = readPsbt(partialBy(elsewhere, 1, BIP84(1), SigHash.ALL))
      tx.updateInput(1, { partialSig: other?.getInput(1).partialSig ?? [] }, true)
    })
    expect(refused(elsewhere, answer)).toBe('not-own')
    expect(refused(elsewhere, answer, [...OWNED, ownScript(BIP84(1), 'p2wpkh')])).toBe('accepted')
  })

  it('is refused when it signs an input the carried PSBT names no key origin for, though the script is the person\'s', () => {
    const bare = buildPsbt([spend(0, { path: undefined })], pays).bytes
    expect(refused(bare, partialBy(bare, 0, BIP84(0), SigHash.ALL))).toBe('no-origin')
    const other = buildPsbt([spend(0, { path: BIP84(3) })], pays).bytes
    expect(refused(other, partialBy(other, 0, BIP84(0), SigHash.ALL))).toBe('no-origin')
  })

  it('is refused whole when one of several signatures breaks a rule', () => {
    const two = buildPsbt([spend(0), spend(0, { path: BIP84(0, 1), script: ownScript(BIP84(0, 1), 'p2wpkh') })], pays).bytes
    const good = honest(two)
    expect(refused(two, good)).toBe('accepted')
    const second = readPsbt(partialBy(two, 1, BIP84(0, 1), SigHash.NONE))
    const spoiled = edited(good, (tx) => tx.updateInput(1, { finalScriptWitness: undefined, partialSig: second?.getInput(1).partialSig } as never, true))
    expect(refused(two, spoiled)).toBe('sighash')
  })

  it('is refused when it signs an input of a kind Orivon builds none of: a P2PKH input, or a Taproot script path', () => {
    const legacy = Uint8Array.of(0x76, 0xa9, 0x14, ...new Uint8Array(20).fill(8), 0x88, 0xac)
    const spendsLegacy = buildPsbt([spend(0), { script: legacy, amount: 40_000n }], pays).bytes
    const answer = edited(honest(spendsLegacy), (tx) => tx.updateInput(1, { finalScriptSig: Uint8Array.of(0x01, 0x51) }, true))
    expect(refused(spendsLegacy, answer)).toBe('unsupported-input')
    const viaScript = edited(honest(buildPsbt([taproot(0)], pays).bytes, BIP86(0)), (tx) => tx.updateInput(0, { tapKeySig: undefined, finalScriptWitness: undefined, tapScriptSig: [[{ pubKey: pubAt(BIP86(0)).slice(1), leafHash: new Uint8Array(32) }, new Uint8Array(64)]] } as never, true))
    expect(refused(buildPsbt([taproot(0)], pays).bytes, viaScript, OWNED_TAPROOT)).toBe('unsupported-input')
  })
})

describe('a Taproot answer', () => {
  const sent = buildPsbt([taproot(0)], pays).bytes
  const tx = readPsbt(sent)
  if (tx === null) throw new Error('not a PSBT')
  const keyPath = (signature: Uint8Array): Uint8Array => edited(sent, (copy) => copy.updateInput(0, { tapKeySig: signature }, true))

  it('is accepted with a 64-byte signature and with a 65-byte one ending in ALL', () => {
    expect(refused(sent, keyPath(schnorrOver(tx, 0, keyAt(BIP86(0)), SigHash.DEFAULT)), OWNED_TAPROOT)).toBe('accepted')
    expect(refused(sent, keyPath(schnorrOver(tx, 0, keyAt(BIP86(0)), SigHash.ALL)), OWNED_TAPROOT)).toBe('accepted')
  })

  it('is refused with a 65-byte signature that ends in the default type, or in any other', () => {
    const sixtyFour = schnorrOver(tx, 0, keyAt(BIP86(0)), SigHash.DEFAULT)
    expect(refused(sent, keyPath(Uint8Array.of(...sixtyFour, 0x00)), OWNED_TAPROOT)).toBe('sighash')
    for (const type of [SigHash.NONE, SigHash.SINGLE, SigHash.ALL_ANYONECANPAY]) {
      expect(refused(sent, keyPath(schnorrOver(tx, 0, keyAt(BIP86(0)), type)), OWNED_TAPROOT), String(type)).toBe('sighash')
    }
  })

  it('is refused with a signature of another length, or one that does not verify', () => {
    const good = schnorrOver(tx, 0, keyAt(BIP86(0)), SigHash.DEFAULT)
    const finished = (signature: Uint8Array): Uint8Array => edited(sent, (copy) => copy.updateInput(0, { finalScriptWitness: [signature] }, true))
    expect(refused(sent, finished(good.slice(0, 63)), OWNED_TAPROOT)).toBe('form')
    expect(refused(sent, finished(Uint8Array.of(...good, 1, 1)), OWNED_TAPROOT)).toBe('form')
    expect(refused(sent, finished(new Uint8Array()), OWNED_TAPROOT)).toBe('form')
    expect(refused(sent, keyPath(schnorrOver(tx, 0, keyAt(BIP86(1)), SigHash.DEFAULT)), OWNED_TAPROOT)).toBe('signature')
    const flipped = good.slice()
    flipped[10] = (flipped[10] ?? 0) ^ 1
    expect(refused(sent, keyPath(flipped), OWNED_TAPROOT)).toBe('signature')
  })

  it('is refused with a witness that is not exactly the signature', () => {
    const good = schnorrOver(tx, 0, keyAt(BIP86(0)), SigHash.DEFAULT)
    const withWitnessOf = (items: Uint8Array[]): Uint8Array => edited(sent, (copy) => copy.updateInput(0, { finalScriptWitness: items }, true))
    expect(refused(sent, withWitnessOf([good]), OWNED_TAPROOT)).toBe('accepted')
    expect(refused(sent, withWitnessOf([good, good]), OWNED_TAPROOT)).toBe('form')
    expect(refused(sent, withWitnessOf([good, Uint8Array.of(0x50, 1)]), OWNED_TAPROOT)).toBe('form')
  })

  it('is refused when the input names a sighash type that differs from the signature\'s', () => {
    const named = buildPsbt([taproot(0, { sighashType: SigHash.ALL })], pays).bytes
    const copy = readPsbt(named)
    if (copy === null) throw new Error('not a PSBT')
    const answer = (signature: Uint8Array): Uint8Array => edited(named, (edit) => edit.updateInput(0, { tapKeySig: signature }, true))
    expect(refused(named, answer(schnorrOver(copy, 0, keyAt(BIP86(0)), SigHash.DEFAULT)), OWNED_TAPROOT)).toBe('sighash')
    expect(refused(named, answer(schnorrOver(copy, 0, keyAt(BIP86(0)), SigHash.ALL)), OWNED_TAPROOT)).toBe('accepted')
  })

  it('is refused when an input of the transaction has no prevout the signature could commit to', () => {
    const full = buildPsbt([taproot(0), taproot(1, { script: ownScript(BIP86(0, 1), 'p2tr'), path: BIP86(0, 1) })], pays).bytes
    const answer = honest(full, BIP86(0))
    const missing = buildPsbt([taproot(0), taproot(1, { script: ownScript(BIP86(0, 1), 'p2tr'), path: BIP86(0, 1), noWitnessUtxo: true })], pays).bytes
    expect(refused(full, answer, OWNED_TAPROOT)).toBe('accepted')
    expect(blamed(missing, answer, OWNED_TAPROOT)).toBe('request:missing-prevout')
  })

  it('is refused when the carried PSBT names no origin for the key, or names another key', () => {
    const bare = buildPsbt([taproot(0, { path: undefined })], pays).bytes
    const bareTx = readPsbt(bare)
    const other = buildPsbt([taproot(0, { path: BIP86(3) })], pays).bytes
    const otherTx = readPsbt(other)
    if (bareTx === null || otherTx === null) throw new Error('not a PSBT')
    const withKeySig = (psbt: Uint8Array, tx: NonNullable<ReturnType<typeof readPsbt>>): Uint8Array => edited(psbt, (copy) => copy.updateInput(0, { tapKeySig: schnorrOver(tx, 0, keyAt(BIP86(0)), SigHash.DEFAULT) }, true))
    expect(refused(bare, withKeySig(bare, bareTx), OWNED_TAPROOT)).toBe('no-origin')
    expect(refused(other, withKeySig(other, otherTx), OWNED_TAPROOT)).toBe('no-origin')
  })

  it('is refused whole when a good key-path signature comes with a partial signature or a script', () => {
    const good = schnorrOver(tx, 0, keyAt(BIP86(0)), SigHash.DEFAULT)
    const mixed = edited(keyPath(good), (copy) => copy.updateInput(0, { partialSig: [[pubAt(BIP86(0)), Uint8Array.of(1, 2, 3)]] }, true))
    expect(refused(sent, mixed, OWNED_TAPROOT)).toBe('form')
    const scripted = edited(keyPath(good), (copy) => copy.updateInput(0, { finalScriptSig: Uint8Array.of(0x01, 0x51) }, true))
    expect(refused(sent, scripted, OWNED_TAPROOT)).toBe('form')
  })

  it('is refused when the signature is a partial one for an ECDSA key on a Taproot input', () => {
    const wrong = edited(sent, (copy) => copy.updateInput(0, { partialSig: [[pubAt(BIP86(0)), Uint8Array.of(1, 2, 3)]] }, true))
    expect(refused(sent, wrong, OWNED_TAPROOT)).toBe('form')
  })

  it('is refused for a P2WPKH request\'s owned set: a script of another kind is not the person\'s for this request', () => {
    expect(refused(sent, keyPath(schnorrOver(tx, 0, keyAt(BIP86(0)), SigHash.DEFAULT)), OWNED)).toBe('not-own')
  })
})

describe('a request that cannot be judged', () => {
  const sent = buildPsbt([spend(0)], pays).bytes

  it('is the request\'s when the carried PSBT is not one the wallet reads, whatever the answer is', () => {
    for (const unreadable of [new Uint8Array(), new Uint8Array(20), Uint8Array.from({ length: 90 }, (_, at) => at)]) {
      expect(blamed(unreadable, honest(sent))).toBe('request:request-unreadable')
      expect(blamed(unreadable, unreadable)).toBe('request:request-unreadable')
    }
  })

  it('is the answer\'s, and not the request\'s, when only the answer is not a PSBT', () => {
    expect(blamed(sent, new Uint8Array(20))).toBe('answer:unreadable')
  })

  it('is the request\'s when the input the answer signs names a hash type the wallet signs none of, whether or not the answer signs that type', () => {
    const named = buildPsbt([spend(0, { sighashType: SigHash.NONE })], pays).bytes
    expect(blamed(named, partialBy(named, 0, BIP84(0), SigHash.NONE))).toBe('request:sighash-asked')
    expect(blamed(named, partialBy(named, 0, BIP84(0), SigHash.ALL))).toBe('request:sighash-asked')
    const single = buildPsbt([taproot(0, { sighashType: SigHash.SINGLE })], pays).bytes
    const tx = readPsbt(single)
    if (tx === null) throw new Error('not a PSBT')
    const signed = edited(single, (copy) => copy.updateInput(0, { tapKeySig: schnorrOver(tx, 0, keyAt(BIP86(0)), SigHash.DEFAULT) }, true))
    expect(blamed(single, signed, OWNED_TAPROOT)).toBe('request:sighash-asked')
  })

  it('is the request\'s when an input the answer signs has no amount, or states two that contradict', () => {
    const bare = buildPsbt([spend(0, { noWitnessUtxo: true })], pays).bytes
    expect(blamed(bare, edited(bare, (tx) => tx.updateInput(0, { partialSig: [[pubAt(BIP84(0)), Uint8Array.of(1)]] }, true)))).toBe('request:missing-prevout')
    const contradicting = buildPsbt([spend(0, { proof: true, claimed: { script: ownScript(BIP84(0), 'p2wpkh'), amount: 1n } })], pays).bytes
    expect(blamed(contradicting, edited(contradicting, (tx) => tx.updateInput(0, { partialSig: [[pubAt(BIP84(0)), Uint8Array.of(1)]] }, true)))).toBe('request:missing-prevout')
  })

  it('leaves a request the wallet could judge to the answer: the same inputs, signed wrongly, are the Account\'s', () => {
    const named = buildPsbt([spend(0, { sighashType: SigHash.ALL })], pays).bytes
    const tx = readPsbt(named)
    if (tx === null) throw new Error('not a PSBT')
    const wrongKey = ecdsaOver(digestV0(tx, 0, pubAt(BIP84(0)), SigHash.ALL), keyAt(BIP84(1)), SigHash.ALL)
    expect(blamed(named, withPartial(named, 0, pubAt(BIP84(0)), wrongKey))).toBe('answer:signature')
    expect(blamed(named, named)).toBe('answer:nothing-new')
  })
})
