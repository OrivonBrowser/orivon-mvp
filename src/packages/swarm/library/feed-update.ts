// Writing a Swarm feed: the single-owner chunk that is one update, signed by the feed's key. `feed.ts` is the read side and decides what
// a valid update is, so this builds exactly that: the id from the topic and the index, a payload of a timestamp and the reference, and a
// signature over the id and the payload chunk's address as an Ethereum signed message.

import { secp256k1 } from '@noble/curves/secp256k1'
import { keccak_256 as keccak } from '@noble/hashes/sha3.js'
import { bytesToHex, concatBytes, hexToBytes } from 'viem'
import { cacAddress, feedUpdateAddress, feedUpdateId, REFERENCE_BYTES, SPAN_BYTES } from './chunk.js'

/** A timestamp and a reference: the payload `feed.ts` reads as a legacy update. */
export const UPDATE_PAYLOAD_BYTES = 8 + REFERENCE_BYTES
const SIGNATURE_BYTES = 65
const MAX_INDEX = 2n ** 64n - 1n
const REFERENCE = /^[0-9a-f]{64}$/
const TOPIC = /^[0-9a-f]{64}$/
/** What an Ethereum signed message of a 32-byte digest is prefixed with. */
const SIGNED_MESSAGE_PREFIX = new TextEncoder().encode('\x19Ethereum Signed Message:\n32')

export interface SignedUpdate {
  /** The owner's address, lowercase hex, 40 characters. */
  readonly owner: string
  /** The chunk's address, lowercase hex: the key a node stores and serves the update under. */
  readonly address: string
  /** The 32-byte id, which the node's route takes in its path. */
  readonly id: Uint8Array
  /** The 65 signature bytes, r then s then 27 or 28. */
  readonly signature: Uint8Array
  /** The payload chunk, span then payload: the body the node's route takes. */
  readonly wrapped: Uint8Array
  /** The whole single-owner chunk as the network holds it: id, signature, payload chunk. */
  readonly chunk: Uint8Array
}

/** The owner address of a feed key, lowercase hex without `0x`. */
export function feedOwnerOf (privateKey: Uint8Array): string {
  return bytesToHex(keccak(secp256k1.getPublicKey(privateKey, false).subarray(1)).subarray(12)).slice(2)
}

/** A new feed key. */
export function newFeedKey (): Uint8Array {
  return secp256k1.utils.randomPrivateKey()
}

/** The payload chunk of an update: the span of 40 bytes, a timestamp in seconds, and the reference. */
export function updateChunk (timestamp: number, reference: string): Uint8Array {
  if (!REFERENCE.test(reference)) throw new RangeError('a feed update names a reference of 64 lowercase hexadecimal characters')
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) throw new RangeError('a feed update carries a timestamp in whole seconds')
  const span = new Uint8Array(SPAN_BYTES)
  new DataView(span.buffer).setBigUint64(0, BigInt(UPDATE_PAYLOAD_BYTES), true)
  const stamp = new Uint8Array(8)
  new DataView(stamp.buffer).setBigUint64(0, BigInt(timestamp), false)
  return concatBytes([span, stamp, hexToBytes(`0x${reference}`)])
}

/** Update `index` of the feed (`privateKey`, `topic`) pointing at `reference`, signed. Throws on a malformed topic, reference or index. */
export function signFeedUpdate (privateKey: Uint8Array, topic: string, index: bigint, timestamp: number, reference: string): SignedUpdate {
  if (!TOPIC.test(topic)) throw new RangeError('a feed topic is 64 lowercase hexadecimal characters')
  if (index < 0n || index > MAX_INDEX) throw new RangeError('a feed update index fits eight bytes')
  const owner = feedOwnerOf(privateKey)
  const id = feedUpdateId(topic, index)
  const wrapped = updateChunk(timestamp, reference)
  const digest = keccak(concatBytes([id, cacAddress(wrapped)]))
  const signed = secp256k1.sign(keccak(concatBytes([SIGNED_MESSAGE_PREFIX, digest])), privateKey, { lowS: true, prehash: false })
  const signature = concatBytes([signed.toCompactRawBytes(), Uint8Array.of(27 + signed.recovery)])
  if (signature.length !== SIGNATURE_BYTES) throw new RangeError('the signature has no one-bit recovery id')
  return { owner, address: feedUpdateAddress(owner, topic, index), id, signature, wrapped, chunk: concatBytes([id, signature, wrapped]) }
}

/**
 * The index the next update of a feed is written at, found without any state kept: `exists(index)` says whether the network holds update
 * `index`. A hint (a node's own idea of the next index) is believed only when update `hint - 1` is there and update `hint` is not; else the
 * updates are probed by doubling and halving, as a reader does, so a feed with a gap is never written past its end. Throws what `exists` throws:
 * an answer that is neither "there" nor "not there" is no reason to guess.
 */
export async function nextUpdateIndex (exists: (index: bigint) => Promise<boolean>, hint?: bigint): Promise<bigint> {
  if (hint !== undefined && hint >= 0n && (hint === 0n || await exists(hint - 1n)) && !await exists(hint)) return hint
  if (!await exists(0n)) return 0n
  let known = 0n
  let step = 1n
  let miss = 0n
  for (;;) {
    const next = known + step
    if (next > MAX_INDEX) throw new RangeError('a feed holds no more updates')
    if (!await exists(next)) {
      miss = next
      break
    }
    known = next
    step *= 2n
  }
  while (miss - known > 1n) {
    const middle: bigint = known + (miss - known) / 2n
    if (await exists(middle)) known = middle
    else miss = middle
  }
  return miss
}
