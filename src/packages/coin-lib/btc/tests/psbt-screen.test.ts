import { SigHash, Transaction } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import type { SignRequest } from '../../../../wallet/account.js'
import { signBtcPayload } from '../../sign-payloads/btc.js'
import type { BtcSigner } from '../../sign-payloads/btc.js'
import { screenPsbt } from '../psbt-screen.js'
import type { GivenScript } from '../psbt-screen.js'
import { readPsbt } from '../psbt-inspect.js'
import { BIP84, BIP86, buildPsbt, MASTER_FINGERPRINT, ownAddress, ownScript, privateKeyAt, publicKeyAt } from './psbt-fixtures.js'
import type { SpendInput } from './psbt-fixtures.js'
import { ECDSA_SCHEME } from '../btc-paths.js'

const PAYMENT: GivenScript = { address: ownAddress(BIP84(0), 'p2wpkh'), script: ownScript(BIP84(0), 'p2wpkh'), publicKey: publicKeyAt(BIP84(0)), path: BIP84(0), signs: true }
const ORDINALS: GivenScript = { address: ownAddress(BIP86(0), 'p2tr'), script: ownScript(BIP86(0), 'p2tr'), publicKey: publicKeyAt(BIP86(0)), path: BIP86(0), signs: false }
const GIVEN = [PAYMENT, ORDINALS]
/** The Taproot address, in a list the signer does sign for. */
const TAPROOT: GivenScript = { ...ORDINALS, signs: true }
/** The person's other coin: the same account and the same fingerprint, at an index no address was given for. */
const OTHER_PATH = BIP84(7)
const DESTINATION = ownScript(BIP84(30), 'p2wpkh')

const paying = (extra: Partial<SpendInput> = {}): SpendInput => ({ script: PAYMENT.script, amount: 100_000n, proof: true, ...extra })
const foreignInput = (extra: Partial<SpendInput> = {}): SpendInput => ({ script: ownScript(BIP84(50), 'p2wpkh'), amount: 50_000n, proof: true, ...extra })
/** An input of the person's, at the index nobody was given, that lists the person's key as a signer would find it. */
const hiddenCoin = (): SpendInput => ({ script: ownScript(OTHER_PATH, 'p2wpkh'), amount: 80_000n, proof: true, path: OTHER_PATH, kind: 'p2wpkh', fingerprint: MASTER_FINGERPRINT })
/** The change coin of the request's own index: its key is one the signer signs with, though no address was given for it. */
const changeCoin = (): SpendInput => ({ script: ownScript(BIP84(0, 1), 'p2wpkh'), amount: 80_000n, proof: true, path: BIP84(0, 1), kind: 'p2wpkh', fingerprint: MASTER_FINGERPRINT })

function signer (): BtcSigner {
  return { fingerprint: MASTER_FINGERPRINT, privateKeyAt: (path) => { const key = privateKeyAt(path); return key.length === 0 ? null : key } }
}
const request = (payload: Uint8Array): SignRequest => ({ scheme: ECDSA_SCHEME, path: BIP84(0), payloadType: 'btc-psbt', payload, context: { chain: 'bitcoin', network: 'mainnet' } })

function signedInputs (signature: Uint8Array): number[] {
  const tx = Transaction.fromPSBT(signature, { allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true })
  return Array.from({ length: tx.inputsLength }, (_, index) => index).filter((index) => {
    const input = tx.getInput(index)
    return input.finalScriptWitness !== undefined || (input.partialSig?.length ?? 0) > 0
  })
}

