import { describe, expect, it } from 'vitest'
import { utf8 } from '../bytes.js'
import { ChunkedBody, type Piece } from '../chunks.js'
import { LIMITS } from '../limits.js'
import { failure, text } from './synthetic.test-helpers.js'

const piece = (key: string, body: string, next: string | null = null): Piece => ({ key, body: utf8(body), next, url: `web3://x.eth/${key}` })

/** A request function over a list of pieces, which counts what it was asked and from where. */
function chunksOf (list: readonly Piece[]) {
  const asked: string[] = []
  const request = (next: string, fromUrl: string): Promise<Piece> => {
    asked.push(`${fromUrl.slice('web3://x.eth/'.length)}>${next}`)
    const found = list.find((one) => one.key === next)
    return found === undefined ? Promise.reject(new Error(`no chunk ${next}`)) : Promise.resolve(found)
  }
  return { request, asked }
}

const whole = (body: ChunkedBody) => body.slice(0, 1_000_000)

describe('chunks (ERC-7617), read as one body', () => {
  it('is the first body alone when there is no next header, and asks for nothing', async () => {
    const { request, asked } = chunksOf([])
    const body = new ChunkedBody(piece('a', 'start'), request)
    expect(body.complete).toBe(true)
    const read = await whole(body)
    expect(text(read.bytes)).toBe('start')
    expect(read.end).toBe(true)
    expect(asked).toEqual([])
  })

  it('joins the bodies in order, taking the next address from each chunk and the address it came from', async () => {
    const { request, asked } = chunksOf([piece('b', 'middle', 'c'), piece('c', 'end')])
    const body = new ChunkedBody(piece('a', 'start', 'b'), request)
    const read = await whole(body)
    expect(text(read.bytes)).toBe('startmiddleend')
    expect(read.end).toBe(true)
    expect(asked).toEqual(['a>b', 'b>c'])
  })

  it.each([
    ['a chunk that points back at the first', [piece('b', 'y', 'a'), piece('a', 'x', 'b')]],
    ['a chunk that points at itself', [piece('b', 'y', 'b')]],
    ['a ring of three', [piece('b', 'y', 'c'), piece('c', 'z', 'b')]]
  ])('is an error for %s', async (_label, list) => {
    const body = new ChunkedBody(piece('a', 'x', 'b'), chunksOf(list).request)
    const error = await failure(whole(body))
    expect(error.code).toBe('bad-answer')
    expect(error.facts).toMatchObject({ reason: 'chunk-loop' })
  })

  it('reads 512 chunks and refuses the 513th without asking for it', async () => {
    const make = (count: number) => {
      const list = Array.from({ length: count - 1 }, (_, index) => piece(`c${index + 1}`, 'x', index + 2 < count ? `c${index + 2}` : null))
      const source = chunksOf(list)
      return { body: new ChunkedBody(piece('c0', 'x', 'c1'), source.request), asked: source.asked }
    }
    const fits = make(LIMITS.chunks)
    expect((await whole(fits.body)).bytes).toHaveLength(512)
    const over = make(LIMITS.chunks + 1)
    const error = await failure(whole(over.body))
    expect(error.code).toBe('too-large')
    expect(error.facts).toMatchObject({ what: 'chunks', limit: 512 })
    expect(over.asked).toHaveLength(LIMITS.chunks - 1)
  })

  it('refuses more bytes in all than the limit, counting the first chunk, before keeping the chunk that passes it', async () => {
    const limits = { maxChunks: 512, maxBytes: 11, windowBytes: 1024 }
    const { request } = chunksOf([piece('b', 'yyyy', 'c'), piece('c', 'zzzz')])
    const error = await failure(whole(new ChunkedBody(piece('a', 'xxxx', 'b'), request, limits)))
    expect(error.facts).toMatchObject({ what: 'total', limit: 11 })
    const fits = new ChunkedBody(piece('a', 'xxxx', 'b'), request, { ...limits, maxBytes: 12 })
    expect((await whole(fits)).bytes).toHaveLength(12)
    expect(() => new ChunkedBody(piece('a', 'xxxxx'), request, { ...limits, maxBytes: 4 })).toThrow('too-large')
  })

  it('keeps the limits of the design by default', () => {
    expect(LIMITS.chunks).toBe(512)
    expect(LIMITS.chunkedBytes).toBe(16 * 1024 * 1024)
  })
})

