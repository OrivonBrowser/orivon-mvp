import { describe, expect, it } from 'vitest'
import { encode } from '../abi.js'
import { fromHex } from '../bytes.js'
import { LIMITS } from '../limits.js'
import { problemOf, wordsFor } from '../words.js'
import { createWeb3Client } from '../client.js'
import { fakeChain } from './chain.test-helpers.js'
import { headerPairs, open, setup } from './client.test-helpers.js'
import { autoContract, bytesAnswer, failure, MAIN, manualContract, OTHER, reasonRevert, resourceContract, text, withMode } from './synthetic.test-helpers.js'

describe('canonical', () => {
  const { client } = setup({})

  it('spells an address and a name once: lower case, the mainnet chain dropped', () => {
    expect(client.canonical('0xD8DA6BF26964AF9D7EED9E03E53415D37AA96045')).toEqual({ name: '0xd8da6bf26964af9d7eed9e03e53415d37aa96045', refusal: null })
    expect(client.canonical('VitaLik.ETH:1')).toEqual({ name: 'vitalik.eth', refusal: null })
    expect(client.canonical('vitalik.eth:eth')).toEqual({ name: 'vitalik.eth', refusal: null })
    expect(client.canonical('Vitalik.Example')).toEqual({ name: 'vitalik.example', refusal: null })
  })

  it.each(['localhost', 'a b.eth', '', '0x1234', 'a..eth', 'vitalik.eth:10', 'vitalik.eth:oeth', 'x'.repeat(300)])('refuses %j with words a person can read', (written) => {
    const answer = client.canonical(written)
    expect(answer.name).toBeNull()
    expect(answer.refusal).toEqual(expect.any(String))
    expect(answer.refusal?.length).toBeGreaterThan(10)
    expect(answer.refusal?.length).toBeLessThanOrEqual(140)
  })

  it('names the chain it does not read', () => {
    expect(client.canonical('vitalik.eth:10').refusal).toContain('Optimism')
  })
})

describe('mount', () => {
  it('fixes the block once and names the contract and block as its identity', async () => {
    const { client, chain } = setup({ [MAIN]: manualContract({ '/': 'hi' }) }, {}, 77)
    const mounted = await client.mount(MAIN.toUpperCase().replace('0X', '0x'))
    expect(mounted.problem).toBeNull()
    expect(mounted.identity).toBe(`eip155:1:${MAIN}@77`)
    expect(chain.log.filter((entry) => entry.method === 'block')).toHaveLength(1)
    expect(chain.log.filter((entry) => entry.method !== 'block').every((entry) => entry.block === 77)).toBe(true)
  })

  it('asks the names for the host name once, at that block, and mounts the contract it stands for', async () => {
    const { client, names } = setup({ [MAIN]: manualContract({ '/': 'hi' }) }, { 'site.eth': { contentContract: MAIN, address: null } }, 5)
    const mounted = await client.mount('Site.ETH')
    expect(mounted.identity).toBe(`eip155:1:${MAIN}@5`)
    expect(names.asked).toEqual([{ name: 'site.eth', block: 5 }])
  })

  it('does not ask the names for an address', async () => {
    const { client, names } = setup({ [MAIN]: manualContract({}) })
    await open(client, MAIN)
    expect(names.asked).toEqual([])
  })

  const cases: [string, string, string, string][] = [
    ['an address with no code', OTHER, 'not-found', 'No contract'],
    ['a name with no resolver', 'unknown.eth', 'not-found', 'resolver'],
    ['a name that points at another chain', 'oeth.eth', 'unsupported', 'Optimism'],
    ['an offchain name', 'wild.eth', 'unsupported', 'offchain'],
    ['a name with a zero address', 'zero.eth', 'not-found', 'zero address'],
    ['a name with no ending', 'localhost', 'refused', 'name and its ending'],
    ['another chain written in the address', 'x.eth:10', 'unsupported', 'Optimism']
  ]
  it.each(cases)('says %s is %s', async (_label, name, problem, words) => {
    const { client } = setup({ [MAIN]: manualContract({}) }, {
      'oeth.eth': { contentContract: `oeth:${MAIN}`, address: null },
      'wild.eth': 'offchain',
      'zero.eth': { contentContract: '0x0000000000000000000000000000000000000000', address: null }
    })
    const mounted = await client.mount(name)
    expect(mounted.mount).toBeNull()
    expect(mounted.problem).toBe(problem)
    expect(mounted.detail?.toLowerCase()).toContain(words.toLowerCase())
    expect(mounted.detail?.length).toBeLessThanOrEqual(140)
  })

  it('says a node that cannot be asked is unavailable, and a contract with an odd mode is refused', async () => {
    const down = createWeb3Client({ chain: { ...fakeChain(), block: () => Promise.reject(new Error('down')) }, names: setup({}).names })
    expect((await down.mount(MAIN)).problem).toBe('unavailable')
    const odd = setup({ [MAIN]: withMode({ raw: '0x' + '07'.repeat(32) }, () => new Uint8Array(0)) })
    const refused = await odd.client.mount(MAIN)
    expect(refused.problem).toBe('refused')
    const badBlock = createWeb3Client({ chain: { ...fakeChain(), block: () => Promise.resolve(Number.NaN) }, names: setup({}).names })
    expect((await badBlock.mount(MAIN)).problem).toBe('refused')
  })

  it('is unavailable when the signal fired, before or while the node is asked', async () => {
    const { client } = setup({ [MAIN]: manualContract({}) })
    const stopped = new AbortController()
    stopped.abort()
    expect((await client.mount(MAIN, { signal: stopped.signal })).problem).toBe('unavailable')
    const pending = createWeb3Client({ chain: { ...fakeChain(), block: () => new Promise(() => undefined) }, names: setup({}).names })
    const live = new AbortController()
    const waiting = pending.mount(MAIN, { signal: live.signal })
    live.abort()
    expect((await waiting).problem).toBe('unavailable')
  })
})

