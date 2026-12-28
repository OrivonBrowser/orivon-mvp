import { describe, expect, it } from 'vitest'
import { MAX_PIECE_BYTES } from '../blob.js'
import { EthStorageError } from '../errors.js'
import { ETHSTORAGE_LIMITS } from '../limits.js'
import { ETHSTORAGE_HOST, ETHSTORAGE_RPC, createPieceSource, plainWords } from '../pieces.js'
import type { Fetch } from '../pieces.js'
import { INDEX_HTML_ANSWER, RECORDED, pieceBytes } from './recorded-pieces.js'
import { bytesOf, readChunkAnswer, rpcResult } from './ethstorage-fixtures.js'

const STORE = '0x1E9796FA683CBDAA29B5FD5267FEBED6D4B9124B'
const NAME = new TextEncoder().encode('index.html')
const never = new AbortController().signal
const answering = (body: string, init: ResponseInit = { status: 200 }): Fetch => () => Promise.resolve(new Response(body, init))
const caught = async (work: Promise<unknown>): Promise<unknown> => {
  try {
    await work
  } catch (error) {
    return error
  }
  return undefined
}
const codeOf = async (work: Promise<unknown>): Promise<string | undefined> => {
  const error = await caught(work)
  return error instanceof EthStorageError ? error.code : undefined
}