describe('screening the inputs a page asks to sign', () => {
  it('lists the inputs that pay to a given address when the page names none, and writes the wallet\'s key origin on them', () => {
    const built = buildPsbt([foreignInput(), paying()], [{ script: DESTINATION, amount: 140_000n }])
    const screened = screenPsbt(built.bytes, undefined, GIVEN, false)
    expect(screened).toMatchObject({ ok: true, inputs: [1] })
    if (!screened.ok) return
    const input = readPsbt(screened.psbt)?.getInput(1)
    expect(input?.bip32Derivation).toHaveLength(1)
    expect(input?.bip32Derivation?.[0]?.[1].fingerprint).toBe(0)
  })

  it('signs the named input of a page that listed no key origin, because the wallet wrote it', () => {
    const built = buildPsbt([paying({ noWitnessUtxo: false })], [{ script: DESTINATION, amount: 90_000n }])
    const stripped = readPsbt(built.bytes)
    expect(stripped?.getInput(0).bip32Derivation).toBeUndefined()
    const screened = screenPsbt(built.bytes, new Map([[PAYMENT.address, [0]]]), GIVEN, false)
    if (!screened.ok) throw new Error(screened.reason)
    const done = signBtcPayload(request(screened.psbt), signer())
    expect(done.ok && signedInputs(done.signature)).toEqual([0])
  })

  it('takes the key origin off an input the page did not name, so a marketplace PSBT cannot spend a second coin of the person\'s', () => {
    const built = buildPsbt([paying({ path: BIP84(0), kind: 'p2wpkh', fingerprint: MASTER_FINGERPRINT }), changeCoin()], [{ script: DESTINATION, amount: 170_000n }])
    // Unscreened, the signer signs both: each lists a key of the request's own index.
    const unscreened = signBtcPayload(request(built.bytes), signer())
    expect(unscreened.ok && signedInputs(unscreened.signature)).toEqual([0, 1])

    const screened = screenPsbt(built.bytes, new Map([[PAYMENT.address, [0]]]), GIVEN, false)
    if (!screened.ok) throw new Error(screened.reason)
    const done = signBtcPayload(request(screened.psbt), signer())
    expect(done.ok && signedInputs(done.signature)).toEqual([0])
    const second = readPsbt(screened.psbt)?.getInput(1)
    expect(second?.bip32Derivation).toBeUndefined()
    expect(second?.tapBip32Derivation).toBeUndefined()
  })

  it('gives the page back the fields it took off the inputs it did not sign', () => {
    const built = buildPsbt([paying(), hiddenCoin()], [{ script: DESTINATION, amount: 170_000n }])
    const screened = screenPsbt(built.bytes, new Map([[PAYMENT.address, [0]]]), GIVEN, false)
    if (!screened.ok) throw new Error(screened.reason)
    const done = signBtcPayload(request(screened.psbt), signer())
    if (!done.ok) throw new Error(done.reason)
    const answered = readPsbt(screened.restore(done.signature))
    expect(answered?.getInput(1).bip32Derivation).toEqual(readPsbt(built.bytes)?.getInput(1).bip32Derivation)
    expect(signedInputs(screened.restore(done.signature))).toEqual([0])
  })

  it('refuses an input named under an address the origin was not given, and one whose coin is another address\'s', () => {
    const built = buildPsbt([paying(), hiddenCoin()], [{ script: DESTINATION, amount: 170_000n }])
    expect(screenPsbt(built.bytes, new Map([[ownAddress(OTHER_PATH, 'p2wpkh'), [1]]]), GIVEN, false)).toEqual({ ok: false, reason: 'not-given' })
    expect(screenPsbt(built.bytes, new Map([[PAYMENT.address, [1]]]), GIVEN, false)).toEqual({ ok: false, reason: 'not-given' })
    expect(screenPsbt(built.bytes, new Map([[PAYMENT.address, [0, 5]]]), GIVEN, false)).toEqual({ ok: false, reason: 'unreadable' })
  })

  it('refuses an input named under a given address the signer does not sign for now', () => {
    const built = buildPsbt([{ script: ORDINALS.script, amount: 10_000n, proof: true, path: BIP86(0), kind: 'p2tr', fingerprint: MASTER_FINGERPRINT }], [{ script: DESTINATION, amount: 9_000n }])
    expect(screenPsbt(built.bytes, new Map([[ORDINALS.address, [0]]]), GIVEN, false)).toEqual({ ok: false, reason: 'unsupported' })
    expect(screenPsbt(built.bytes, undefined, GIVEN, false)).toEqual({ ok: false, reason: 'nothing-to-sign' })
  })

  it('refuses a named input that has no output to read its address from', () => {
    const built = buildPsbt([paying({ noWitnessUtxo: true, proof: false })], [{ script: DESTINATION, amount: 90_000n }])
    expect(screenPsbt(built.bytes, new Map([[PAYMENT.address, [0]]]), GIVEN, false)).toEqual({ ok: false, reason: 'unchecked' })
  })

  it('compares the named address without regard to case, as a bech32 address reads either way', () => {
    const built = buildPsbt([paying()], [{ script: DESTINATION, amount: 90_000n }])
    expect(screenPsbt(built.bytes, new Map([[PAYMENT.address.toUpperCase(), [0]]]), GIVEN, false)).toMatchObject({ ok: true, inputs: [0] })
  })

  it('refuses a broadcast of a PSBT with an input the wallet does not sign that is not finished yet', () => {
    const built = buildPsbt([paying(), foreignInput()], [{ script: DESTINATION, amount: 140_000n }])
    expect(screenPsbt(built.bytes, undefined, GIVEN, true)).toEqual({ ok: false, reason: 'unsendable' })
    expect(screenPsbt(built.bytes, undefined, GIVEN, false)).toMatchObject({ ok: true })
  })

  it('refuses bytes that are not a PSBT', () => {
    expect(screenPsbt(new Uint8Array([1, 2, 3]), undefined, GIVEN, false)).toEqual({ ok: false, reason: 'unreadable' })
  })
})