describe('read in manual mode', () => {
  it('sends the path and query as written and serves the page with the type its extension declares', async () => {
    const seen: string[] = []
    const { client } = setup({ [MAIN]: manualContract({ '/': '<p>home', '/a.svg?v=1': '<svg/>', '/b.xyz': 'data' }, seen) })
    const mount = await open(client, MAIN)
    const home = await client.read(mount, '', '', 0, 100)
    expect(text(home.bytes)).toBe('<p>home')
    expect(home).toMatchObject({ status: 200, size: 7, end: true })
    expect(headerPairs(home.headers)).toEqual([['content-type', 'text/html']])
    expect(headerPairs((await client.read(mount, '/a.svg', 'v=1', 0, 100)).headers)).toEqual([['content-type', 'image/svg+xml']])
    expect(headerPairs((await client.read(mount, '/b.xyz', '', 0, 100)).headers)).toEqual([['content-type', 'text/plain']])
    expect(seen).toEqual(['/', '/a.svg?v=1', '/b.xyz'])
  })

  it('serves no type for an empty body of an unknown extension', async () => {
    const { client } = setup({ [MAIN]: manualContract({ '/e.xyz': '' }) })
    const read = await client.read(await open(client, MAIN), '/e.xyz', '', 0, 100)
    expect(read.headers).toEqual([])
    expect(read).toMatchObject({ size: 0, end: true })
  })

  it('reads a body in offsets and asks the chain for it once', async () => {
    const body = 'abcdefghij'.repeat(300)
    const seen: string[] = []
    const { client } = setup({ [MAIN]: manualContract({ '/big': body }, seen) })
    const mount = await open(client, MAIN)
    const parts = []
    for (const offset of [0, 1000, 2000]) parts.push(await client.read(mount, '/big', '', offset, 1000))
    expect(parts.map((part) => part.end)).toEqual([false, false, true])
    expect(parts.map((part) => part.size)).toEqual([3000, 3000, 3000])
    expect(parts.map((part) => text(part.bytes)).join('')).toBe(body)
    expect(seen).toEqual(['/big'])
    expect((await client.read(mount, '/big', '', 5000, 10)).bytes).toHaveLength(0)
    expect((await client.read(mount, '/big', '', 2995, 0)).end).toBe(false)
    expect((await client.read(mount, '/big', '', 3000, 0)).end).toBe(true)
  })

  it('is a reverted error that carries the contract\'s reason', async () => {
    const { client } = setup({ [MAIN]: withMode('manual', () => reasonRevert('no such page')) })
    const error = await failure(client.read(await open(client, MAIN), '/', '', 0, 10))
    expect(error.code).toBe('reverted')
    expect(error.facts).toMatchObject({ message: 'no such page', offchainLookup: false })
    expect(problemOf(error)).toBe('refused')
    expect(wordsFor(error)).toBe('The contract refused this request.')
  })
})

