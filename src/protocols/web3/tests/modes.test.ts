import { describe, expect, it } from 'vitest'
import { encode } from '../abi.js'
import { fromHex, toHex, utf8 } from '../bytes.js'
import { Web3Error } from '../errors.js'
import { readHeaders } from '../headers.js'
import { LIMITS } from '../limits.js'
import { decodeBytesAnswer, manualCalldata, readManual } from '../manual.js'
import { resolveMode } from '../mode.js'
import { openReader } from '../reader.js'
import { buildResourceRequest, decodeResourceAnswer, resourceCalldata } from '../resource.js'
import { fakeChain } from './chain.test-helpers.js'
import { bytesAnswer, failure, MAIN, manualContract, modeAnswer, text, withMode, word } from './synthetic.test-helpers.js'
import type { ModeAnswer } from './synthetic.test-helpers.js'

describe('the resolve mode (ERC-6860, ERC-6944)', () => {
  async function modeOf (answer: ModeAnswer) {
    const chain = fakeChain({ contracts: { [MAIN]: withMode(answer, () => new Uint8Array(0)) } })
    return { mode: await resolveMode(openReader(chain, 1), MAIN), chain }
  }

  it.each([['manual'], ['auto'], ['5219']] as const)('reads %s from its exact 32 bytes', async (mode) => {
    expect((await modeOf(mode)).mode).toBe(mode)
  })

  it.each([['empty'], ['zeros'], ['revert']] as const)('treats %s as auto', async (answer) => {
    expect((await modeOf(answer)).mode).toBe('auto')
  })

  it('treats zeros of any length as auto', async () => {
    expect((await modeOf({ raw: '0x' + '00'.repeat(5) })).mode).toBe('auto')
  })

  it.each([
    ['another word', { raw: '0x' + toHex(utf8('weird')).padEnd(64, '0') }],
    ['a word in another case', { raw: '0x' + toHex(utf8('Manual')).padEnd(64, '0') }],
    ['the word and a byte more', { raw: '0x' + toHex(utf8('manual')).padEnd(64, '0').slice(0, 62) + '01' }],
    ['the word short of 32 bytes', { raw: '0x' + toHex(utf8('manual')) }],
    ['the word with 33 bytes', { raw: '0x' + toHex(utf8('auto')).padEnd(64, '0') + '00' }],
    ['a number', { raw: '0x' + word(7) }]
  ] as [string, ModeAnswer][])('refuses %s', async (_label, answer) => {
    const error = await failure(modeOf(answer))
    expect(error.code).toBe('bad-answer')
    expect(error.facts).toMatchObject({ reason: 'resolve-mode', address: MAIN })
  })

  it('is no-contract before anything else is asked when there is no code', async () => {
    const chain = fakeChain()
    const error = await failure(resolveMode(openReader(chain, 1), MAIN))
    expect(error.code).toBe('no-contract')
    expect(error.status).toBe(404)
    expect(error.facts).toEqual({ address: MAIN })
    expect(chain.calls()).toHaveLength(0)
  })

  it('answers modeAnswer the way the contracts do', () => {
    expect(modeAnswer('manual')).toEqual({ data: fromHex('0x6d616e75616c' + '00'.repeat(26)) })
    expect(modeAnswer('auto')).toEqual({ data: fromHex('0x6175746f' + '00'.repeat(28)) })
    expect(modeAnswer('5219')).toEqual({ data: fromHex('0x35323139' + '00'.repeat(28)) })
  })
})

