// Whether the bytes a page hands in are the signed record of an IPNS name it is put under: they decode, the key that signed them is the name's, and the record has
// not ended. Nothing is signed or made here: the record is the key holder's own, and what a page may hand over is a record, never a key.

import { multihashToIPNSRoutingKey, unmarshalIPNSRecord } from 'ipns'
import { base36 } from 'multiformats/bases/base36'
import { CID } from 'multiformats/cid'
import { checkIpnsRecord } from './ipns.js'
import { MAX_RECORD_BYTES, putNameOf } from './put-name.js'

/** A record that checked: the name in its canonical base36 spelling, and what the record says. */
export interface CheckedRecord {
  readonly name: string
  readonly sequence: bigint
  /** When the record ends, in ms since the epoch. */
  readonly validUntil: number
  /** Where the record points. */
  readonly value: string
  readonly bytes: Uint8Array
}

export type RecordCheck = { readonly ok: true, readonly record: CheckedRecord } | { readonly ok: false, readonly reason: string }

/** An IPNS key is an inlined public key (identity) or the hash of one (sha2-256); nothing else names one. */
const KEY_HASHES: readonly number[] = [0x00, 0x12]

/** Checks `bytes` as the record of `nameText`: a name that is no key, a record that does not decode, a signature that is not the name's key's, and a record that has ended are each said in words; `now` is the time its end is judged by. */
export async function checkSignedRecord (nameText: unknown, bytes: Uint8Array, now: () => number = Date.now): Promise<RecordCheck> {
  const name = putNameOf(nameText)
  if (name === undefined) return { ok: false, reason: 'the name is not an IPNS key in its canonical base36 spelling' }
  if (bytes.length === 0 || bytes.length > MAX_RECORD_BYTES) return { ok: false, reason: `a record is 1 to ${String(MAX_RECORD_BYTES)} bytes` }
  const multihash = CID.parse(name, base36).multihash
  if (!KEY_HASHES.includes(multihash.code)) return { ok: false, reason: 'the name is not a key this build can check' }
  try {
    await checkIpnsRecord(multihashToIPNSRoutingKey(multihash as typeof multihash & { code: 0x00 | 0x12 }), bytes, now)
    const record = unmarshalIPNSRecord(bytes)
    const validUntil = Date.parse(record.validity)
    if (!Number.isFinite(validUntil)) return { ok: false, reason: 'the record has no end that can be read' }
    return { ok: true, record: { name, sequence: record.sequence, validUntil, value: record.value, bytes } }
  } catch (error) {
    const kind = (error as { name?: unknown }).name
    if (kind === 'RecordExpiredError') return { ok: false, reason: 'the record has ended' }
    if (kind === 'SignatureVerificationError' || kind === 'InvalidEmbeddedPublicKeyError') return { ok: false, reason: 'the record was not signed by the key of the name' }
    return { ok: false, reason: 'the record does not decode' }
  }
}