describe('read in auto mode', () => {
  const methods = {
    '': { types: [], answer: () => bytesAnswer('<h1>root</h1>') },
    balanceOf: { types: ['address'], answer: (who: unknown) => encode(['uint256'], [who === OTHER ? 7n : 0n]) },
    view: { types: ['string'], answer: (name: unknown) => bytesAnswer(`<svg ${String(name)}`) },
    broken: { types: [], answer: () => ({ revert: new Uint8Array(0) }) },
    empty: { types: [], answer: () => new Uint8Array(0) }
  }

  it('calls the method with its arguments, shows the contract\'s bytes and declares the type the address says', async () => {
    const seen: string[] = []
    const { client } = setup({ [MAIN]: autoContract(methods, seen) })
    const mount = await open(client, MAIN)
    const page = await client.read(mount, '/view/string!9352.svg', '', 0, 100)
    expect(text(page.bytes)).toBe('<svg 9352.svg')
    expect(headerPairs(page.headers)).toEqual([['content-type', 'image/svg+xml'], ['content-security-policy', expect.stringMatching(/^sandbox /) as string]])
    const root = await client.read(mount, '', '', 0, 100)
    expect(text(root.bytes)).toBe('<h1>root</h1>')
    expect(headerPairs(root.headers)).toEqual([['content-type', 'text/html']])
    expect(seen).toEqual(['view(string)', ''])
  })

  it('runs a method\'s answer that could run script with no origin of the site\'s, whether the address names its type or it is guessed', async () => {
    const sandboxed = ['content-security-policy', expect.stringMatching(/^sandbox (?!.*allow-same-origin)/) as string]
    const { client } = setup({ [MAIN]: autoContract({ post: { types: ['string'], answer: (body: unknown) => bytesAnswer(String(body) === 'markup' ? '<div>hi</div>' : 'plain words') } }) })
    const mount = await open(client, MAIN)
    const read = async (path: string, query = ''): Promise<string[][]> => headerPairs((await client.read(mount, path, query, 0, 100)).headers)
    expect(await read('/post/string!markup')).toEqual([['content-type', 'text/html'], sandboxed])
    expect(await read('/post/string!words', 'mime.content=text/html')).toEqual([['content-type', 'text/html'], sandboxed])
    expect(await read('/post/string!words', 'mime.type=svg')).toEqual([['content-type', 'image/svg+xml'], sandboxed])
    expect(await read('/post/string!words', 'mime.content=application/xhtml%2Bxml')).toEqual([['content-type', 'application/xhtml+xml'], sandboxed])
    for (const type of ['application/json%2Bxml', 'video/x%2Bxml', 'text/plain%2Bxml', 'image/png%2Bxml', 'text/plain,text=html']) {
      expect(await read('/post/string!words', `mime.content=${type}`), type).toEqual([['content-type', decodeURIComponent(type)], sandboxed])
    }
    // What runs nothing keeps the site's origin.
    expect(await read('/post/string!words', 'mime.type=js')).toEqual([['content-type', 'text/javascript']])
    expect(await read('/post/string!words')).toEqual([['content-type', 'text/plain']])
    expect(await read('/post/string!words', 'mime.content=image/png')).toEqual([['content-type', 'image/png']])
  })

  it('keeps the site\'s origin for a root whose bytes say its type, and not for one a link calls a page', async () => {
    const rootOf = async (body: string, query: string): Promise<string[][]> => {
      const { client } = setup({ [MAIN]: autoContract({ '': { types: [], answer: () => bytesAnswer(body) } }) })
      return headerPairs((await client.read(await open(client, MAIN), '/', query, 0, 100)).headers)
    }
    expect(await rootOf('<h1>root</h1>', '')).toEqual([['content-type', 'text/html']])
    expect(await rootOf('<h1>root</h1>', 'mime.type=html')).toEqual([['content-type', 'text/html']])
    expect(await rootOf('words of someone <b>', 'mime.type=html')).toEqual([['content-type', 'text/html'], ['content-security-policy', expect.stringMatching(/^sandbox /) as string]])
  })

  it('shows the answer as JSON for returns', async () => {
    const { client } = setup({ [MAIN]: autoContract(methods) })
    const mount = await open(client, MAIN)
    const read = await client.read(mount, `/balanceOf/${OTHER}`, 'returns=(uint256)', 0, 100)
    expect(text(read.bytes)).toBe('["0x7"]')
    expect(headerPairs(read.headers)).toEqual([['content-type', 'application/json']])
  })

  it('is a reverted error when the method reverts, and a bad answer for nothing', async () => {
    const { client } = setup({ [MAIN]: autoContract(methods) })
    const mount = await open(client, MAIN)
    expect((await failure(client.read(mount, '/broken', '', 0, 10))).code).toBe('reverted')
    const empty = await failure(client.read(mount, '/empty', '', 0, 10))
    expect(empty.code).toBe('bad-answer')
    expect(empty.facts).toMatchObject({ reason: 'empty' })
  })

  it('refuses a request it cannot send before it asks the chain anything', async () => {
    const { client, chain } = setup({ [MAIN]: autoContract(methods) })
    const mount = await open(client, MAIN)
    const before = chain.calls().length
    for (const [path, query] of [['/f/vitalik.eth', ''], ['/1bad', ''], ['/f', 'returns=uint256'], ['/' + 'a'.repeat(LIMITS.pathChars), ''], ['/f', 'q=' + 'a'.repeat(LIMITS.queryChars)]] as const) {
      expect((await failure(client.read(mount, path, query, 0, 10))).code, path.slice(0, 20)).toBe('invalid-url')
    }
    expect(chain.calls()).toHaveLength(before)
  })
})

