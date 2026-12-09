// A signed Ethereum transaction as the Swarm node broadcasts it, read for the gate that decides whether it is sent: the fields, its hash and the
// address that signed it. Only the two forms that bind a transaction to a chain are read: legacy with EIP-155, and EIP-1559. The fields are read by
// the wallet's own strict reader from the bytes that were signed, which this rebuilds, so the signer recovered is the signer of what was read.
import { secp256k1 } from '@noble/curves/secp256k1'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { parseUnsignedTransaction, rlpDecode } from '../../../wallet/sign-payloads/eth-transaction.js'
import type { EthTransaction, RlpItem } from '../../../wallet/sign-payloads/eth-transaction.js'

/** A postage call is under 300 bytes once signed; anything larger is not one. */
export const MAX_RAW_BYTES = 2048

export interface SignedTransaction extends Omit<EthTransaction, 'to'> {
  /** The contract or account called, `0x` and lowercase hex; null for a transaction that creates a contract. */
  readonly to: string | null
  /** The Keccak-256 of the signed bytes: the id the chain knows the transaction by, `0x` and lowercase hex. */
  readonly hash: string
  /** The address that signed it, `0x` and lowercase hex. */
  readonly from: string
}

/** `unsupported-type`: a transaction type this reads no part of. `no-chain-id`: a legacy transaction any chain could replay. */
export type Unreadable = 'malformed' | 'unsupported-type' | 'no-chain-id'
export type ReadTransaction = { readonly ok: true, readonly tx: SignedTransaction } | { readonly ok: false, readonly reason: Unreadable }

const EIP1559_TYPE = 0x02
const EMPTY = new Uint8Array(0)
const SECP256K1_ORDER = secp256k1.CURVE.n

const concat = (parts: readonly Uint8Array[]): Uint8Array => Uint8Array.from(Buffer.concat(parts))

function minimal (value: bigint): Uint8Array {
  if (value === 0n) return EMPTY
  const text = value.toString(16)
  return Uint8Array.from(Buffer.from(text.length % 2 === 0 ? text : `0${text}`, 'hex'))
}

function lengthHeader (base: number, length: number): Uint8Array {
  if (length <= 55) return Uint8Array.of(base + length)
  const size = minimal(BigInt(length))
  return concat([Uint8Array.of(base + 55 + size.length), size])
}

function encode (item: RlpItem): Uint8Array {
  if (item instanceof Uint8Array) return item.length === 1 && (item[0] as number) < 0x80 ? item : concat([lengthHeader(0x80, item.length), item])
  const body = concat(item.map(encode))
  return concat([lengthHeader(0xc0, body.length), body])
}

/** An integer with no leading zero byte, at most 32 bytes: the only spelling the chain accepts. */
function integer (item: RlpItem | undefined): bigint | null {
  if (!(item instanceof Uint8Array) || item.length > 32 || (item.length > 0 && item[0] === 0)) return null
  return item.length === 0 ? 0n : BigInt(`0x${Buffer.from(item).toString('hex')}`)
}

function addressOf (publicKey: Uint8Array): string {
  return `0x${Buffer.from(keccak_256(publicKey.subarray(1))).subarray(12).toString('hex')}`
}

/** The address that signed `digest`, or null for a signature that is out of range, has a high `s` (a second spelling of the same signature) or recovers nothing. A signature with `r` out of range is refused by the curve library's own check, which the reader's tests pin. */
function signerOf (digest: Uint8Array, r: bigint | null, s: bigint | null, recovery: number): string | null {
  if (r === null || s === null || r === 0n || s === 0n || s > SECP256K1_ORDER / 2n) return null
  try {
    return addressOf(new secp256k1.Signature(r, s).addRecoveryBit(recovery).recoverPublicKey(digest).toRawBytes(false))
  } catch {
    return null
  }
}

const unreadable = (reason: Unreadable): ReadTransaction => ({ ok: false, reason })

function finish (raw: Uint8Array, signed: Uint8Array, parsed: EthTransaction | null, r: bigint | null, s: bigint | null, recovery: number): ReadTransaction {
  if (parsed === null) return unreadable('malformed')
  const from = signerOf(keccak_256(signed), r, s, recovery)
  if (from === null) return unreadable('malformed')
  return { ok: true, tx: { ...parsed, to: parsed.to === null ? null : `0x${Buffer.from(parsed.to).toString('hex')}`, hash: `0x${Buffer.from(keccak_256(raw)).toString('hex')}`, from } }
}

function readLegacy (raw: Uint8Array): ReadTransaction {
  const list = rlpDecode(raw)
  if (!Array.isArray(list) || list.length !== 9) return unreadable('malformed')
  const fields = list as readonly RlpItem[]
  const v = integer(fields[6])
  if (v === null) return unreadable('malformed')
  if (v === 27n || v === 28n) return unreadable('no-chain-id')
  if (v < 35n) return unreadable('malformed')
  const signing = encode([...fields.slice(0, 6), minimal((v - 35n) / 2n), EMPTY, EMPTY])
  return finish(raw, signing, parseUnsignedTransaction(signing), integer(fields[7]), integer(fields[8]), Number((v - 35n) % 2n))
}

function readTyped (raw: Uint8Array): ReadTransaction {
  const list = rlpDecode(raw.subarray(1))
  if (!Array.isArray(list) || list.length !== 12) return unreadable('malformed')
  const fields = list as readonly RlpItem[]
  const parity = integer(fields[9])
  if (parity === null || parity > 1n) return unreadable('malformed')
  const signing = concat([Uint8Array.of(EIP1559_TYPE), encode(fields.slice(0, 9))])
  return finish(raw, signing, parseUnsignedTransaction(signing), integer(fields[10]), integer(fields[11]), Number(parity))
}

/** The transaction `raw` holds, or why it is not one this reads. Never throws. */
export function readSignedTransaction (raw: Uint8Array): ReadTransaction {
  if (raw.length === 0 || raw.length > MAX_RAW_BYTES) return unreadable('malformed')
  const head = raw[0] as number
  if (head >= 0xc0) return readLegacy(raw)
  if (head === EIP1559_TYPE) return readTyped(raw)
  return unreadable(head < 0x80 ? 'unsupported-type' : 'malformed')
}