describe('manual mode', () => {
  it('sends the path and query as written, as raw bytes, and a bare empty URL as a slash', () => {
    expect(toHex(manualCalldata('', null))).toBe('2f')
    expect(toHex(manualCalldata('/', null))).toBe('2f')
    expect(toHex(manualCalldata('/view/%201', null))).toBe('2f766965772f25323031')
    expect(toHex(manualCalldata('/view/1', 'a=1%26b%3D2'))).toBe('2f766965772f313f613d312532366225334432')
    expect(text(manualCalldata('', 'x=1'))).toBe('?x=1')
    expect(text(manualCalldata('/a', ''))).toBe('/a?')
  })

  it('refuses calldata past what a call can carry', () => {
    expect(() => manualCalldata('/' + 'a'.repeat(131_071), null)).not.toThrow()
    expect(() => manualCalldata('/' + 'a'.repeat(131_072), null)).toThrow(Web3Error)
  })

  it('reads the page as ABI bytes, and refuses an empty or malformed answer', () => {
    expect(text(decodeBytesAnswer(bytesAnswer('<p>hi'), 'call'))).toBe('<p>hi')
    expect(decodeBytesAnswer(bytesAnswer(''), 'call')).toEqual(new Uint8Array(0))
    expect(() => decodeBytesAnswer(new Uint8Array(0), 'call')).toThrow('(empty)')
    expect(() => decodeBytesAnswer(fromHex('0x' + word(1)), 'call')).toThrow('(abi)')
  })

  async function read (path: string, query: string | null, pages: Record<string, string>) {
    const seen: string[] = []
    const chain = fakeChain({ contracts: { [MAIN]: manualContract(pages, seen) } })
    const reader = openReader(chain, 1)
    return { page: await readManual(reader, MAIN, path, query), seen }
  }

  it('declares text/html for a page, the table\'s type for a known extension and no type for an unknown one', async () => {
    expect((await read('/', null, { '/': '<p>' })).page).toEqual({ body: utf8('<p>'), mime: 'text/html' })
    expect((await read('/x.svg', null, { '/x.svg': '<svg/>' })).page.mime).toBe('image/svg+xml')
    expect((await read('/x.xyz', null, { '/x.xyz': 'data' })).page.mime).toBe('')
    expect((await read('/readme', null, { '/readme': 'data' })).page.mime).toBe('text/html')
  })

  it('does not look at the query for the type', async () => {
    const { page, seen } = await read('/x.svg', 'v=1.png', { '/x.svg?v=1.png': '<svg/>' })
    expect(page.mime).toBe('image/svg+xml')
    expect(seen).toEqual(['/x.svg?v=1.png'])
  })

  it('is a reverted error with the revert data when the contract reverts', async () => {
    const chain = fakeChain({ contracts: { [MAIN]: withMode('manual', () => ({ revert: fromHex('0x08c379a0' + word(32) + word(4) + toHex(utf8('nope')).padEnd(64, '0')) })) } })
    const error = await failure(readManual(openReader(chain, 1), MAIN, '/', null))
    expect(error.code).toBe('reverted')
    expect(error.facts).toMatchObject({ step: 'call', address: MAIN, message: 'nope', offchainLookup: false })
  })
})

describe('manual mode: an answer that is not ABI bytes', () => {
  const call = async (answer: Uint8Array) => {
    const chain = fakeChain({ contracts: { [MAIN]: withMode('manual', () => answer) } })
    return await readManual(openReader(chain, 1), MAIN, '/', null)
  }

  it('is the page as it came, as a Solidity fallback returns it', async () => {
    const page = await call(utf8('Error: invalid path'))
    expect(text(page.body)).toBe('Error: invalid path')
    expect(page.mime).toBe('text/html')
  })

  it.each([
    ['a single word that is no offset', fromHex('0x' + word(1))],
    ['an offset past the answer', fromHex('0x' + word(64) + word(0))],
    ['a length longer than the answer', fromHex('0x' + word(32) + word(100) + '61'.repeat(4))],
    ['bytes that are not text', Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)]
  ] as const)('is the page as it came for %s', async (_label, answer) => {
    expect((await call(answer)).body).toEqual(answer)
  })

  it('is still the decoded bytes when the answer is ABI bytes, empty ones included', async () => {
    expect(text((await call(bytesAnswer('<p>hi'))).body)).toBe('<p>hi')
    expect((await call(bytesAnswer(''))).body).toEqual(new Uint8Array(0))
  })

  it('is still an error when the answer is empty', async () => {
    const error = await failure(call(new Uint8Array(0)))
    expect(error.code).toBe('bad-answer')
    expect(error.facts).toMatchObject({ reason: 'empty', step: 'call' })
  })

  it('is refused past the return limit, whatever it holds, and taken at the limit', async () => {
    const error = await failure(call(new Uint8Array(LIMITS.returnBytes + 1).fill(0x61)))
    expect(error.code).toBe('too-large')
    expect(error.facts).toMatchObject({ what: 'return' })
    expect((await call(new Uint8Array(LIMITS.returnBytes).fill(0x61))).body).toHaveLength(LIMITS.returnBytes)
  })

  it('declares the type of its path, as an ABI answer does', async () => {
    const chain = fakeChain({ contracts: { [MAIN]: withMode('manual', () => utf8('plain words')) } })
    const page = await readManual(openReader(chain, 1), MAIN, '/note.txt', 'a=1')
    expect(page).toEqual({ body: utf8('plain words'), mime: 'text/plain' })
  })
})

