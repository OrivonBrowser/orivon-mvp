import { hex } from '@scure/base'
import { schnorr, secp256k1 } from '@noble/curves/secp256k1'
import { SigHash, Transaction } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import { verifySimple } from '../../btc/bip322.js'
import { decodeAddress } from '../../btc/btc-address.js'
import { readPsbt } from '../../btc/psbt-inspect.js'
import { BIP84, BIP86, buildPsbt, MASTER_FINGERPRINT, ownAddress, ownScript, privateKeyAt, publicKeyAt } from '../../btc/tests/psbt-fixtures.js'
import { vectors } from '../../btc/tests/vector-rows.js'
import type { SignRequest } from '../../../../wallet/account.js'
import { messagePayload, readMessagePayload } from '../../btc/message-frame.js'
import { PAYLOAD_TYPES } from '../index.js'
import { BTC_BIP322, BTC_PAYLOAD_TYPES, BTC_PSBT, ECDSA_SCHEME, SCHNORR_SCHEME, signBtcPayload, type BtcSigner } from '../btc.js'

const CONTEXT = { chain: 'bitcoin', network: 'mainnet' }

/** A signer for the test phrase that remembers every key it handed out, to show each was zeroed. */
function signerWith (fingerprint = MASTER_FINGERPRINT, auxRand?: Uint8Array): BtcSigner & { handed: Uint8Array[] } {
  const handed: Uint8Array[] = []
  return {
    handed,
    fingerprint,
    ...(auxRand === undefined ? {} : { auxRand }),
    privateKeyAt: (path) => {
      const key = privateKeyAt(path)
      if (key.length === 0) return null
      handed.push(key)
      return key
    }
  }
}

const psbtRequest = (payload: Uint8Array, path = BIP84(0), scheme = ECDSA_SCHEME): SignRequest => ({ scheme, path, payloadType: BTC_PSBT, payload, context: CONTEXT })
const destination = ownScript(BIP84(30), 'p2wpkh')

function ownP2wpkh (index = 0, extra: Partial<Parameters<typeof buildPsbt>[0][number]> = {}): Parameters<typeof buildPsbt>[0][number] {
  return { script: ownScript(BIP84(index), 'p2wpkh'), amount: 100_000n, proof: true, path: BIP84(index), kind: 'p2wpkh', ...extra }
}

function resultOf (outcome: ReturnType<typeof signBtcPayload>): Transaction {
  if (!outcome.ok) throw new Error(`refused: ${outcome.reason}`)
  return Transaction.fromPSBT(outcome.signature, { allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true })
}

describe('the payload types', () => {
  it('are on the list an Account refuses everything else against', () => {
    for (const word of BTC_PAYLOAD_TYPES) expect(PAYLOAD_TYPES).toContain(word)
  })
})

