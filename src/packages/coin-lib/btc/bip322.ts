// BIP-322 "simple" message signatures for native SegWit and Taproot addresses: the signature is the witness stack of the
// virtual transaction `to_sign`, which spends `to_spend`, which commits to the message and the address's script.
import { base64, hex } from '@scure/base'
import { schnorr, secp256k1 } from '@noble/curves/secp256k1'
import { sha256 } from '@noble/hashes/sha2.js'
import { RawWitness, SigHash, Transaction } from '@scure/btc-signer'
import { concat, decodeAddress, hash160, scriptKind } from './btc-address.js'

const OP_RETURN = Uint8Array.of(0x6a)
const SIMPLE_PREFIX = 'smp'
const HEADER_TAG = 'BIP0322-signed-message'
const MAX_SIGNATURE_BYTES = 4096
const textBytes = new TextEncoder()

export type MessageKind = 'p2wpkh' | 'p2tr'

const hash256 = (bytes: Uint8Array): Uint8Array => sha256(sha256(bytes))
const u32 = (value: number): Uint8Array => Uint8Array.of(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff)

/** The BIP-340 tagged hash of the message under the BIP-322 tag. */
export function messageHash (message: Uint8Array): Uint8Array {
  const tag = sha256(textBytes.encode(HEADER_TAG))
  return sha256(concat(tag, tag, message))
}

/** The id of `to_spend`, in the order a block explorer shows ids. */
export function toSpendTxid (script: Uint8Array, message: Uint8Array): string {
  const challenge = concat(Uint8Array.of(0x00, 0x20), messageHash(message))
  const raw = concat(
    u32(0), Uint8Array.of(1), new Uint8Array(32), u32(0xffffffff), Uint8Array.of(challenge.length), challenge, u32(0),
    Uint8Array.of(1), new Uint8Array(8), Uint8Array.of(script.length), script, u32(0)
  )
  return hex.encode(hash256(raw).reverse())
}

function toSign (script: Uint8Array, message: Uint8Array, tapInternalKey?: Uint8Array): Transaction {
  const tx = new Transaction({ version: 0, lockTime: 0, allowUnknownOutputs: true })
  tx.addInput({
    txid: toSpendTxid(script, message), index: 0, sequence: 0, witnessUtxo: { script, amount: 0n },
    ...(tapInternalKey === undefined ? {} : { tapInternalKey })
  })
  tx.addOutput({ script: OP_RETURN, amount: 0n })
  return tx
}

/** The id of `to_sign`; a signature does not change it, because an id leaves out the witness. */
export function toSignTxid (script: Uint8Array, message: Uint8Array): string {
  return hex.encode(hash256(toSign(script, message).toBytes(true, false)).reverse())
}

/**
 * The simple signature of `message` for the key's own address: the witness stack, consensus-encoded. Taproot signs
 * with the BIP-86 tweak of the key and SIGHASH_DEFAULT. `script` must be the address's script, which the caller got
 * from the same key, or null comes back.
 */
export function signSimple (message: Uint8Array, privateKey: Uint8Array, script: Uint8Array, auxRand?: Uint8Array): Uint8Array | null {
  const kind = scriptKind(script)
  if (kind !== 'p2wpkh' && kind !== 'p2tr') return null
  const tx = toSign(script, message, kind === 'p2tr' ? schnorr.getPublicKey(privateKey) : undefined)
  try {
    tx.signIdx(privateKey, 0, [kind === 'p2tr' ? SigHash.DEFAULT : SigHash.ALL], auxRand)
    tx.finalizeIdx(0)
  } catch {
    return null
  }
  return RawWitness.encode(tx.getInput(0).finalScriptWitness ?? [])
}

function witnessOf (signature: Uint8Array | string): Uint8Array[] | null {
  try {
    let bytes: Uint8Array
    if (typeof signature === 'string') {
      const text = signature.startsWith(SIMPLE_PREFIX) ? signature.slice(SIMPLE_PREFIX.length) : signature
      bytes = base64.decode(text)
    } else {
      bytes = signature
    }
    if (bytes.length === 0 || bytes.length > MAX_SIGNATURE_BYTES) return null
    const stack = RawWitness.decode(bytes)
    return hex.encode(RawWitness.encode(stack)) === hex.encode(bytes) ? stack : null
  } catch {
    return null
  }
}

function verifyP2wpkh (tx: Transaction, script: Uint8Array, stack: Uint8Array[]): boolean {
  const [withType, publicKey] = stack
  if (stack.length !== 2 || withType === undefined || publicKey === undefined || publicKey.length !== 33) return false
  if (hex.encode(hash160(publicKey)) !== hex.encode(script.subarray(2))) return false
  if (withType.length < 9 || withType[withType.length - 1] !== SigHash.ALL) return false
  const scriptCode = concat(Uint8Array.of(0x76, 0xa9, 0x14), script.subarray(2), Uint8Array.of(0x88, 0xac))
  const digest = tx.preimageWitnessV0(0, scriptCode, SigHash.ALL, 0n)
  try {
    return secp256k1.verify(secp256k1.Signature.fromDER(withType.subarray(0, -1)), digest, publicKey, { prehash: false, lowS: false })
  } catch {
    return false
  }
}

function verifyP2tr (tx: Transaction, script: Uint8Array, stack: Uint8Array[]): boolean {
  const [signature] = stack
  if (stack.length !== 1 || signature === undefined || (signature.length !== 64 && signature.length !== 65)) return false
  const hashType = signature.length === 65 ? signature[64] as number : SigHash.DEFAULT
  if (signature.length === 65 && hashType === SigHash.DEFAULT) return false
  if (hashType !== SigHash.DEFAULT && hashType !== SigHash.ALL) return false
  const digest = tx.preimageWitnessV1(0, [script], hashType, [0n])
  try {
    return schnorr.verify(signature.subarray(0, 64), digest, script.subarray(2))
  } catch {
    return false
  }
}

/**
 * The witness `signature` with the S of its ECDSA signature made low, for a P2WPKH signature that has a high one; every other witness comes back as it is. Both halves of S
 * verify, so the signer's pick between them is a bit it could hand to whoever reads the signature, and the wallet takes the pick from it. Null for bytes that are no witness.
 */
export function lowSimple (signature: Uint8Array): Uint8Array | null {
  const stack = witnessOf(signature)
  if (stack === null) return null
  const [withType, publicKey] = stack
  if (stack.length !== 2 || withType === undefined || publicKey === undefined || withType.length < 9) return signature.slice()
  try {
    const parsed = secp256k1.Signature.fromDER(withType.subarray(0, -1))
    if (!parsed.hasHighS()) return signature.slice()
    return RawWitness.encode([concat(parsed.normalizeS().toDERRawBytes(), withType.subarray(-1)), publicKey])
  } catch {
    return null
  }
}

/** Whether `signature` (base64 of the witness stack, with or without the `smp` prefix, or the stack itself) proves control of `address` for `message`. */
export function verifySimple (address: string, message: Uint8Array, signature: Uint8Array | string): boolean {
  const decoded = decodeAddress(address)
  const stack = witnessOf(signature)
  if (decoded === null || stack === null) return false
  const kind = scriptKind(decoded.script)
  if (kind !== 'p2wpkh' && kind !== 'p2tr') return false
  const tx = toSign(decoded.script, message)
  return kind === 'p2wpkh' ? verifyP2wpkh(tx, decoded.script, stack) : verifyP2tr(tx, decoded.script, stack)
}
