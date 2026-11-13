import { describe, expect, it } from 'vitest'
import { Web3Error } from '../../errors.js'
import { open } from '../../tests/client.test-helpers.js'
import { wordsFor } from '../../words.js'
import { MAX_PIECE_BYTES } from '../blob.js'
import { EthStorageError } from '../errors.js'
import { ETHSTORAGE_LIMITS } from '../limits.js'
import { STORE, bytesOf, ethstorageOver, serverOf, setupFiles, stored } from './ethstorage-fixtures.js'
import type { Asked } from './ethstorage-fixtures.js'

const failed = async (work: Promise<unknown>): Promise<Web3Error> => {
  try {
    await work
  } catch (error) {
    if (error instanceof Web3Error) return error
    throw error
  }
  throw new Error('the read was expected to fail')
}

const fullPieces = (count: number): Uint8Array[] => Array.from({ length: count }, (_, index) => bytesOf(MAX_PIECE_BYTES, index + 1))

describe('what is fetched of a file is held to the size Ethereum gave, not to what the directory says of its pieces', () => {
  it('stops at the piece that takes the pieces past the size, for a directory that says one byte in 256 pieces', async () => {
    const pieces = fullPieces(ETHSTORAGE_LIMITS.fileChunks)
    const asked: Asked[] = []
    const setup = setupFiles({ 'big.bin': stored(pieces, { size: 1 }) }, ethstorageOver(serverOf({ 'big.bin': pieces }, asked)))
    const mount = await open(setup.client, STORE)
    const error = await failed(setup.client.read(mount, '/big.bin', '', 0, 1_048_576))
    expect(error.facts).toMatchObject({ reason: 'ethstorage-size', expected: 1 })
    expect(asked.length).toBeLessThanOrEqual(ETHSTORAGE_LIMITS.chunksAtOnce)
  }, 60_000)

  it('stops once the pieces fetched are more than the size of a file of the largest size, 256 full pieces long', async () => {
    const pieces = fullPieces(ETHSTORAGE_LIMITS.fileChunks)
    const asked: Asked[] = []
    const setup = setupFiles({ 'big.bin': stored(pieces, { size: ETHSTORAGE_LIMITS.fileBytes }) }, ethstorageOver(serverOf({ 'big.bin': pieces }, asked)))
    const mount = await open(setup.client, STORE)
    const error = await failed(setup.client.read(mount, '/big.bin', '', 0, 1_048_576))
    expect(error.facts).toMatchObject({ reason: 'ethstorage-size', expected: ETHSTORAGE_LIMITS.fileBytes })
    expect(asked.length).toBeLessThanOrEqual(Math.ceil(ETHSTORAGE_LIMITS.fileBytes / MAX_PIECE_BYTES) + ETHSTORAGE_LIMITS.chunksAtOnce)
    expect(asked.length).toBeLessThan(ETHSTORAGE_LIMITS.fileChunks)
  }, 60_000)

  it('is still the whole file, every byte, when the pieces add up to the size', async () => {
    const pieces = [bytesOf(MAX_PIECE_BYTES, 1), bytesOf(MAX_PIECE_BYTES, 2), bytesOf(77, 3)]
    const setup = setupFiles({ 'a.bin': stored(pieces) }, ethstorageOver(serverOf({ 'a.bin': pieces })))
    const mount = await open(setup.client, STORE)
    const body = (await setup.client.read(mount, '/a.bin', '', 0, 1_048_576)).bytes
    expect(Buffer.from(body).equals(Buffer.concat(pieces))).toBe(true)
  })

  it('refuses a size that its pieces cannot hold before asking Ethereum for any hash or the server for any piece', async () => {
    const pieces = fullPieces(2)
    const asked: Asked[] = []
    const setup = setupFiles({ 'a.bin': stored(pieces, { size: 2 * MAX_PIECE_BYTES + 1 }) }, ethstorageOver(serverOf({ 'a.bin': pieces }, asked)))
    const mount = await open(setup.client, STORE)
    const error = await failed(setup.client.read(mount, '/a.bin', '', 0, 1_048_576))
    expect(error.code).toBe('bad-answer')
    expect(error.facts).toMatchObject({ reason: 'ethstorage-size', expected: 2 * MAX_PIECE_BYTES + 1 })
    expect(setup.seen.filter((call) => call.startsWith('getChunkHash'))).toEqual([])
    expect(asked).toHaveLength(0)
  })
})

describe('the name of a file is held to a length before it is sent anywhere', () => {
  it('refuses a defaultFile that makes the name longer than a file name may be, asking for nothing about the file', async () => {
    const long = 'x'.repeat(ETHSTORAGE_LIMITS.nameBytes + 1)
    const pieces = [bytesOf(16, 1)]
    const asked: Asked[] = []
    const setup = setupFiles({ [long]: stored(pieces) }, ethstorageOver(serverOf({ [long]: pieces }, asked)), { defaultFile: long })
    const mount = await open(setup.client, STORE)
    const error = await failed(setup.client.read(mount, '/', '', 0, 1_048_576))
    expect(error.code).toBe('too-large')
    expect(error.facts).toMatchObject({ what: 'name', limit: ETHSTORAGE_LIMITS.nameBytes })
    expect(setup.seen).not.toContain('getStorageMode(bytes)')
    expect(asked).toHaveLength(0)
    expect(wordsFor(error).length).toBeLessThanOrEqual(140)
  })

  it('reads a name of exactly the longest length', async () => {
    const name = 'y'.repeat(ETHSTORAGE_LIMITS.nameBytes)
    const pieces = [bytesOf(16, 1)]
    const setup = setupFiles({ [name]: stored(pieces) }, ethstorageOver(serverOf({ [name]: pieces })), { defaultFile: name })
    const mount = await open(setup.client, STORE)
    expect((await setup.client.read(mount, '/', '', 0, 1_048_576)).bytes).toEqual(pieces[0])
  })
})

describe('a check that could not be made is the browser\'s failure, not EthStorage\'s', () => {
  const broken = (reason: string) => {
    const piece = bytesOf(40, 1)
    const base = ethstorageOver(serverOf({ 'a.bin': [piece] }))
    const ethstorage = { enabled: base.enabled, piece: () => Promise.reject(new EthStorageError('unavailable', { reason })) }
    return setupFiles({ 'a.bin': stored([piece]) }, ethstorage)
  }

  it.each([['checker'], ['closed'], ['busy']])('words a piece the checker gave up on (%s) as the browser not checking', async (reason) => {
    const setup = broken(reason)
    const mount = await open(setup.client, STORE)
    const error = await failed(setup.client.read(mount, '/a.bin', '', 0, 1000))
    expect(error.code).toBe('ethstorage-unavailable')
    expect(error.facts).toMatchObject({ reason })
    expect(wordsFor(error)).not.toContain('EthStorage did not give')
    expect(wordsFor(error)).toContain('This browser')
    expect(wordsFor(error).length).toBeLessThanOrEqual(140)
  })

  it('still words a server that did not answer as EthStorage not giving the file', async () => {
    const setup = broken('network')
    const mount = await open(setup.client, STORE)
    const error = await failed(setup.client.read(mount, '/a.bin', '', 0, 1000))
    expect(error.facts['reason']).toBeUndefined()
    expect(wordsFor(error)).toBe('EthStorage did not give this file just now.')
  })
})