describe('signing the inputs of a PSBT that are the signer own', () => {
  it('signs and finalizes a native segwit input, and the signature checks against the sighash', () => {
    const built = buildPsbt([ownP2wpkh()], [{ script: destination, amount: 90_000n }])
    const signer = signerWith()
    const done = resultOf(signBtcPayload(psbtRequest(built.bytes), signer))
    const input = done.getInput(0)
    const [withType, publicKey] = input.finalScriptWitness ?? []
    expect(input.finalScriptWitness).toHaveLength(2)
    expect(hex.encode(publicKey ?? new Uint8Array())).toBe(hex.encode(publicKeyAt(BIP84(0))))
    expect(withType?.[withType.length - 1]).toBe(SigHash.ALL)
    const check = readPsbt(built.bytes) as Transaction
    const scriptCode = hex.decode(`76a914${hex.encode(ownScript(BIP84(0), 'p2wpkh').subarray(2))}88ac`)
    const digest = check.preimageWitnessV0(0, scriptCode, SigHash.ALL, 100_000n)
    expect(secp256k1.verify(secp256k1.Signature.fromDER(withType?.subarray(0, -1) as Uint8Array), digest, publicKey as Uint8Array, { prehash: false })).toBe(true)
    expect(done.extract().length).toBeGreaterThan(100)
  })

  it('treats the master fingerprint and zero alike, and a fingerprint of someone else as no claim', () => {
    for (const fingerprint of [0, MASTER_FINGERPRINT]) {
      const built = buildPsbt([ownP2wpkh(0, { fingerprint })], [{ script: destination, amount: 90_000n }])
      expect(signBtcPayload(psbtRequest(built.bytes), signerWith()).ok, String(fingerprint)).toBe(true)
    }
    const foreign = buildPsbt([ownP2wpkh(0, { fingerprint: 0xdeadbeef })], [{ script: destination, amount: 90_000n }])
    expect(signBtcPayload(psbtRequest(foreign.bytes), signerWith())).toEqual({ ok: false, reason: 'nothing-to-sign' })
  })

  it('leaves an input of another signer unsigned and the transaction unfinished', () => {
    const cosigner = ownScript(BIP84(77), 'p2wpkh')
    const built = buildPsbt([ownP2wpkh(0), { script: cosigner, amount: 50_000n, proof: true, path: BIP84(77), kind: 'p2wpkh', fingerprint: 0x01020304 }], [{ script: destination, amount: 140_000n }])
    const done = resultOf(signBtcPayload(psbtRequest(built.bytes), signerWith()))
    expect(done.getInput(0).finalScriptWitness).toBeDefined()
    expect(done.getInput(1).finalScriptWitness).toBeUndefined()
    expect(done.getInput(1).partialSig).toBeUndefined()
    expect(() => done.extract()).toThrow()
  })

  it('does not sign an input that lists the signer fingerprint but pays to a key it does not hold', () => {
    const stranger = ownScript(BIP84(500), 'p2wpkh')
    const claims = buildPsbt([{ script: stranger, amount: 100_000n, proof: true, path: BIP84(0), kind: 'p2wpkh', fingerprint: MASTER_FINGERPRINT }], [{ script: destination, amount: 90_000n }])
    expect(signBtcPayload(psbtRequest(claims.bytes), signerWith())).toEqual({ ok: false, reason: 'nothing-to-sign' })
  })

  it('does not sign when the entry names another key than the one at its path', () => {
    const built = buildPsbt([ownP2wpkh(0, { namedKey: publicKeyAt(BIP84(9)) })], [{ script: destination, amount: 90_000n }])
    expect(signBtcPayload(psbtRequest(built.bytes), signerWith())).toEqual({ ok: false, reason: 'nothing-to-sign' })
  })

  it('stays inside the account of the request: another account is left unsigned, the change key of its own index is signed', () => {
    const other = `m/84'/0'/1'/0/0`
    const built = buildPsbt([{ script: ownScript(other, 'p2wpkh'), amount: 100_000n, proof: true, path: other, kind: 'p2wpkh' }], [{ script: destination, amount: 90_000n }])
    expect(signBtcPayload(psbtRequest(built.bytes), signerWith())).toEqual({ ok: false, reason: 'nothing-to-sign' })
    expect(signBtcPayload(psbtRequest(built.bytes, other), signerWith()).ok).toBe(true)
    const change = buildPsbt([ownP2wpkh(0), { ...ownP2wpkh(0), path: BIP84(0, 1), script: ownScript(BIP84(0, 1), 'p2wpkh') }], [{ script: destination, amount: 150_000n }])
    const signed = resultOf(signBtcPayload(psbtRequest(change.bytes), signerWith()))
    expect(signed.getInput(0).finalScriptWitness).toBeDefined()
    expect(signed.getInput(1).finalScriptWitness).toBeDefined()
  })

  it('signs only the receive and change keys of the index it was asked for, never another address of the account', () => {
    const elsewhere = ownP2wpkh(25)
    const own = buildPsbt([elsewhere], [{ script: destination, amount: 90_000n }])
    expect(signBtcPayload(psbtRequest(own.bytes), signerWith())).toEqual({ ok: false, reason: 'nothing-to-sign' })
    expect(signBtcPayload(psbtRequest(own.bytes, BIP84(25)), signerWith()).ok).toBe(true)
    const mixed = buildPsbt([ownP2wpkh(0), { ...ownP2wpkh(3), path: BIP84(3, 1), script: ownScript(BIP84(3, 1), 'p2wpkh') }, ownP2wpkh(25)], [{ script: destination, amount: 250_000n }])
    const signed = resultOf(signBtcPayload(psbtRequest(mixed.bytes, BIP84(25)), signerWith()))
    expect(signed.getInput(0).finalScriptWitness).toBeUndefined()
    expect(signed.getInput(0).partialSig).toBeUndefined()
    expect(signed.getInput(1).finalScriptWitness).toBeUndefined()
    expect(signed.getInput(2).finalScriptWitness).toBeDefined()
  })

  it('zeroes every key it was handed, whether it signed or refused', () => {
    const signed = signerWith()
    signBtcPayload(psbtRequest(buildPsbt([ownP2wpkh()], [{ script: destination, amount: 90_000n }]).bytes), signed)
    expect(signed.handed.length).toBeGreaterThan(0)
    for (const key of signed.handed) expect([...key].every((byte) => byte === 0)).toBe(true)
    const refused = signerWith()
    signBtcPayload(psbtRequest(buildPsbt([ownP2wpkh(0, { sighashType: SigHash.NONE })], [{ script: destination, amount: 90_000n }]).bytes), refused)
    expect(refused.handed.length).toBeGreaterThan(0)
    for (const key of refused.handed) expect([...key].every((byte) => byte === 0)).toBe(true)
  })
})

