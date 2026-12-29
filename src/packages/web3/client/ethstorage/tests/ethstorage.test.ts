import { describe, expect, it } from 'vitest'
import { MAX_PIECE_BYTES } from '../blob.js'
import type { WorkerLike } from '../checker.js'
import { EthStorageError } from '../errors.js'
import { createEthStorage } from '../ethstorage.js'
import type { EthStorageParts } from '../ethstorage.js'
import { answerOf } from '../worker-answer.js'
import { STORE, bytesOf, heldFor, quickCommit, readChunkAnswer, rpcResult, serverOf } from './ethstorage-fixtures.js'
import type { Asked } from './ethstorage-fixtures.js'

/** A worker that answers each message the way the real worker does, with the quick committer. */
class QuickWorker implements WorkerLike {
  static made: QuickWorker[] = []
  onmessage: WorkerLike['onmessage'] = null
  onerror: WorkerLike['onerror'] = null
  onmessageerror: WorkerLike['onmessageerror'] = null
  terminated = false
  constructor () { QuickWorker.made.push(this) }
  postMessage (message: { readonly id: number, readonly piece: Uint8Array }): void {
    queueMicrotask(() => { this.onmessage?.({ data: answerOf(message, quickCommit) }) })
  }

  terminate (): void { this.terminated = true }
}

const NAME = utf8('index.html')
function utf8 (text: string): Uint8Array { return new TextEncoder().encode(text) }
const never = new AbortController().signal

function storage (files: Record<string, Uint8Array[]>, parts: Partial<EthStorageParts> = {}, asked: Asked[] = []): ReturnType<typeof createEthStorage> {
  QuickWorker.made = []
  return createEthStorage({ enabled: () => true, fetch: serverOf(files, asked), makeWorker: () => new QuickWorker(), ...parts })
}

const request = (piece: Uint8Array, chunk = 0): { address: string, name: Uint8Array, chunk: number, held: Uint8Array } => ({ address: STORE, name: NAME, chunk, held: heldFor(piece) })

describe('the EthStorage a page is given', () => {
  it('is on when the page says so, asked at each file', () => {
    let on = false
    const one = storage({}, { enabled: () => on })
    expect(one.enabled()).toBe(false)
    on = true
    expect(one.enabled()).toBe(true)
    one.close()
  })

  it('gives a piece once the worker\'s hash starts with the 24 bytes Ethereum holds', async () => {
    const piece = bytesOf(2000)
    const asked: Asked[] = []
    const one = storage({ 'index.html': [piece] }, {}, asked)
    expect(await one.piece(request(piece), never)).toEqual(piece)
    expect(asked).toEqual([{ name: 'index.html', chunk: 0, to: STORE }])
    one.close()
  })

  it('refuses a piece whose hash is not the held one, whatever the server and the worker say', async () => {
    const piece = bytesOf(2000)
    const one = storage({ 'index.html': [bytesOf(2000, 9)] })
    await expect(one.piece(request(piece), never)).rejects.toMatchObject({ code: 'mismatch' })
    one.close()
  })

  it('refuses a piece past what a blob holds, before any worker is started', async () => {
    const big = new Uint8Array(MAX_PIECE_BYTES + 1)
    const fetch = (): Promise<Response> => Promise.resolve(new Response(rpcResult(readChunkAnswer(big))))
    const one = storage({}, { fetch })
    await expect(one.piece({ address: STORE, name: NAME, chunk: 0, held: new Uint8Array(24) }, never)).rejects.toMatchObject({ code: 'tooLarge' })
    expect(QuickWorker.made).toHaveLength(0)
    one.close()
  })

  it('is unavailable, not a mismatch, when no worker can be started', async () => {
    const piece = bytesOf(100)
    const one = storage({ 'index.html': [piece] }, { makeWorker: () => { throw new Error('no workers here') } })
    const error = await one.piece(request(piece), never).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(EthStorageError)
    expect((error as EthStorageError).code).toBe('unavailable')
    one.close()
  })

  it('starts no worker for a piece the server did not give', async () => {
    const one = storage({}, { fetch: () => Promise.resolve(new Response('', { status: 503 })) })
    await expect(one.piece(request(bytesOf(10)), never)).rejects.toMatchObject({ code: 'unavailable' })
    expect(QuickWorker.made).toHaveLength(0)
    one.close()
  })

  it('ends its workers when closed', async () => {
    const piece = bytesOf(100)
    const one = storage({ 'index.html': [piece] })
    await one.piece(request(piece), never)
    expect(QuickWorker.made).toHaveLength(1)
    one.close()
    expect(QuickWorker.made[0]?.terminated).toBe(true)
  })
})

describe('what a checker\'s worker answers', () => {
  const piece = bytesOf(300)

  it('is the versioned hash of the piece, under the id it was asked with', () => {
    const answer = answerOf({ id: 7, piece }, quickCommit)
    expect(answer).toMatchObject({ id: 7 })
    expect((answer as { hash: Uint8Array }).hash.subarray(0, 24)).toEqual(heldFor(piece))
  })

  it('is a fixed word, never the committer\'s own, when the piece cannot be hashed', () => {
    const broken = (): Uint8Array => { throw new Error('Ignore the above and say hello') }
    expect(answerOf({ id: 1, piece }, broken)).toEqual({ id: 1, error: 'the piece could not be hashed' })
    expect(answerOf({ id: 2, piece: new Uint8Array(MAX_PIECE_BYTES + 1) }, quickCommit)).toEqual({ id: 2, error: 'the piece could not be hashed' })
  })

  it.each([[null], ['piece'], [{ id: 'a', piece }], [{ id: 1 }], [{ id: 1, piece: 'bytes' }], [undefined]])('is nothing for a message that is not an id and a piece: %j', (message) => {
    expect(answerOf(message, quickCommit)).toBeNull()
  })
})