describe('chunks read in slices by offset', () => {
  /** Six chunks of four bytes each: 000011112222333344445555. */
  const six = () => {
    const list = ['1', '2', '3', '4', '5'].map((digit, index, all) => piece(`c${digit}`, digit.repeat(4), index + 1 < all.length ? `c${Number(digit) + 1}` : null))
    const source = chunksOf(list)
    return { body: new ChunkedBody(piece('c0', '0000', 'c1'), source.request, { maxChunks: 512, maxBytes: 1 << 20, windowBytes: 1 << 20 }), asked: source.asked }
  }

  it('asks for the chunks a slice needs and no more, and says the end is not reached', async () => {
    const { body, asked } = six()
    const read = await body.slice(0, 10)
    expect(text(read.bytes)).toBe('0000111122')
    expect(read.end).toBe(false)
    expect(asked).toHaveLength(2)
  })

  it('does not ask again for what an earlier slice already read, and cuts a slice inside a chunk', async () => {
    const { body, asked } = six()
    await body.slice(0, 10)
    const again = await body.slice(6, 4)
    expect(text(again.bytes)).toBe('1122')
    expect(asked).toHaveLength(2)
    const rest = await body.slice(10, 1000)
    expect(text(rest.bytes)).toBe('22333344445555')
    expect(rest.end).toBe(true)
    expect(asked).toHaveLength(5)
  })

  it('says the end is reached only when the last chunk is, and gives nothing past it', async () => {
    const { body } = six()
    expect((await body.slice(0, 1000)).end).toBe(true)
    const past = await body.slice(24, 8)
    expect(past.bytes).toHaveLength(0)
    expect(past.end).toBe(true)
    const exact = await body.slice(20, 4)
    expect(text(exact.bytes)).toBe('5555')
    expect(exact.end).toBe(true)
  })

  it('serialises slices that start together, so a chunk is asked for once', async () => {
    const { body, asked } = six()
    const reads = await Promise.all([body.slice(0, 1000), body.slice(0, 1000), body.slice(4, 8)])
    expect(reads.map((read) => read.bytes.length)).toEqual([24, 24, 8])
    expect(asked).toHaveLength(5)
  })

  it('reads a chunk again when it fell out of the window, and it must come back the same', async () => {
    const list = [piece('c1', '1111', 'c2'), piece('c2', '2222')]
    const source = chunksOf(list)
    const body = new ChunkedBody(piece('c0', '0000', 'c1'), source.request, { maxChunks: 512, maxBytes: 1 << 20, windowBytes: 4 })
    await body.slice(0, 1000)
    expect(source.asked).toHaveLength(2)
    expect(text((await body.slice(4, 4)).bytes)).toBe('1111')
    expect(source.asked).toHaveLength(3)
    expect(text((await body.slice(4, 4)).bytes)).toBe('1111')
    expect(source.asked).toHaveLength(3)
    expect(text((await body.slice(8, 4)).bytes)).toBe('2222')
    expect(source.asked).toHaveLength(4)

    let same = true
    const changing = (next: string): Promise<Piece> => Promise.resolve(next === 'c1' ? piece('c1', same ? '1111' : '9999', 'c2') : piece('c2', '2222'))
    const watched = new ChunkedBody(piece('c0', '0000', 'c1'), changing, { maxChunks: 512, maxBytes: 1 << 20, windowBytes: 4 })
    await watched.slice(0, 1000)
    same = false
    expect(text((await watched.slice(8, 4)).bytes)).toBe('2222')
    const error = await failure(watched.slice(4, 4))
    expect(error.code).toBe('bad-answer')
    expect(error.facts).toMatchObject({ reason: 'chunk-changed' })
  })

  it('keeps going after a failed slice: the next slice asks again', async () => {
    let fail = true
    const request = (): Promise<Piece> => (fail ? Promise.reject(new Error('node down')) : Promise.resolve(piece('c1', '1111')))
    const body = new ChunkedBody(piece('c0', '0000', 'c1'), request)
    await expect(body.slice(0, 8)).rejects.toThrow('node down')
    fail = false
    expect(text((await body.slice(0, 8)).bytes)).toBe('00001111')
  })
})