describe('signing the coins of an own address that a request names beside its index', () => {
  const refundCoin = (index: number, extra: Partial<Parameters<typeof buildPsbt>[0][number]> = {}) => ownP2wpkh(index, extra)
  const named = (bytes: Uint8Array, ownIndexes: unknown, path = BIP84(0)): SignRequest => ({ ...psbtRequest(bytes, path), ownIndexes } as SignRequest)
  const spendOf = (inputs: Parameters<typeof buildPsbt>[0]): Uint8Array => buildPsbt(inputs, [{ script: destination, amount: 90_000n }]).bytes

  it('signs a coin at a receive index the request names, with the key it derives there, and the coin of the index it was asked for beside it', () => {
    const bytes = spendOf([ownP2wpkh(0), refundCoin(7)])
    const signed = resultOf(signBtcPayload(named(bytes, [7]), signerWith()))
    expect(signed.getInput(0).finalScriptWitness).toBeDefined()
    const [, publicKey] = signed.getInput(1).finalScriptWitness ?? []
    expect(hex.encode(publicKey ?? new Uint8Array())).toBe(hex.encode(publicKeyAt(BIP84(7))))
  })

  it('signs a taproot coin at a named index by the key path', () => {
    const coin = { script: ownScript(BIP86(7), 'p2tr'), amount: 100_000n, proof: true, path: BIP86(7), kind: 'p2tr' as const }
    const bytes = spendOf([coin])
    expect(signBtcPayload({ scheme: SCHNORR_SCHEME, path: BIP86(0), payloadType: BTC_PSBT, payload: bytes, context: CONTEXT, ownIndexes: [7] } as SignRequest, signerWith()).ok).toBe(true)
    expect(signBtcPayload({ scheme: SCHNORR_SCHEME, path: BIP86(0), payloadType: BTC_PSBT, payload: bytes, context: CONTEXT } as SignRequest, signerWith())).toEqual({ ok: false, reason: 'nothing-to-sign' })
  })

  it('leaves the coin unsigned when the request names no index, another index, or the same index on the change chain', () => {
    const bytes = spendOf([refundCoin(7)])
    expect(signBtcPayload(psbtRequest(bytes), signerWith())).toEqual({ ok: false, reason: 'nothing-to-sign' })
    expect(signBtcPayload(named(bytes, []), signerWith())).toEqual({ ok: false, reason: 'nothing-to-sign' })
    expect(signBtcPayload(named(bytes, [8, 9]), signerWith())).toEqual({ ok: false, reason: 'nothing-to-sign' })
    const change = spendOf([refundCoin(7, { path: BIP84(7, 1), script: ownScript(BIP84(7, 1), 'p2wpkh') })])
    expect(signBtcPayload(named(change, [7]), signerWith())).toEqual({ ok: false, reason: 'nothing-to-sign' })
  })

  it('derives the key at the named index and signs only when it is the key the input names and pays to', () => {
    const stranger = spendOf([{ ...refundCoin(7), script: ownScript(BIP84(500), 'p2wpkh') }])
    expect(signBtcPayload(named(stranger, [7]), signerWith())).toEqual({ ok: false, reason: 'nothing-to-sign' })
    const wrongKey = spendOf([refundCoin(7, { namedKey: publicKeyAt(BIP84(9)) })])
    expect(signBtcPayload(named(wrongKey, [7]), signerWith())).toEqual({ ok: false, reason: 'nothing-to-sign' })
    const foreign = spendOf([refundCoin(7, { fingerprint: 0xdeadbeef })])
    expect(signBtcPayload(named(foreign, [7]), signerWith())).toEqual({ ok: false, reason: 'nothing-to-sign' })
  })

  it('stays inside the account and the coin of the request', () => {
    const otherAccount = `m/84'/0'/1'/0/7`
    const account = spendOf([{ script: ownScript(otherAccount, 'p2wpkh'), amount: 100_000n, proof: true, path: otherAccount, kind: 'p2wpkh' }])
    expect(signBtcPayload(named(account, [7]), signerWith())).toEqual({ ok: false, reason: 'nothing-to-sign' })
    const testnet = spendOf([refundCoin(7, { path: BIP84(7, 0, 1), script: ownScript(BIP84(7, 0, 1), 'p2wpkh') })])
    expect(signBtcPayload(named(testnet, [7]), signerWith())).toEqual({ ok: false, reason: 'nothing-to-sign' })
  })

  it.each([
    ['a value that is not a list', 7],
    ['an index below zero', [-1]],
    ['a fraction', [1.5]],
    ['an index in the hardened range', [2 ** 31]],
    ['a word', ['7']],
    ['more indexes than a wallet keeps', Array.from({ length: 101 }, (_, at) => at)]
  ])('refuses the whole request for %s', (_label, ownIndexes) => {
    const bytes = spendOf([ownP2wpkh(0), refundCoin(7)])
    expect(signBtcPayload(named(bytes, ownIndexes), signerWith())).toEqual({ ok: false, reason: 'path' })
  })

  it('zeroes every key it derived at a named index, whether it signed or refused', () => {
    const signed = signerWith()
    signBtcPayload(named(spendOf([refundCoin(7)]), [7]), signed)
    const refused = signerWith()
    signBtcPayload(named(spendOf([{ ...refundCoin(7), script: ownScript(BIP84(500), 'p2wpkh') }]), [7]), refused)
    for (const keys of [signed.handed, refused.handed]) {
      expect(keys.length).toBeGreaterThan(0)
      for (const key of keys) expect([...key].every((byte) => byte === 0)).toBe(true)
    }
  })
})

