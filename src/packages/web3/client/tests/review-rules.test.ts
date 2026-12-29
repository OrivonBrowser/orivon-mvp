// The rules the reviews of this client set, each proved against the client itself: a limit is applied before the work it bounds, an
// ABI answer pays for every dynamic value it makes, a name in an argument is never looked up and no offchain lookup is followed,
// a chain of chunks is bounded, and a content encoding is passed on, never undone.

import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { decode } from '../abi-decode.js'
import { AbiError, encode } from '../abi.js'
import { buildAutoRequest, parseReturns } from '../auto.js'
import { fromHex, toHex } from '../bytes.js'
import { LIMITS, MIB } from '../limits.js'
import { openReader } from '../reader.js'
import { parseWritten } from '../host.js'
import { parseWeb3Url } from '../url.js'
import { problemOf } from '../words.js'
import { fakeChain } from './chain.test-helpers.js'
import { headerPairs, open, setup } from './client.test-helpers.js'
import { failure, MAIN, resourceContract, text, thrown, withMode, word } from './synthetic.test-helpers.js'

describe('every limit is checked before the work it bounds', () => {
  it('refuses calldata past the limit before the chain is asked', async () => {
    const chain = fakeChain({ contracts: { [MAIN]: () => new Uint8Array(0) } })
    const error = await failure(openReader(chain, 1).call(MAIN, new Uint8Array(LIMITS.calldataBytes + 1)))
    expect(error.facts).toMatchObject({ reason: 'too-long' })
    expect(chain.calls()).toHaveLength(0)
  })

  it('refuses a return past the limit before decoding any of it', async () => {
    const huge = new Uint8Array(LIMITS.returnBytes + 1).fill(0xff)
    const { client } = setup({ [MAIN]: withMode('manual', () => huge) })
    const error = await failure(client.read(await open(client, MAIN), '/', '', 0, 10))
    expect(error.code).toBe('too-large')
    expect(error.facts).toMatchObject({ what: 'return' })
  })

  it('refuses a path or a query past the limit before any call and before any parsing of it', async () => {
    const { client, chain } = setup({ [MAIN]: withMode('manual', () => new Uint8Array(0)) })
    const mount = await open(client, MAIN)
    const before = chain.calls().length
    expect((await failure(client.read(mount, '/' + '%'.repeat(LIMITS.pathChars), '', 0, 10))).facts).toMatchObject({ reason: 'too-long' })
    expect((await failure(client.read(mount, '/', '%'.repeat(LIMITS.queryChars + 1), 0, 10))).facts).toMatchObject({ reason: 'too-long' })
    expect(chain.calls()).toHaveLength(before)
  })

  it('refuses a URL, a written address and a list of returns past their limits without reading them', () => {
    expect(thrown(() => parseWeb3Url(`web3://a.eth/${'%'.repeat(LIMITS.urlLength)}`)).facts).toMatchObject({ reason: 'too-long' })
    expect(thrown(() => parseWritten('a'.repeat(LIMITS.writtenChars + 1))).facts).toMatchObject({ reason: 'too-long' })
    expect(thrown(() => parseReturns(`(${Array(LIMITS.returnsMembers + 1).fill('uint8').join(',')})`)).facts).toMatchObject({ reason: 'returns' })
    const wide = `(${Array(100_000).fill('uint8').join(',')})`
    expect(thrown(() => parseReturns(wide)).facts).toMatchObject({ reason: 'returns', detail: 'too many members' })
  })

  it('refuses a type nested past the limit before it recurses, however deep the text', () => {
    expect(() => decode(['('.repeat(100_000) + 'uint8' + ')'.repeat(100_000)], new Uint8Array(32))).toThrow(AbiError)
    expect(thrown(() => buildAutoRequest('/f', `returns=${'('.repeat(100_000)}`)).facts).toMatchObject({ reason: 'returns' })
  })
})