describe('resource-request mode: the request (ERC-5219, ERC-6944)', () => {
  it.each([
    ['', null, [], []],
    ['/', null, [], []],
    ['/a/b', null, ['a', 'b'], []],
    ['/%21%2F%3F%25', null, ['!/?%'], []],
    ['/%F0%9F%99%82', null, ['\u{1F642}'], []],
    ['/boo///', null, ['boo'], []],
    ['/a//b', null, ['a', '', 'b'], []],
    ['/a/', null, ['a'], []],
    ['/index/2', null, ['index', '2'], []],
    ['/x', 'x=1&y=2', ['x'], [['x', '1'], ['y', '2']]],
    ['', 'x=1', [], [['x', '1']]],
    ['/', 'x=1&x=2', [], [['x', '1'], ['x', '2']]],
    ['/', 'flag&k=', [], [['flag', ''], ['k', '']]],
    ['/', 'a=b=c', [], [['a', 'b=c']]],
    ['/', 'a+b=c+d&e=%2B%26', [], [['a b', 'c d'], ['e', '+&']]],
    ['/', '&&x=1&', [], [['x', '1']]],
    ['/', '', [], []]
  ] as [string, string | null, string[], [string, string][]][])('turns %j ? %j into %j and %j', (path, query, resource, params) => {
    expect(buildResourceRequest(path, query)).toEqual({ resource, params })
  })

  it.each([['/%AG%A1', null], ['/ok', 'k=%zz'], ['/%FF', null]] as [string, string | null][])('refuses %j ? %j', (path, query) => {
    expect(() => buildResourceRequest(path, query)).toThrow('invalid-url')
  })

  it('encodes request(string[],(string,string)[]) the way cast does', () => {
    expect(toHex(resourceCalldata('/a/b', 'x=1&y=2+3'))).toBe(
      '1374c460000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000001200000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000800000000000000000000000000000000000000000000000000000000000000001610000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000016200000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000400000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000800000000000000000000000000000000000000000000000000000000000000001780000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000013100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000800000000000000000000000000000000000000000000000000000000000000001790000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000033220330000000000000000000000000000000000000000000000000000000000'
    )
    expect(toHex(resourceCalldata('/', null))).toBe('1374c4600000000000000000000000000000000000000000000000000000000000000040000000000000000000000000000000000000000000000000000000000000006000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000')
  })
})

describe('resource-request mode: the answer', () => {
  const answer = (status: number, body: string | Uint8Array, headers: [string, string][]) =>
    encode(['uint16', 'bytes', '(string,string)[]'], [status, typeof body === 'string' ? utf8(body) : body, headers])

  it('reads the status, the body and the headers, with header names in lower case and the last of a name winning', () => {
    const decoded = decodeResourceAnswer(answer(200, '<p>hi', [['Content-type', 'text/html'], ['X-A', '1'], ['x-a', '2']]))
    expect(decoded.status).toBe(200)
    expect(text(decoded.body)).toBe('<p>hi')
    expect(decoded.headers).toEqual([['Content-type', 'text/html'], ['X-A', '1'], ['x-a', '2']])
    expect([...readHeaders(decoded.headers)]).toEqual([['content-type', 'text/html'], ['x-a', '2']])
  })

  it('passes a status through, binary bodies unchanged and an empty body', () => {
    expect(decodeResourceAnswer(answer(404, '', [])).status).toBe(404)
    expect([...readHeaders(decodeResourceAnswer(answer(307, '', [['Location', 'web3://x.eth/']])).headers)]).toEqual([['location', 'web3://x.eth/']])
    const binary = Uint8Array.of(0, 255, 128, 1)
    expect(decodeResourceAnswer(answer(200, binary, [])).body).toEqual(binary)
  })

  it('keeps a header named __proto__ as a header', () => {
    expect([...readHeaders(decodeResourceAnswer(answer(200, '', [['__proto__', 'x']])).headers).keys()]).toEqual(['__proto__'])
  })

  it.each([[0], [99], [600], [65_535]])('refuses status %i', (status) => {
    expect(() => decodeResourceAnswer(answer(status, '', []))).toThrow('(status)')
  })

  it('refuses a status past uint16, an empty answer and one that does not decode', () => {
    expect(() => decodeResourceAnswer(encode(['uint256', 'bytes', '(string,string)[]'], [65_536, new Uint8Array(0), []]))).toThrow('(abi)')
    expect(() => decodeResourceAnswer(new Uint8Array(0))).toThrow('(empty)')
    expect(() => decodeResourceAnswer(fromHex('0x' + word(1)))).toThrow('(abi)')
  })
})