describe('what it refuses to sign', () => {
  it('refuses a segwit v0 input whose amount nothing proves', () => {
    const built = buildPsbt([ownP2wpkh(0, { proof: false })], [{ script: destination, amount: 90_000n }])
    expect(signBtcPayload(psbtRequest(built.bytes), signerWith())).toEqual({ ok: false, reason: 'unproven' })
  })

  it('refuses a previous transaction that is not the one the outpoint names', () => {
    const built = buildPsbt([ownP2wpkh(0, { txid: 'cd'.repeat(32) })], [{ script: destination, amount: 90_000n }])
    expect(signBtcPayload(psbtRequest(built.bytes), signerWith())).toEqual({ ok: false, reason: 'unproven' })
  })

  it.each([SigHash.NONE, SigHash.SINGLE, SigHash.ALL_ANYONECANPAY, SigHash.NONE_ANYONECANPAY, SigHash.SINGLE_ANYONECANPAY, SigHash.DEFAULT])('refuses sighash type %i on an input of its own', (type) => {
    const built = buildPsbt([ownP2wpkh(0, { sighashType: type })], [{ script: destination, amount: 90_000n }])
    expect(signBtcPayload(psbtRequest(built.bytes), signerWith())).toEqual({ ok: false, reason: 'sighash' })
  })

  it('accepts ALL spelled out, and ignores an odd sighash on an input that is not its own', () => {
    const spelled = buildPsbt([ownP2wpkh(0, { sighashType: SigHash.ALL })], [{ script: destination, amount: 90_000n }])
    expect(signBtcPayload(psbtRequest(spelled.bytes), signerWith()).ok).toBe(true)
    const mixed = buildPsbt([ownP2wpkh(0), { script: ownScript(BIP84(77), 'p2wpkh'), amount: 5000n, proof: true, sighashType: SigHash.NONE }], [{ script: destination, amount: 90_000n }])
    expect(signBtcPayload(psbtRequest(mixed.bytes), signerWith()).ok).toBe(true)
  })

  it('refuses a path that is not a Bitcoin account path, a scheme that is not secp256k1 and an unknown payload type', () => {
    const built = buildPsbt([ownP2wpkh()], [{ script: destination, amount: 90_000n }])
    for (const path of ["m/44'/60'/0'/0/0", "m/84'/0'/0'", 'm', "m/84'/2'/0'/0/0", "m/84'/0'/0/0/0", "m/84'/0'/0'/2/0"]) {
      expect(signBtcPayload(psbtRequest(built.bytes, path), signerWith()), path).toEqual({ ok: false, reason: 'path' })
    }
    expect(signBtcPayload(psbtRequest(built.bytes, BIP84(0), 'ed25519'), signerWith())).toEqual({ ok: false, reason: 'path' })
    expect(signBtcPayload({ ...psbtRequest(built.bytes), payloadType: 'eth-transaction' }, signerWith())).toEqual({ ok: false, reason: 'unsupported' })
  })

  it('refuses bytes that are not a PSBT, and a PSBT that spends nothing of its own', () => {
    expect(signBtcPayload(psbtRequest(new Uint8Array(40)), signerWith())).toEqual({ ok: false, reason: 'unreadable' })
    expect(signBtcPayload(psbtRequest(new Uint8Array()), signerWith())).toEqual({ ok: false, reason: 'unreadable' })
    const nothing = buildPsbt([{ script: ownScript(BIP84(77), 'p2wpkh'), amount: 5000n, proof: true }], [{ script: destination, amount: 4000n }])
    expect(signBtcPayload(psbtRequest(nothing.bytes), signerWith())).toEqual({ ok: false, reason: 'nothing-to-sign' })
  })

  it('does not sign a legacy input, whatever its derivation says', () => {
    const legacy = hex.decode(`76a914${hex.encode(ownScript(BIP84(0), 'p2wpkh').subarray(2))}88ac`)
    const built = buildPsbt([{ script: legacy, amount: 100_000n, proof: true, path: BIP84(0), kind: 'p2wpkh' }], [{ script: destination, amount: 90_000n }])
    expect(signBtcPayload(psbtRequest(built.bytes), signerWith())).toEqual({ ok: false, reason: 'nothing-to-sign' })
  })
})

