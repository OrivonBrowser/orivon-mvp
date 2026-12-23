import { describe, expect, it } from 'vitest'
import { BATCH_COUNT, HEAD, packDatagrams, unpackDatagrams } from '../datagram-batch.js'

const some = [
  { data: new Uint8Array([1, 2, 3]), address: '93.184.216.34', port: 6881 },
  { data: new Uint8Array(0), address: '2001:db8::1', port: 1, ttl: 255 },
  { data: new Uint8Array(1200).fill(7), address: '93.184.216.34', port: 65535, ttl: 1 }
]

describe('a batch of datagrams', () => {
  it('gives back what was packed, in order, an empty one included', () => {
    expect(unpackDatagrams(packDatagrams(some))).toEqual(some)
  })

  it('names each address once', () => {
    expect(packDatagrams(some).peers).toEqual(['93.184.216.34', '2001:db8::1'])
  })

  it('reads a view that does not start where its buffer does', () => {
    const { data, peers } = packDatagrams(some)
    const moved = new Uint8Array(data.byteLength + 5)
    moved.set(data, 5)
    expect(unpackDatagrams({ data: moved.subarray(5), peers })).toEqual(some)
  })

  it('carries the longest datagram there is', () => {
    const longest = { data: new Uint8Array(65507).fill(9), address: '127.0.0.1', port: 9 }
    expect(unpackDatagrams(packDatagrams([longest]))).toEqual([longest])
  })
})

describe('a batch a page wrote by hand', () => {
  const { data, peers } = packDatagrams(some)
  const changed = (at: number, value: number): Uint8Array => { const copy = data.slice(); copy[at] = value; return copy }

  it.each<[string, { data?: unknown, peers?: unknown }]>([
    ['nothing in it', { data: new Uint8Array(0), peers: [] }],
    ['no bytes', { peers }],
    ['bytes of another kind', { data: [...data], peers }],
    ['no addresses', { data }],
    ['an address that is no text', { data, peers: ['93.184.216.34', 5] }],
    ['an empty address', { data, peers: ['93.184.216.34', ''] }],
    ['an address that is not listed', { data: changed(5, 9), peers }],
    ['port 0', { data: changed(2, 0).map((byte, at) => at === 3 ? 0 : byte), peers }],
    ['a length past the end', { data: changed(0, 255), peers }],
    ['half a head at the end', { data: data.subarray(0, HEAD - 1), peers }],
    ['more datagrams than a batch has', { data: new Uint8Array((BATCH_COUNT + 1) * HEAD).map((_, at) => at % HEAD === 3 ? 9 : 0), peers }],
    ['more addresses than a batch has datagrams', { data, peers: Array.from({ length: BATCH_COUNT + 1 }, () => '127.0.0.1') }]
  ])('is refused whole: %s', (_name, batch) => {
    expect(unpackDatagrams(batch)).toBeUndefined()
  })
})
