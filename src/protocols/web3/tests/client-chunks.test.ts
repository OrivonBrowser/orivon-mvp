import { describe, expect, it } from 'vitest'
import { LIMITS, MIB } from '../limits.js'
import { createWeb3Client } from '../client.js'
import { fakeChain, fakeNames } from './chain.test-helpers.js'
import { headerPairs, open, setup } from './client.test-helpers.js'
import { failure, MAIN, manualContract, OTHER, resourceContract, text } from './synthetic.test-helpers.js'

const NEXT = 'web3-next-chunk'

/** A resource contract serving the pieces of a list by their first path segment, each naming the next as `/<index + 1>`. */
function pieces (bodies: readonly (string | Uint8Array)[], seen: string[] = [], extra: (index: number) => Record<string, string> = () => ({})) {
  return resourceContract((resource) => {
    const index = Number(resource[0] ?? '0')
    seen.push(`/${index}`)
    return { body: bodies[index] ?? '', headers: { ...(index + 1 < bodies.length ? { [NEXT]: `/${index + 1}` } : {}), ...(index === 0 ? { 'content-type': 'text/plain', 'x-first': '1' } : { 'x-later': '1' }), ...extra(index) } }
  })
}

describe('a body in chunks (ERC-7617)', () => {
  it('serves the first answer\'s status and headers, the joined body, and no size until the last chunk', async () => {
    const seen: string[] = []
    const { client } = setup({ [MAIN]: pieces(['aaa', 'bbb', 'cc'], seen) })
    const mount = await open(client, MAIN)
    const read = await client.read(mount, '/0', '', 0, 100)
    expect(text(read.bytes)).toBe('aaabbbcc')
    expect(read).toMatchObject({ status: 200, size: null, end: true })
    expect(headerPairs(read.headers)).toEqual([['content-type', 'text/plain'], ['x-first', '1']])
    expect(seen).toEqual(['/0', '/1', '/2'])
  })

  it('reads a body of more than 1 MiB in offsets without asking for a chunk twice', async () => {
    const chunk = (digit: string) => new Uint8Array(600_000).fill(digit.charCodeAt(0))
    const seen: string[] = []
    const { client } = setup({ [MAIN]: pieces([chunk('a'), chunk('b'), chunk('c')], seen) })
    const mount = await open(client, MAIN)
    const first = await client.read(mount, '/0', '', 0, MIB)
    expect(first.bytes).toHaveLength(MIB)
    expect(first.end).toBe(false)
    expect(first.size).toBeNull()
    const rest = await client.read(mount, '/0', '', MIB, MIB)
    expect(rest.bytes).toHaveLength(1_800_000 - MIB)
    expect(rest.end).toBe(true)
    expect(rest.bytes[0]).toBe('b'.charCodeAt(0))
    expect(rest.bytes[rest.bytes.length - 1]).toBe('c'.charCodeAt(0))
    expect(seen).toEqual(['/0', '/1', '/2'])
  })

  it('follows a chunk on another contract written as an address when it is in resource-request mode', async () => {
    const other = resourceContract(() => ({ body: 'from other' }))
    const first = resourceContract(() => ({ body: 'one, ', headers: { [NEXT]: `web3://${OTHER}/x?y=1` } }))
    const { client } = setup({ [MAIN]: first, [OTHER]: other })
    const read = await client.read(await open(client, MAIN), '/', '', 0, 100)
    expect(text(read.bytes)).toBe('one, from other')
  })

  it('refuses a chunk on a contract that is not in resource-request mode, and one with no code', async () => {
    const first = (target: string) => resourceContract(() => ({ body: 'one', headers: { [NEXT]: `web3://${target}/` } }))
    const manual = setup({ [MAIN]: first(OTHER), [OTHER]: manualContract({}) })
    const wrongMode = await failure(manual.client.read(await open(manual.client, MAIN), '/', '', 0, 100))
    expect(wrongMode.facts).toMatchObject({ reason: 'chunk-mode' })
    const none = setup({ [MAIN]: first('0x3333333333333333333333333333333333333333') })
    expect((await failure(none.client.read(await open(none.client, MAIN), '/', '', 0, 100))).code).toBe('no-contract')
  })

  it('resolves the name of the mount to its contract without asking the names again, and refuses any other name', async () => {
    const same = resourceContract((resource) => (resource[0] === 'more' ? { body: ' more' } : { body: 'start', headers: { [NEXT]: 'web3://site.eth/more' } }))
    const own = setup({ [MAIN]: same }, { 'site.eth': { contentContract: MAIN, address: null }, 'other.eth': { contentContract: OTHER, address: null } })
    const read = await own.client.read(await open(own.client, 'site.eth'), '/', '', 0, 100)
    expect(text(read.bytes)).toBe('start more')
    expect(own.names.asked).toHaveLength(1)

    const foreign = resourceContract(() => ({ body: 'start', headers: { [NEXT]: 'web3://other.eth/more' } }))
    const other = setup({ [MAIN]: foreign, [OTHER]: resourceContract(() => ({ body: 'x' })) }, { 'site.eth': { contentContract: MAIN, address: null }, 'other.eth': { contentContract: OTHER, address: null } })
    const error = await failure(other.client.read(await open(other.client, 'site.eth'), '/', '', 0, 100))
    expect(error.facts).toMatchObject({ reason: 'chunk-name' })
    expect(other.names.asked).toHaveLength(1)
  })

  it('refuses a chunk on another chain, another scheme and a garbled address', async () => {
    for (const next of [`web3://${OTHER}:10/`, 'https://example.com/', 'web3://not an address', 'web3://' + OTHER + '@' + OTHER + '@x']) {
      const { client } = setup({ [MAIN]: resourceContract(() => ({ body: 'one', headers: { [NEXT]: next } })) })
      const error = await failure(client.read(await open(client, MAIN), '/', '', 0, 100))
      expect(['unsupported-chain', 'invalid-url'], next).toContain(error.code)
    }
  })

  it('resolves a relative next address against the chunk it came from', async () => {
    const seen: string[] = []
    const { client } = setup({
      [MAIN]: resourceContract((resource, params) => {
        seen.push(`${resource.join('/')}?${params.map(([key, value]) => `${key}=${value}`).join('&')}`)
        if (resource.join('/') === 'dir/a') return { body: 'A', headers: { [NEXT]: 'b?k=2' } }
        return { body: 'B' }
      })
    })
    const read = await client.read(await open(client, MAIN), '/dir/a', '', 0, 100)
    expect(text(read.bytes)).toBe('AB')
    expect(seen).toEqual(['dir/a?', 'dir/b?k=2'])
  })

  it('stops a chain of chunks past the count and past the bytes, before asking for the one that passes', async () => {
    const seen: string[] = []
    const many = setup({ [MAIN]: pieces(Array.from({ length: LIMITS.chunks + 1 }, () => 'x'), seen) })
    const count = await failure(many.client.read(await open(many.client, MAIN), '/0', '', 0, MIB))
    expect(count.facts).toMatchObject({ what: 'chunks', limit: LIMITS.chunks })
    expect(seen).toHaveLength(LIMITS.chunks)

    const big = new Uint8Array(MIB - 1024).fill(1)
    const bigSeen: string[] = []
    const heavy = setup({ [MAIN]: pieces(Array.from({ length: 20 }, () => big), bigSeen) })
    const mount = await open(heavy.client, MAIN)
    const total = await failure(heavy.client.read(mount, '/0', '', 17 * MIB, MIB))
    expect(total.facts).toMatchObject({ what: 'total', limit: LIMITS.chunkedBytes })
    expect(bigSeen.length).toBeLessThanOrEqual(18)
  })

  it('refuses a loop of chunks', async () => {
    const { client } = setup({ [MAIN]: resourceContract((resource) => ({ body: 'x', headers: { [NEXT]: resource[0] === 'a' ? '/b' : '/a' } })) })
    const error = await failure(client.read(await open(client, MAIN), '/a', '', 0, 100))
    expect(error.facts).toMatchObject({ reason: 'chunk-loop' })
  })
})