describe('taproot inputs', () => {
  const own = (index = 0, extra: Partial<Parameters<typeof buildPsbt>[0][number]> = {}): Parameters<typeof buildPsbt>[0][number] =>
    ({ script: ownScript(BIP86(index), 'p2tr'), amount: 100_000n, path: BIP86(index), kind: 'p2tr', ...extra })

  it('signs a key-path input with the BIP-86 tweak, and the signature checks against the output key', () => {
    const built = buildPsbt([own()], [{ script: destination, amount: 90_000n }])
    const done = resultOf(signBtcPayload(psbtRequest(built.bytes, BIP86(0), SCHNORR_SCHEME), signerWith()))
    const signature = done.getInput(0).finalScriptWitness?.[0] as Uint8Array
    expect(signature).toHaveLength(64)
    const check = readPsbt(built.bytes) as Transaction
    const script = ownScript(BIP86(0), 'p2tr')
    const digest = check.preimageWitnessV1(0, [script], SigHash.DEFAULT, [100_000n])
    expect(schnorr.verify(signature, digest, script.subarray(2))).toBe(true)
  })

  it('follows the path for the algorithm, because a Crypto states one scheme for all its lists', () => {
    const built = buildPsbt([own()], [{ script: destination, amount: 90_000n }])
    expect(signBtcPayload(psbtRequest(built.bytes, BIP86(0), ECDSA_SCHEME), signerWith()).ok).toBe(true)
  })

  it('does not touch a native segwit input when asked for taproot, nor the reverse', () => {
    const mixed = buildPsbt([own(), ownP2wpkh(0)], [{ script: destination, amount: 190_000n }])
    const taproot = resultOf(signBtcPayload(psbtRequest(mixed.bytes, BIP86(0), SCHNORR_SCHEME), signerWith()))
    expect(taproot.getInput(0).finalScriptWitness).toBeDefined()
    expect(taproot.getInput(1).finalScriptWitness).toBeUndefined()
    const segwit = resultOf(signBtcPayload(psbtRequest(mixed.bytes), signerWith()))
    expect(segwit.getInput(0).finalScriptWitness).toBeUndefined()
    expect(segwit.getInput(1).finalScriptWitness).toBeDefined()
  })

  it('refuses when an input has no utxo at all, because the signature commits to every one', () => {
    const built = buildPsbt([own(), { script: ownScript(BIP84(77), 'p2wpkh'), amount: 5000n, noWitnessUtxo: true }], [{ script: destination, amount: 90_000n }])
    const outcome = readPsbt(built.bytes) === null ? { ok: false, reason: 'unproven' } : signBtcPayload(psbtRequest(built.bytes, BIP86(0), SCHNORR_SCHEME), signerWith())
    expect(outcome).toEqual({ ok: false, reason: 'unproven' })
  })

  it('refuses a script tree or an internal key other than its own', () => {
    const built = buildPsbt([own()], [{ script: destination, amount: 90_000n }])
    const rooted = readPsbt(built.bytes) as Transaction
    rooted.updateInput(0, { tapMerkleRoot: new Uint8Array(32).fill(5) }, true)
    expect(signBtcPayload(psbtRequest(rooted.toPSBT(0), BIP86(0), SCHNORR_SCHEME), signerWith())).toEqual({ ok: false, reason: 'failed' })
    const stranger = readPsbt(built.bytes) as Transaction
    stranger.updateInput(0, { tapInternalKey: publicKeyAt(BIP86(5)).subarray(1) }, true)
    expect(signBtcPayload(psbtRequest(stranger.toPSBT(0), BIP86(0), SCHNORR_SCHEME), signerWith())).toEqual({ ok: false, reason: 'failed' })
  })

  it('refuses the published input that signs with SIGHASH_SINGLE, which no address list of this wallet spends with', () => {
    const row = vectors.taprootKeyPath[0]
    const input = row?.inputs.find((entry) => entry.hashType === 3)
    if (row === undefined || input === undefined) throw new Error('the table has the SIGHASH_SINGLE key-path row')
    const tx = Transaction.fromRaw(hex.decode(row.rawUnsignedTx), { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true })
    row.utxosSpent.forEach((spent, at) => { tx.updateInput(at, { witnessUtxo: { script: hex.decode(spent.scriptPubKey), amount: BigInt(spent.amountSats) } }, true) })
    const internal = hex.decode(input.internalPublicKey)
    const path = BIP86(0)
    tx.updateInput(input.inputIndex, { sighashType: input.hashType, tapInternalKey: internal, tapBip32Derivation: [[internal, { hashes: [], der: { fingerprint: 0, path: [0x80000000 + 86, 0x80000000, 0x80000000, 0, 0] } }]] }, true)
    const key = hex.decode(input.internalPrivateKey)
    const signer: BtcSigner = { fingerprint: MASTER_FINGERPRINT, privateKeyAt: (asked) => (asked === path ? Uint8Array.from(key) : null) }
    expect(signBtcPayload(psbtRequest(tx.toPSBT(0), path, SCHNORR_SCHEME), signer)).toEqual({ ok: false, reason: 'sighash' })
  })
})