describe('read in resource-request mode', () => {
  it('sends the segments and the params, serves the status and the contract\'s headers in order, and drops what the host owns', async () => {
    const seen: { resource: string[], params: [string, string][] }[] = []
    const { client } = setup({
      [MAIN]: resourceContract(() => ({ status: 201, body: '<p>made', headers: { 'Content-Type': 'text/html', 'X-A': '1', 'Content-Length': '999', 'Web3-Next-Chunk': '', 'x-a': '2', 'Cache-Control': 'no-store' } }), seen)
    })
    const read = await client.read(await open(client, MAIN), '/a/b%20c', 'x=1&y=2+3', 0, 100)
    expect(read).toMatchObject({ status: 201, size: 7, end: true })
    expect(text(read.bytes)).toBe('<p>made')
    expect(headerPairs(read.headers)).toEqual([['content-type', 'text/html'], ['x-a', '2'], ['cache-control', 'no-store']])
    expect(seen).toEqual([{ resource: ['a', 'b c'], params: [['x', '1'], ['y', '2 3']] }])
  })

  it('serves a 404 with its empty body and a redirect with its location as they are', async () => {
    const { client } = setup({ [MAIN]: resourceContract((resource) => (resource[0] === 'go' ? { status: 307, headers: { Location: 'web3://x.eth/' } } : { status: 404 })) })
    const mount = await open(client, MAIN)
    const missing = await client.read(mount, '/nope', '', 0, 10)
    expect(missing).toMatchObject({ status: 404, size: 0, end: true })
    expect(missing.headers).toEqual([])
    expect(headerPairs((await client.read(mount, '/go', '', 0, 10)).headers)).toEqual([['location', 'web3://x.eth/']])
  })

  it('guesses the type from the first bytes only when the contract declared none', async () => {
    const { client } = setup({ [MAIN]: resourceContract((resource) => (resource[0] === 'typed' ? { body: '<p>x', headers: { 'content-type': 'text/plain' } } : { body: '<svg xmlns="http://www.w3.org/2000/svg"/>' })) })
    const mount = await open(client, MAIN)
    expect(headerPairs((await client.read(mount, '/typed', '', 0, 100)).headers)).toEqual([['content-type', 'text/plain']])
    expect(headerPairs((await client.read(mount, '/untyped', '', 0, 100)).headers)).toEqual([['content-type', 'image/svg+xml']])
  })

  it('refuses headers that cannot be sent: too many, a bad name, a value with a control character', async () => {
    const many = Object.fromEntries(Array.from({ length: LIMITS.headers + 1 }, (_, index) => [`x-h${index}`, 'v']))
    const { client } = setup({
      [MAIN]: resourceContract((resource) => ({ headers: resource[0] === 'many' ? many : resource[0] === 'name' ? { 'bad name': 'v' } : { x: 'a\r\nset-cookie: b' } }))
    })
    const mount = await open(client, MAIN)
    for (const path of ['/many', '/name', '/value']) {
      const error = await failure(client.read(mount, path, '', 0, 10))
      expect(error.code, path).toBe('bad-answer')
      expect(error.facts, path).toMatchObject({ reason: 'header' })
    }
  })

  it('refuses a request() that reverts, with the revert', async () => {
    const { client } = setup({ [MAIN]: withMode('5219', () => ({ revert: fromHex('0xfbb51e04') })) })
    const error = await failure(client.read(await open(client, MAIN), '/', '', 0, 10))
    expect(error.code).toBe('reverted')
    expect(error.facts).toMatchObject({ step: 'request', selector: '0xfbb51e04' })
  })
})
