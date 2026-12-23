// What an Account's answer to a PSBT can look like, honest and otherwise, for the tests of the checks that judge it. An honest
// answer is the built-in signer's; every other is that PSBT edited, or signed by hand over a digest the library computes.
import { secp256k1, schnorr } from '@noble/curves/secp256k1'
import { SigHash, type Transaction } from '@scure/btc-signer'
import { taprootTweakPrivKey } from '@scure/btc-signer/utils.js'
import type { SignRequest } from '../../../../wallet/account.js'
import { BTC_PSBT, signBtcPayload, type BtcSigner } from '../../sign-payloads/btc.js'
import { hash160 } from '../btc-address.js'
import { ECDSA_SCHEME, SCHNORR_SCHEME } from '../btc-paths.js'
import { readPsbt } from '../psbt-inspect.js'
import { BIP84, BIP86, MASTER_FINGERPRINT, ownScript, privateKeyAt, publicKeyAt } from './psbt-fixtures.js'

export const signer: BtcSigner = { fingerprint: MASTER_FINGERPRINT, privateKeyAt: (path) => privateKeyAt(path), auxRand: new Uint8Array(32) }

/** The scripts the person owns for a request at index 0 of the first account: the receive and the change script. */
export const OWNED = [ownScript(BIP84(0), 'p2wpkh'), ownScript(BIP84(0, 1), 'p2wpkh')]
export const OWNED_TAPROOT = [ownScript(BIP86(0), 'p2tr'), ownScript(BIP86(0, 1), 'p2tr')]

/** The PSBT the built-in signer answers for `sent`, the way an honest Account answers. */
export function honest (sent: Uint8Array, path = BIP84(0), over: Partial<SignRequest> = {}): Uint8Array {
  const request: SignRequest = { scheme: path.startsWith('m/86') ? SCHNORR_SCHEME : ECDSA_SCHEME, path, payloadType: BTC_PSBT, payload: sent, context: { chain: 'bitcoin', network: 'mainnet' }, ...over }
  const signed = signBtcPayload(request, signer)
  if (!signed.ok) throw new Error(`the built-in signer refused: ${signed.reason}`)
  return signed.signature
}

/** `bytes` read, edited and written again. */
export function edited (bytes: Uint8Array, change: (tx: Transaction) => void): Uint8Array {
  const tx = readPsbt(bytes)
  if (tx === null) throw new Error('not a PSBT')
  change(tx)
  return tx.toPSBT(0)
}

const order = secp256k1.CURVE.n

/** The DER signature over `digest` by `privateKey`, low-S or flipped to the high half, followed by `hashType`. */
export function ecdsaOver (digest: Uint8Array, privateKey: Uint8Array, hashType: number, high = false): Uint8Array {
  const signature = secp256k1.sign(digest, privateKey, { lowS: true, prehash: false })
  const chosen = high ? new secp256k1.Signature(signature.r, order - signature.s) : signature
  return Uint8Array.of(...chosen.toDERRawBytes(), hashType)
}

/** The BIP-143 digest of input `index` for a P2WPKH key, over what `tx` holds, with `hashType`. */
export function digestV0 (tx: Transaction, index: number, publicKey: Uint8Array, hashType: number): Uint8Array {
  const scriptCode = Uint8Array.of(0x76, 0xa9, 0x14, ...hash160(publicKey), 0x88, 0xac)
  const amount = (tx.getInput(index).witnessUtxo as { amount: bigint }).amount
  return tx.preimageWitnessV0(index, scriptCode, hashType, amount)
}

/** The BIP-341 key-path digest of input `index`, over the prevouts `tx` holds for every input. */
export function digestV1 (tx: Transaction, index: number, hashType: number): Uint8Array {
  const prevouts = Array.from({ length: tx.inputsLength }, (_, at) => tx.getInput(at).witnessUtxo as { script: Uint8Array, amount: bigint })
  return tx.preimageWitnessV1(index, prevouts.map((prevout) => prevout.script), hashType, prevouts.map((prevout) => prevout.amount))
}

/** A Schnorr signature of input `index` by the key whose BIP-86 output the input spends, with `hashType` (a 64-byte signature for the default). */
export function schnorrOver (tx: Transaction, index: number, privateKey: Uint8Array, hashType: number): Uint8Array {
  const signature = schnorr.sign(digestV1(tx, index, hashType), taprootTweakPrivKey(privateKey), new Uint8Array(32))
  return hashType === SigHash.DEFAULT ? signature : Uint8Array.of(...signature, hashType)
}

/** `sent` with a partial signature `signature` by `publicKey` on input `index`: an Account that signed and did not finalize. */
export function withPartial (sent: Uint8Array, index: number, publicKey: Uint8Array, signature: Uint8Array): Uint8Array {
  return edited(sent, (tx) => tx.updateInput(index, { partialSig: [[publicKey, signature]] }, true))
}

/** `sent` with the P2WPKH witness [signature, key] finalized on input `index`. */
export function withWitness (sent: Uint8Array, index: number, items: readonly Uint8Array[]): Uint8Array {
  return edited(sent, (tx) => tx.updateInput(index, { finalScriptWitness: [...items] }, true))
}

export const keyAt = (path: string): Uint8Array => privateKeyAt(path)
export const pubAt = (path: string): Uint8Array => publicKeyAt(path)