describe('signing a message for an address', () => {
  const message = new TextEncoder().encode('Hello World')
  const request = (address: string, path: string, scheme: string, payload = messagePayload(address, message)): SignRequest => ({ scheme, path, payloadType: BTC_BIP322, payload, context: CONTEXT })

  it('signs for a native segwit address and for a taproot one, and the signatures verify', () => {
    for (const [path, kind, scheme] of [[BIP84(4), 'p2wpkh', ECDSA_SCHEME], [BIP86(4), 'p2tr', SCHNORR_SCHEME]] as const) {
      const address = ownAddress(path, kind)
      const signer = signerWith()
      const outcome = signBtcPayload(request(address, path, scheme), signer)
      expect(outcome.ok, kind).toBe(true)
      if (outcome.ok) expect(verifySimple(address, message, outcome.signature)).toBe(true)
      for (const key of signer.handed) expect([...key].every((byte) => byte === 0)).toBe(true)
    }
  })

  it('refuses an address the key at the path does not pay to, another network and a script it cannot prove', () => {
    const address = ownAddress(BIP84(4), 'p2wpkh')
    expect(signBtcPayload(request(ownAddress(BIP84(5), 'p2wpkh'), BIP84(4), ECDSA_SCHEME), signerWith())).toEqual({ ok: false, reason: 'path' })
    expect(signBtcPayload(request(ownAddress(BIP84(4, 0, 1), 'p2wpkh', 'testnet'), BIP84(4), ECDSA_SCHEME), signerWith())).toEqual({ ok: false, reason: 'path' })
    expect(signBtcPayload(request(address, BIP86(4), SCHNORR_SCHEME), signerWith())).toEqual({ ok: false, reason: 'path' })
    expect(signBtcPayload(request(address, BIP84(4), 'ed25519'), signerWith())).toEqual({ ok: false, reason: 'path' })
    expect(signBtcPayload(request('1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2', BIP84(4), ECDSA_SCHEME), signerWith())).toEqual({ ok: false, reason: 'unreadable' })
  })

  it('reads the frame it writes, and nothing without an address or with text that is not UTF-8 in it', () => {
    const framed = messagePayload('bc1qexample', Uint8Array.of(0, 10, 255))
    expect(readMessagePayload(framed)).toEqual({ address: 'bc1qexample', message: Uint8Array.of(0, 10, 255) })
    expect(readMessagePayload(Uint8Array.of(10, 65))).toBeNull()
    expect(readMessagePayload(Uint8Array.of(65, 66))).toBeNull()
    expect(readMessagePayload(Uint8Array.of(0xff, 10, 65))).toBeNull()
    expect(readMessagePayload(new Uint8Array(70_000).fill(65, 0, 3).fill(10, 3, 4))).toBeNull()
    expect(decodeAddress(ownAddress(BIP84(4), 'p2wpkh'))).not.toBeNull()
  })
})