describe('reads that share work', () => {
  it('asks the contract once for reads that start together and for reads that follow', async () => {
    const seen: string[] = []
    const { client } = setup({ [MAIN]: manualContract({ '/p': 'page' }, seen) })
    const mount = await open(client, MAIN)
    await Promise.all([client.read(mount, '/p', '', 0, 2), client.read(mount, '/p', '', 2, 2)])
    await client.read(mount, '/p', '', 0, 100)
    expect(seen).toEqual(['/p'])
  })

  it('keeps a path and a query that spell the same text apart', async () => {
    const { client } = setup({ [MAIN]: resourceContract((resource, params) => ({ body: JSON.stringify({ resource, params }) })) })
    const mount = await open(client, MAIN)
    const asQuery = await client.read(mount, '/a', 'b', 0, 100)
    const asPath = await client.read(mount, '/a%3Fb', '', 0, 100)
    expect(JSON.parse(text(asQuery.bytes))).toEqual({ resource: ['a'], params: [['b', '']] })
    expect(JSON.parse(text(asPath.bytes))).toEqual({ resource: ['a?b'], params: [] })
  })

  it('forgets a failed read, so the next one asks again', async () => {
    let pages = 0
    const page = manualContract({ '/p': 'page' })
    const chain = fakeChain({
      contracts: {
        [MAIN]: (data, call) => {
          if (data.length === 2 && ++pages === 1) throw new Error('node down')
          return page(data, call)
        }
      }
    })
    const client = createWeb3Client({ chain, names: fakeNames({}) })
    const mount = await open(client, MAIN)
    expect((await failure(client.read(mount, '/p', '', 0, 10))).code).toBe('chain-unavailable')
    expect(text((await client.read(mount, '/p', '', 0, 10)).bytes)).toBe('page')
    expect(pages).toBe(2)
  })

  it('rejects a slice that is not a whole number of bytes from 0, or past a read\'s bound', async () => {
    const { client } = setup({ [MAIN]: manualContract({}) })
    const mount = await open(client, MAIN)
    await expect(client.read(mount, '/', '', -1, 10)).rejects.toThrow(RangeError)
    await expect(client.read(mount, '/', '', 0, MIB + 1)).rejects.toThrow(RangeError)
    await expect(client.read(mount, '/', '', 1.5, 10)).rejects.toThrow(RangeError)
    await expect(client.read(mount, '/', '', 0, Number.NaN)).rejects.toThrow(RangeError)
  })
})

