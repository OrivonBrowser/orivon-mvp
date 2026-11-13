// The versioned hash EIP-4844 makes of a blob's KZG commitment, and the comparison with what Ethereum holds for a piece. The commitment itself
// is computed by a `Committer` handed in (kzg-commit.ts is the one that loads the library and the trusted setup), so this file loads neither.
import { sha256 } from '@noble/hashes/sha2.js'
import { MAX_PIECE_BYTES, encodeBlob } from './blob.js'
import { EthStorageError } from './errors.js'

/** The 48-byte compressed KZG commitment of a 131072-byte blob. */
export type Committer = (blob: Uint8Array) => Uint8Array

/** The bytes Ethereum keeps for a piece: the first 24 bytes of its versioned hash. */
export const HELD_HASH_BYTES = 24

/** EIP-4844's versioned hash of a commitment: 0x01, then the last 31 bytes of its SHA-256. */
export function versionedHash (commitment: Uint8Array): Uint8Array {
  const hash = sha256(commitment)
  hash[0] = 1
  return hash
}

/** The versioned hash Ethereum would hold for a piece EthStorage packed into a blob. */
export const pieceHash = (piece: Uint8Array, commit: Committer): Uint8Array => versionedHash(commit(encodeBlob(piece)))

/**
 * The piece, once its hash is the one Ethereum holds. A piece of the wrong hash is a `mismatch` and none of it is returned; a committer that
 * cannot run is `unavailable`, never a mismatch.
 */
export function checkedPiece (piece: Uint8Array, held: Uint8Array, commit: Committer): Uint8Array {
  if (held.length !== HELD_HASH_BYTES) throw new TypeError('the hash Ethereum holds for a piece is 24 bytes')
  if (piece.length > MAX_PIECE_BYTES) throw new EthStorageError('tooLarge', { what: 'piece', limit: MAX_PIECE_BYTES })
  let got: Uint8Array
  try {
    got = pieceHash(piece, commit)
  } catch (error) {
    throw new EthStorageError('unavailable', { reason: 'checker' }, error)
  }
  if (!held.every((byte, at) => byte === got[at])) throw new EthStorageError('mismatch', { reason: 'hash', length: piece.length })
  return piece
}