describe('a hash type the wallet never signs', () => {
  const taproot = (extra: Partial<SpendInput> = {}): SpendInput => ({ script: TAPROOT.script, amount: 100_000n, proof: true, ...extra })
  const SEGWIT_REFUSED = [SigHash.NONE, SigHash.SINGLE, SigHash.ALL_ANYONECANPAY, SigHash.NONE_ANYONECANPAY, SigHash.SINGLE_ANYONECANPAY, SigHash.DEFAULT]
  const TAPROOT_REFUSED = [SigHash.NONE, SigHash.SINGLE, SigHash.ALL_ANYONECANPAY, SigHash.NONE_ANYONECANPAY, SigHash.SINGLE_ANYONECANPAY]

  it.each(SEGWIT_REFUSED)('refuses a SegWit input to sign that names hash type %i, whether the page named the input or the wallet found it', (type) => {
    const built = buildPsbt([paying({ sighashType: type })], [{ script: DESTINATION, amount: 90_000n }])
    expect(screenPsbt(built.bytes, new Map([[PAYMENT.address, [0]]]), GIVEN, false)).toEqual({ ok: false, reason: 'sighash' })
    expect(screenPsbt(built.bytes, undefined, GIVEN, false)).toEqual({ ok: false, reason: 'sighash' })
  })

  it.each(TAPROOT_REFUSED)('refuses a Taproot input to sign that names hash type %i, whether the page named the input or the wallet found it', (type) => {
    const built = buildPsbt([taproot({ sighashType: type })], [{ script: DESTINATION, amount: 90_000n }])
    expect(screenPsbt(built.bytes, new Map([[TAPROOT.address, [0]]]), [PAYMENT, TAPROOT], false)).toEqual({ ok: false, reason: 'sighash' })
    expect(screenPsbt(built.bytes, undefined, [PAYMENT, TAPROOT], false)).toEqual({ ok: false, reason: 'sighash' })
  })

  it('screens what the wallet signs: no hash type, ALL on either kind and DEFAULT on a Taproot input', () => {
    const segwit = [undefined, SigHash.ALL]
    for (const type of segwit) {
      const built = buildPsbt([paying(type === undefined ? {} : { sighashType: type })], [{ script: DESTINATION, amount: 90_000n }])
      expect(screenPsbt(built.bytes, new Map([[PAYMENT.address, [0]]]), GIVEN, false), String(type)).toMatchObject({ ok: true, inputs: [0] })
    }
    for (const type of [undefined, SigHash.ALL, SigHash.DEFAULT]) {
      const built = buildPsbt([taproot(type === undefined ? {} : { sighashType: type })], [{ script: DESTINATION, amount: 90_000n }])
      expect(screenPsbt(built.bytes, new Map([[TAPROOT.address, [0]]]), [PAYMENT, TAPROOT], false), String(type)).toMatchObject({ ok: true, inputs: [0] })
    }
  })

  it('leaves the hash type of an input the page did not ask the wallet to sign to the page', () => {
    const built = buildPsbt([paying(), foreignInput({ sighashType: SigHash.SINGLE_ANYONECANPAY }), { ...hiddenCoin(), sighashType: SigHash.NONE }], [{ script: DESTINATION, amount: 200_000n }])
    expect(screenPsbt(built.bytes, new Map([[PAYMENT.address, [0]]]), GIVEN, false)).toMatchObject({ ok: true, inputs: [0] })
    expect(screenPsbt(built.bytes, undefined, GIVEN, false)).toMatchObject({ ok: true, inputs: [0] })
  })

  it('is told apart from an input the signer signs nothing for: that one is still unsupported', () => {
    const built = buildPsbt([taproot({ sighashType: SigHash.SINGLE })], [{ script: DESTINATION, amount: 90_000n }])
    expect(screenPsbt(built.bytes, new Map([[ORDINALS.address, [0]]]), GIVEN, false)).toEqual({ ok: false, reason: 'unsupported' })
  })
})