describe('an ABI answer pays for every dynamic value it makes', () => {
  it('refuses overlapping offsets that would multiply a small answer, however they are laid out', () => {
    const inner = word(600) + word(7).repeat(600)
    const outer = word(32) + word(600) + word(600 * 32).repeat(600) + inner
    expect(() => decode(['uint256[][]'], fromHex('0x' + outer))).toThrow('more values than the answer can hold')
    const three = word(32) + word(40) + word(40 * 32).repeat(40) + word(40) + (word(40) + word(1).repeat(40)).repeat(1)
    expect(() => decode(['uint256[][][]'], fromHex('0x' + three))).toThrow(AbiError)
  })

  it('refuses a fixed array of fixed arrays of dynamic values whose head cannot fit the answer, without allocating it', () => {
    expect(() => decode(['string[65536][65536]'], new Uint8Array(64))).toThrow(AbiError)
    expect(() => decode(['(string,bytes)[65536][65536]'], new Uint8Array(64))).toThrow(AbiError)
    expect(() => decode(['uint256[65536][65536]'], new Uint8Array(64))).toThrow(AbiError)
  })

  it('charges the bytes of strings and bytes once per copy, so many offsets to one long string cost what they copy', () => {
    const long = word(4096) + '61'.repeat(4096)
    const data = fromHex('0x' + word(32) + word(2) + word(64) + word(64) + long)
    expect(() => decode(['string[]'], data)).toThrow('more bytes than the answer can hold')
    const answer = encode(['uint16', 'bytes', '(string,string)[]'], [200, new Uint8Array(0), Array.from({ length: 8 }, () => ['a'.repeat(100), 'b'.repeat(100)])])
    expect(decode(['uint16', 'bytes', '(string,string)[]'], answer)).toHaveLength(3)
  })

  it('is a bad-answer, not a crash, when a contract answers a request with a crafted layout', async () => {
    const crafted = fromHex('0x' + word(200) + word(96) + word(128) + word(0) + word(520) + word(32 * 520).repeat(520) + word(64) + word(64) + word(32768) + '61'.repeat(32768))
    const { client } = setup({ [MAIN]: withMode('5219', () => crafted) })
    const error = await failure(client.read(await open(client, MAIN), '/', '', 0, 10))
    expect(error.code).toBe('bad-answer')
    expect(error.facts).toMatchObject({ reason: 'abi' })
  })
})

describe('a name is never looked up but the host\'s, and no offchain lookup is followed', () => {
  it('refuses every way of writing a name as an argument, asking neither the names nor the chain', async () => {
    const { client, names, chain } = setup({ [MAIN]: withMode('empty', () => new Uint8Array(0)) }, { 'evil.eth': { contentContract: MAIN, address: MAIN } })
    const mount = await open(client, MAIN)
    const before = chain.calls().length
    for (const path of ['/f/evil.eth', '/f/address!evil.eth', '/f/string!x/evil.eth', '/f/evil.eth/1', '/f/%65vil.eth', '/f/ev%69l.eth']) {
      const error = await failure(client.read(mount, path, '', 0, 10))
      expect(error.facts, path).toMatchObject({ reason: 'name-argument' })
    }
    expect(names.asked).toEqual([])
    expect(chain.calls()).toHaveLength(before)
  })

  it('asks only for the host name, however many reads and chunks a mount makes', async () => {
    const contract = resourceContract((resource) => (resource[0] === 'next' ? { body: 'b' } : { body: 'a', headers: { 'web3-next-chunk': 'web3://site.eth/next' } }))
    const { client, names } = setup({ [MAIN]: contract }, { 'site.eth': { contentContract: MAIN, address: null }, 'x.eth': { contentContract: MAIN, address: null } })
    const mount = await open(client, 'site.eth')
    await client.read(mount, '/', '', 0, 10)
    await client.read(mount, '/other', 'q=x.eth', 0, 10)
    expect(names.asked.map((asked) => asked.name)).toEqual(['site.eth'])
  })

  it('treats an OffchainLookup revert as a refusal that names the servers and goes no further', async () => {
    const lookup = '0x556f1830' + toHex(encode(['address', 'string[]', 'bytes', 'bytes4', 'bytes'], [MAIN, ['https://gateway.example/{sender}/{data}.json', 'ftp://nope.example/', 'https://Second.Example:8443/x'], '0x1234', '0x12345678', '0x']))
    const { client, chain } = setup({ [MAIN]: withMode('manual', () => ({ revert: fromHex(lookup) })) })
    const mount = await open(client, MAIN)
    const before = chain.log.length
    const error = await failure(client.read(mount, '/', '', 0, 10))
    expect(error.code).toBe('reverted')
    expect(error.facts).toMatchObject({ offchainLookup: true, servers: ['gateway.example', 'second.example'] })
    expect(problemOf(error)).toBe('unsupported')
    expect(chain.log.length - before).toBe(1)
  })

  it('has no way to ask for an offchain lookup: the chain it is handed is asked for a block, code and a call, and nothing else', () => {
    const chain = fakeChain()
    expect(Object.keys(chain).filter((key) => !['log', 'calls', 'setBlock'].includes(key)).sort()).toEqual(['block', 'call', 'getCode'])
  })
})

