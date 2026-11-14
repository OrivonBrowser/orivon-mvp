import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { BLOB_BYTES } from '../blob.js'
import { HELD_HASH_BYTES, checkedPiece, pieceHash, versionedHash } from '../commit.js'
import type { Committer } from '../commit.js'
import { EthStorageError } from '../errors.js'
import { commitBlob } from '../kzg-commit.js'
import { RECORDED, pieceBytes, pieceHash as heldHash } from './recorded-pieces.js'

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')
const caught = (work: () => unknown): unknown => {
  try {
    work()
  } catch (error) {
    return error
  }
  return undefined
}

describe('the commitment of a blob, over the mainnet trusted setup', () => {
  it('is the point at infinity for the empty blob, and its versioned hash is 0x01 over the last 31 bytes of the commitment\'s SHA-256', () => {
    const commitment = commitBlob(new Uint8Array(BLOB_BYTES))
    expect(hex(commitment)).toBe(`c0${'00'.repeat(47)}`)
    const expected = createHash('sha256').update(commitment).digest()
    expect(hex(versionedHash(commitment))).toBe(`01${expected.subarray(1).toString('hex')}`)
  })

  it('refuses what is not a blob, and an element that is not below the scalar modulus', () => {
    expect(() => commitBlob(new Uint8Array(10))).toThrow(RangeError)
    const big = new Uint8Array(BLOB_BYTES)
    big.fill(0xff, 0, 32)
    expect(() => commitBlob(big)).toThrow()
  })

  it.each(Object.entries(RECORDED))('makes the hash Ethereum holds for the recorded piece %s (%s)', (_name, piece) => {
    const bytes = pieceBytes(piece)
    expect(bytes).toHaveLength(piece.length)
    expect(hex(pieceHash(bytes, commitBlob).subarray(0, HELD_HASH_BYTES))).toBe(piece.hash.slice(2))
  }, 30_000)
})

describe('a piece checked against the hash Ethereum holds', () => {
  const index = RECORDED['index.html']
  const piece = pieceBytes(index)
  const held = heldHash(index)

  it('is returned as it came when its hash is the held one', () => {
    expect(checkedPiece(piece, held, commitBlob)).toEqual(piece)
  })

  it('is a mismatch when one byte is changed, and when a byte is added or taken away', () => {
    const changed = piece.slice()
    changed[100] = (changed[100] ?? 0) ^ 1
    for (const tampered of [changed, Uint8Array.of(...piece, 0), piece.slice(0, -1), new Uint8Array(0)]) {
      const error = caught(() => checkedPiece(tampered, held, commitBlob))
      expect(error).toBeInstanceOf(EthStorageError)
      expect((error as EthStorageError).code).toBe('mismatch')
    }
  })

  it('is a mismatch when the held hash is another one, whatever the server says', () => {
    const other = held.slice()
    other[23] = (other[23] ?? 0) ^ 0x80
    expect((caught(() => checkedPiece(piece, other, commitBlob)) as EthStorageError).code).toBe('mismatch')
  })

  it('is a mismatch for the piece of another chunk of the same site: the right bytes under the wrong hash', () => {
    const favicon = RECORDED['favicon.ico']
    expect((caught(() => checkedPiece(pieceBytes(favicon), held, commitBlob)) as EthStorageError).code).toBe('mismatch')
  })

  it('is unavailable, never a mismatch, when the committer cannot run, and keeps its failure as the cause', () => {
    const broken: Committer = () => { throw new Error('no setup') }
    const error = caught(() => checkedPiece(piece, held, broken)) as EthStorageError
    expect(error.code).toBe('unavailable')
    expect((error.cause as Error).message).toBe('no setup')
  })

  it('is tooLarge past what a blob holds, and asks for a hash of 24 bytes', () => {
    expect((caught(() => checkedPiece(new Uint8Array(130_045), held, () => new Uint8Array(48))) as EthStorageError).code).toBe('tooLarge')
    expect(() => checkedPiece(piece, held.subarray(0, 23), commitBlob)).toThrow(TypeError)
  })
})