describe('the piece EthStorage\'s server gives', () => {
  it('is the bytes of the recorded piece, read from the server\'s own answer byte for byte', async () => {
    const source = createPieceSource({ fetch: answering(rpcResult(INDEX_HTML_ANSWER)) })
    expect(await source(STORE, NAME, 0, never)).toEqual(pieceBytes(RECORDED['index.html']))
  })

  it('is asked with one POST of an eth_call of readChunk, to the server and the contract, and nothing of the person', async () => {
    let seen: { url: string, init: RequestInit } | undefined
    const fetch: Fetch = (url, init) => {
      seen = { url, init }
      return Promise.resolve(new Response(rpcResult(INDEX_HTML_ANSWER)))
    }
    await createPieceSource({ fetch })(STORE, NAME, 3, never)
    expect(seen?.url).toBe(`${ETHSTORAGE_RPC}/`)
    expect(ETHSTORAGE_HOST).toBe('rpc.mainnet.ethstorage.io:9545')
    expect(seen?.init).toMatchObject({ method: 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' })
    const call = JSON.parse(String(seen?.init.body)) as { method: string, params: [{ to: string, data: string }, string] }
    expect(call.method).toBe('eth_call')
    expect(call.params[0].to).toBe(STORE.toLowerCase())
    expect(call.params[0].data.startsWith('0x')).toBe(true)
    expect(call.params[1]).toBe('latest')
    expect(Object.keys(seen?.init.headers as Record<string, string>).sort()).toEqual(['accept', 'content-type'])
  })

  it('asks the server it was told to, and only an https: one without a sign-in', () => {
    expect(() => createPieceSource({ fetch: answering(''), rpc: 'http://example.org/' })).toThrow(TypeError)
    expect(() => createPieceSource({ fetch: answering(''), rpc: 'https://user:pass@example.org/' })).toThrow(TypeError)
    expect(() => createPieceSource({ fetch: answering(''), rpc: 'https://example.org:8443/' })).not.toThrow()
  })
})

describe('a server that does not give a piece', () => {
  it.each([[500], [502], [503], [429], [403]])('answering HTTP %i is unavailable, with the status', async (status) => {
    const error = await caught(createPieceSource({ fetch: answering('no', { status }) })(STORE, NAME, 0, never))
    expect(error).toMatchObject({ code: 'unavailable', facts: { reason: 'status', status } })
  })

  it('answering a JSON-RPC error is unavailable, with its code, and its words as the server\'s, cut short and plain', async () => {
    const said = `rate limited\n‮evil${'x'.repeat(500)}`
    const error = (await caught(createPieceSource({ fetch: answering(JSON.stringify({ error: { code: -32005, message: said } })) })(STORE, NAME, 0, never))) as EthStorageError
    expect(error.code).toBe('unavailable')
    expect(error.facts).toMatchObject({ reason: 'rpc-error', code: -32005 })
    const kept = String(error.facts['serverSaid'])
    expect(kept.length).toBeLessThanOrEqual(200)
    expect(kept).not.toMatch(/[\n‮]/u)
    expect(error.message).not.toContain('rate limited')
  })

  it.each([
    ['text that is not JSON', 'nope'],
    ['JSON that is not an object', '7'],
    ['no result', '{}'],
    ['a result that is not hex', JSON.stringify({ result: 'hello' })],
    ['a result that is not (bytes, bool)', JSON.stringify({ result: '0x1234' })]
  ])('answering %s is unavailable', async (_label, body) => {
    expect(await codeOf(createPieceSource({ fetch: answering(body) })(STORE, NAME, 0, never))).toBe('unavailable')
  })

  it('saying it does not have the piece is unavailable', async () => {
    const error = await caught(createPieceSource({ fetch: answering(rpcResult(readChunkAnswer(new Uint8Array(0), false))) })(STORE, NAME, 0, never))
    expect(error).toMatchObject({ code: 'unavailable', facts: { reason: 'missing' } })
  })

  it('not being reached is unavailable, with the failure as its cause', async () => {
    const failure = new TypeError('network down')
    const error = (await caught(createPieceSource({ fetch: () => Promise.reject(failure) })(STORE, NAME, 0, never))) as EthStorageError
    expect(error).toMatchObject({ code: 'unavailable', facts: { reason: 'network' } })
    expect(error.cause).toBe(failure)
  })
})

describe('a server that is too slow or too big', () => {
  it('is a timeout when nothing comes within the time allowed', async () => {
    const hang: Fetch = (_url, init) => new Promise((_resolve, reject) => { init.signal?.addEventListener('abort', () => { reject(new DOMException('aborted', 'AbortError')) }) })
    expect(await codeOf(createPieceSource({ fetch: hang, limits: { timeoutMs: 20 } })(STORE, NAME, 0, never))).toBe('timeout')
  })

  it('is a timeout when the answer starts and does not end', async () => {
    const slow: Fetch = (_url, init) => {
      const body = new ReadableStream<Uint8Array>({
        pull: (controller) => new Promise((_resolve, reject) => { init.signal?.addEventListener('abort', () => { reject(new DOMException('aborted', 'AbortError')); controller.error(new DOMException('aborted', 'AbortError')) }) })
      })
      return Promise.resolve(new Response(body))
    }
    expect(await codeOf(createPieceSource({ fetch: slow, limits: { timeoutMs: 20 } })(STORE, NAME, 0, never))).toBe('timeout')
  })

  it('is tooLarge when the server says its answer is past the bound, and reads none of it', async () => {
    let read = false
    const body = new ReadableStream<Uint8Array>({ pull: (controller) => { read = true; controller.close() } }, { highWaterMark: 0 })
    const fetch: Fetch = () => Promise.resolve(new Response(body, { headers: { 'content-length': String(ETHSTORAGE_LIMITS.answerBytes + 1) } }))
    expect(await codeOf(createPieceSource({ fetch })(STORE, NAME, 0, never))).toBe('tooLarge')
    expect(read).toBe(false)
  })

  it('is tooLarge when the answer goes on past the bound without saying so, and stops reading there', async () => {
    let pulled = 0
    const body = new ReadableStream<Uint8Array>({ pull: (controller) => { pulled++; controller.enqueue(new Uint8Array(65_536)) } })
    expect(await codeOf(createPieceSource({ fetch: () => Promise.resolve(new Response(body)) })(STORE, NAME, 0, never))).toBe('tooLarge')
    expect(pulled).toBeLessThan(Math.ceil(ETHSTORAGE_LIMITS.answerBytes / 65_536) + 3)
  })

  it('is tooLarge when the piece is one byte more than a blob holds, and takes one that holds exactly that to the check', async () => {
    expect(await codeOf(createPieceSource({ fetch: answering(rpcResult(readChunkAnswer(bytesOf(MAX_PIECE_BYTES + 1)))) })(STORE, NAME, 0, never))).toBe('tooLarge')
    expect((await createPieceSource({ fetch: answering(rpcResult(readChunkAnswer(bytesOf(MAX_PIECE_BYTES)))) })(STORE, NAME, 0, never)).length).toBe(MAX_PIECE_BYTES)
  })

  it('keeps every bound in one place, each below what a page could hold in memory', () => {
    expect(ETHSTORAGE_LIMITS.answerBytes).toBeLessThan(1_048_576)
    expect(ETHSTORAGE_LIMITS.fileBytes).toBeLessThanOrEqual(16 * 1_048_576)
    expect(ETHSTORAGE_LIMITS.fileChunks * 130_044).toBeGreaterThanOrEqual(ETHSTORAGE_LIMITS.fileBytes)
  })

  it('reads an error answer for its words and no more than the bound for them', async () => {
    const big = 'e'.repeat(ETHSTORAGE_LIMITS.errorBytes * 4)
    const error = (await caught(createPieceSource({ fetch: answering(big, { status: 502 }) })(STORE, NAME, 0, never))) as EthStorageError
    expect(String(error.facts['serverSaid']).length).toBeLessThanOrEqual(200)
  })
})

describe('a read whose page leaves', () => {
  it('ends aborted and asks nothing when the signal has fired', async () => {
    let asked = 0
    const source = createPieceSource({ fetch: () => { asked++; return Promise.resolve(new Response('')) } })
    const gone = new AbortController()
    gone.abort()
    expect(await caught(source(STORE, NAME, 0, gone.signal))).toMatchObject({ name: 'AbortError' })
    expect(asked).toBe(0)
  })

  it('ends aborted when the signal fires while the server is being waited for, not as a timeout', async () => {
    const hang: Fetch = (_url, init) => new Promise((_resolve, reject) => { init.signal?.addEventListener('abort', () => { reject(new DOMException('aborted', 'AbortError')) }) })
    const gone = new AbortController()
    const pending = caught(createPieceSource({ fetch: hang })(STORE, NAME, 0, gone.signal))
    gone.abort()
    expect(await pending).toMatchObject({ name: 'AbortError' })
  })
})

describe('plain words', () => {
  it('drops control and direction characters and cuts at 200', () => {
    expect(plainWords(' a\u0000b\nc‮d ')).toBe('a b c d')
    expect(plainWords('x'.repeat(300))).toHaveLength(200)
  })
})