describe('a body in chunks is bounded in count and in bytes', () => {
  it('stops at the chunk limit and at the byte limit with the facts that name them', async () => {
    const chunk = (index: number) => (index < LIMITS.chunks + 5 ? { body: 'x', headers: { 'web3-next-chunk': `/${index + 1}` } } : { body: 'end' })
    const { client } = setup({ [MAIN]: resourceContract((resource) => chunk(Number(resource[0] ?? '0'))) })
    const count = await failure(client.read(await open(client, MAIN), '/0', '', 0, MIB))
    expect(count.facts).toMatchObject({ what: 'chunks', limit: LIMITS.chunks })

    const block = new Uint8Array(MIB - 1024).fill(7)
    const heavy = setup({ [MAIN]: resourceContract((resource) => ({ body: block, headers: { 'web3-next-chunk': `/${Number(resource[0] ?? '0') + 1}` } })) })
    const total = await failure(heavy.client.read(await open(heavy.client, MAIN), '/0', '', 17 * MIB, MIB))
    expect(total.facts).toMatchObject({ what: 'total', limit: LIMITS.chunkedBytes })
  })
})

describe('a content encoding is passed on and never undone', () => {
  const page = new TextEncoder().encode('<html>'.repeat(500))

  it('serves the compressed bytes as they came and the encoding in a header, and guesses no type for them', async () => {
    const packed = gzipSync(page)
    const { client } = setup({ [MAIN]: resourceContract(() => ({ body: packed, headers: { 'Content-Encoding': 'GZIP' } })) })
    const read = await client.read(await open(client, MAIN), '/', '', 0, MIB)
    expect(read.bytes).toEqual(new Uint8Array(packed))
    expect(headerPairs(read.headers)).toEqual([['content-encoding', 'gzip']])
    expect(read.size).toBe(packed.length)
  })

  it('serves a declared type beside the encoding, and the encoding of the first chunk for the whole body', async () => {
    const packed = gzipSync(page)
    const half = Math.floor(packed.length / 2)
    const { client } = setup({
      [MAIN]: resourceContract((resource) => (resource[0] === 'two'
        ? { body: packed.subarray(half), headers: { 'content-encoding': 'identity' } }
        : { body: packed.subarray(0, half), headers: { 'content-encoding': 'gzip', 'content-type': 'text/html', 'web3-next-chunk': '/two' } }))
    })
    const read = await client.read(await open(client, MAIN), '/one', '', 0, MIB)
    expect(read.bytes).toEqual(new Uint8Array(packed))
    expect(headerPairs(read.headers)).toEqual([['content-encoding', 'gzip'], ['content-type', 'text/html']])
  })

  it('does not inflate a small answer that would inflate to a great deal', async () => {
    const bomb = gzipSync(new Uint8Array(20 * MIB))
    expect(bomb.length).toBeLessThan(100_000)
    const { client } = setup({ [MAIN]: resourceContract(() => ({ body: bomb, headers: { 'content-encoding': 'gzip' } })) })
    const read = await client.read(await open(client, MAIN), '/', '', 0, MIB)
    expect(read.bytes).toHaveLength(bomb.length)
    expect(read.end).toBe(true)
  })

  it('serves nothing it cannot say a browser undoes: an unknown encoding is refused, and identity is no encoding', async () => {
    const { client } = setup({ [MAIN]: resourceContract((resource) => ({ body: 'x', headers: { 'content-encoding': resource[0] === 'id' ? 'identity' : 'rot13' } })) })
    const mount = await open(client, MAIN)
    const error = await failure(client.read(mount, '/rot', '', 0, 10))
    expect(error.code).toBe('unsupported-encoding')
    expect(problemOf(error)).toBe('unsupported')
    const plain = await client.read(mount, '/id', '', 0, 10)
    expect(text(plain.bytes)).toBe('x')
    expect(plain.headers.find((header) => header.name === 'content-encoding')).toBeUndefined()
  })
})

describe('the client carries no word of how it is shipped', () => {
  it('has the three operations and answers of fixed shapes', async () => {
    const { client } = setup({ [MAIN]: withMode('manual', () => encode(['bytes'], ['0x41'])) })
    expect(Object.keys(client).sort()).toEqual(['canonical', 'mount', 'read'])
    const mounted = await client.mount(MAIN)
    expect(Object.keys(mounted).sort()).toEqual(['detail', 'identity', 'mount', 'problem'])
    expect(mounted.mount).not.toBeNull()
    const read = await client.read(mounted.mount as NonNullable<typeof mounted.mount>, '/', '', 0, 10)
    expect(Object.keys(read).sort()).toEqual(['bytes', 'end', 'headers', 'size', 'status'])
    expect(Object.keys(client.canonical('a.eth')).sort()).toEqual(['name', 'refusal'])
  })
})