describe('cancelling', () => {
  function slow () {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    const seen: string[] = []
    const contract = manualContract({ '/p': 'page' }, seen)
    const chain = fakeChain({
      contracts: { [MAIN]: async (data, call) => { if (data.length > 4) await gate; return await contract(data, call) } }
    })
    return { chain, release, seen }
  }

  it('is aborted when the signal fired before the read, and at once when it fires while a call is waiting', async () => {
    const { chain, release } = slow()
    const client = createWeb3Client({ chain, names: fakeNames({}) })
    const mount = await open(client, MAIN)
    const stopped = new AbortController()
    stopped.abort()
    expect((await failure(client.read(mount, '/p', '', 0, 10, { signal: stopped.signal }))).code).toBe('aborted')
    const live = new AbortController()
    const waiting = failure(client.read(mount, '/p', '', 0, 10, { signal: live.signal }))
    live.abort()
    expect((await waiting).code).toBe('aborted')
    release()
  })

  it('leaves the shared read going when one caller gives up, so another gets the answer from one call', async () => {
    const { chain, release, seen } = slow()
    const client = createWeb3Client({ chain, names: fakeNames({}) })
    const mount = await open(client, MAIN)
    const impatient = new AbortController()
    const first = failure(client.read(mount, '/p', '', 0, 10, { signal: impatient.signal }))
    const second = client.read(mount, '/p', '', 0, 10)
    impatient.abort()
    expect((await first).code).toBe('aborted')
    release()
    expect(text((await second).bytes)).toBe('page')
    expect(seen).toEqual(['/p'])
  })

  it('ends the work a mount still has under way when it is closed', async () => {
    const { chain } = slow()
    const client = createWeb3Client({ chain, names: fakeNames({}) })
    const mount = await open(client, MAIN)
    const waiting = failure(client.read(mount, '/p', '', 0, 10))
    mount.close()
    expect((await waiting).code).toBe('aborted')
  })
})
