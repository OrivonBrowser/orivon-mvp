import { describe, expect, it } from 'vitest'
import { encode, encodeCall } from '../abi.js'
import { buildAutoRequest, parseAutoQuery, parseReturns, processAutoAnswer } from '../auto.js'
import { fromHex, toHex, utf8 } from '../bytes.js'
import { Web3Error } from '../errors.js'
import { thrown, word } from './synthetic.test-helpers.js'

const ALICE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const VITALIK = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const B32 = '0x' + 'ab'.repeat(32)
const request = (path: string, query: string | null = null) => buildAutoRequest(path, query)

const calldata = (path: string, query: string | null = null) => '0x' + toHex(request(path, query).calldata)

describe('auto mode: the call a path asks for', () => {
  it('detects each untyped argument by the first rule that matches, as cast would encode it', () => {
    expect(calldata(`/f/5/${B32}/${ALICE}/0xdeadbeef/true`)).toBe(
      '0x0969309d0000000000000000000000000000000000000000000000000000000000000005abababababababababababababababababababababababababababababababab00000000000000000000000070997970c51812dc3a010c7d01b50e0d17dc79c800000000000000000000000000000000000000000000000000000000000000a000000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000004deadbeef00000000000000000000000000000000000000000000000000000000'
    )
  })

  it('takes every explicit type', () => {
    expect(calldata('/f/uint8!255/int8!-128/string!a!b/bytes4!0x01020304')).toBe(
      '0x988050b200000000000000000000000000000000000000000000000000000000000000ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff800000000000000000000000000000000000000000000000000000000000000080010203040000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000036121620000000000000000000000000000000000000000000000000000000000'
    )
    expect(calldata('/tokenURI/115792089237316195423570985008687907853269984665640564039457584007913129639935')).toBe('0xc87b56ddffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff')
  })

  it('writes the canonical signature a selector is hashed over: uint is uint256, int is int256', () => {
    expect(calldata('/f/uint!7')).toBe(calldata('/f/uint256!7'))
    expect(calldata('/f/int!-7')).toBe(calldata('/f/int256!-7'))
  })

  it('percent-decodes a segment before it looks for the type and before it detects one', () => {
    expect(calldata('/f/string%21a%21b')).toBe(calldata('/f/string!a!b'))
    expect(calldata('/f/%35')).toBe(calldata('/f/5'))
    expect(calldata('/f/%30xdeadbeef')).toBe(calldata('/f/0xdeadbeef'))
    expect(calldata('/f/string!h%C3%A9llo%20w')).toBe(calldata('/f/string!héllo w'))
    expect(calldata('/f/string!')).toBe('0x91e145ef00000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000000')
  })

  it('keeps a trailing extension as part of a string argument', () => {
    expect(calldata('/f/string!cat.png')).toBe('0x' + toHex(encodeCall('f(string)', ['cat.png'])))
  })

  it('treats bytes!0x as zero bytes and 0x alone as an untyped empty bytes', () => {
    const empty = '0x' + toHex(encode(['bytes'], ['0x']))
    expect((calldata('/f/bytes!0x')).slice(10)).toBe(empty.slice(2))
    expect(calldata('/f/0x')).toBe(calldata('/f/bytes!0x'))
  })

  it('never resolves a name given as an argument: it refuses it and asks for the address', () => {
    for (const path of ['/balanceOf/vitalik.eth', '/balanceOf/address!vitalik.eth', `/transfer/alice.eth/${VITALIK}`, '/f/string!x/vitalik.eth']) {
      const error = thrown(() => request(path))
      expect(error.code, path).toBe('invalid-url')
      expect(error.facts['reason'], path).toBe('name-argument')
    }
  })

  it('accepts an address in any case', () => {
    expect(calldata(`/balanceOf/${ALICE.toLowerCase()}`)).toBe(calldata(`/balanceOf/${ALICE.toUpperCase().replace('0X', '0x')}`))
  })

  it('calls with no calldata for an empty path and for a slash', () => {
    expect((request('')).calldata).toEqual(new Uint8Array(0))
    expect((request('/')).calldata).toEqual(new Uint8Array(0))
    expect((request('/', 'returns=(uint256)')).returns).not.toBeNull()
  })

  it('takes a method with no arguments', () => {
    expect(calldata('/totalSupply')).toBe('0x18160ddd')
    expect(calldata('/$a_B9')).toMatch(/^0x[0-9a-f]{8}$/)
  })
})

describe('auto mode: what is refused', () => {
  const cases: [string, string, string][] = [
    ['a method name with a dot', '/token.svg', 'method'],
    ['a method name that starts with a digit', '/1abc/5', 'method'],
    ['a method name with a percent escape', '/%41bc', 'method'],
    ['a path that does not start with a slash', 'f/1', 'path'],
    ['a negative number with no type', '/f/-1', 'name-argument'],
    ['a negative number for an unsigned type', '/f/uint!-1', 'argument'],
    ['an unsigned number past its width', '/f/uint8!256', 'argument'],
    ['a signed number past its width', '/f/int8!128', 'argument'],
    ['a number that is not digits', '/f/uint!0x10', 'argument'],
    ['a bool that is neither true nor false', '/f/bool!yes', 'argument'],
    ['bytes with an odd number of digits', '/f/bytes!0xabc', 'argument'],
    ['bytes with no 0x', '/f/bytes!abcd', 'argument'],
    ['bytesN of another length', '/f/bytes4!0x0102', 'argument'],
    ['an address that is not hex, which would be a name', '/f/address!zzz', 'name-argument'],
    ['a name under any suffix', '/f/vitalik.com', 'name-argument'],
    ['an unknown type', '/f/float!1', 'type'],
    ['a type that is not a scalar', '/f/uint256[]!1', 'type'],
    ['a uint width that is not a multiple of eight', '/f/uint7!1', 'type'],
    ['an empty argument', '/f//1', 'argument'],
    ['a percent escape that is not hex', '/f/string!%zz', 'percent-encoding'],
    ['a percent escape that is not UTF-8', '/f/string!%FF', 'percent-encoding']
  ]
  it.each(cases)('refuses %s', (_label, path, reason) => {
    const error = thrown(() => request(path))
    expect(error.code).toBe('invalid-url')
    expect(error.facts['reason']).toBe(reason)
  })
})

describe('auto mode: the query', () => {
  it('reads returns and its alias returnTypes, and the last in URL order wins', () => {
    expect(parseAutoQuery('returns=(uint256)').returns).toBe('(uint256)')
    expect(parseAutoQuery('returnTypes=(bool)').returns).toBe('(bool)')
    expect(parseAutoQuery('returns=(uint256)&returnTypes=(bool)').returns).toBe('(bool)')
    expect(parseAutoQuery('returnTypes=(bool)&returns=(uint256)').returns).toBe('(uint256)')
  })

  it('reads mime.content and mime.type, percent-decoded, the last of each winning, and ignores any other attribute', () => {
    expect(parseAutoQuery('mime.content=text%2Fhtml&mime.content=image%2Fsvg%2Bxml')).toEqual({ returns: null, content: 'image/svg+xml', type: null })
    expect(parseAutoQuery('mime.type=svg&x=1&y&z=2')).toEqual({ returns: null, content: null, type: 'svg' })
    expect(parseAutoQuery(null)).toEqual({ returns: null, content: null, type: null })
  })

  it('shows the answer as the contract\'s bytes when returns is absent or empty', () => {
    expect((request('/f', null)).returns).toBeNull()
    expect((request('/f', 'returns=')).returns).toBeNull()
    expect((request('/f', 'other=1')).returns).toBeNull()
  })

  it('refuses a returns that is not a list of types in parentheses', () => {
    for (const query of ['returns=uint256', 'returns=(uint7)', 'returns=(,)', 'returns=(uint256,)', 'returns=(uint256', 'returns=((uint8)', 'returns=(tuple)', `returns=(${Array(300).fill('uint8').join(',')})`]) {
      const error = thrown(() => request('/f', query))
      expect(error.code, query).toBe('invalid-url')
      expect(error.facts['reason'], query).toBe('returns')
    }
  })

  it('refuses a returns nested past the depth limit', () => {
    expect(() => parseReturns('(' + '('.repeat(50) + 'uint8' + ')'.repeat(50) + ')')).toThrow(Web3Error)
  })

  it('declares the type of an answer: mime.content, then mime.type, then the extension of the last segment', () => {
    expect((request('/f/5', 'mime.content=text%2Fhtml')).mime).toBe('text/html')
    expect((request('/f/5', 'mime.type=svg')).mime).toBe('image/svg+xml')
    expect((request('/f/5', 'mime.type=.png')).mime).toBe('image/png')
    expect((request('/f/5', 'mime.type=nosuchtype')).mime).toBe('')
    expect((request('/f/5', 'mime.type=nosuchtype&mime.content=text%2Fplain')).mime).toBe('text/plain')
    expect((request('/view/string!9352.svg')).mime).toBe('image/svg+xml')
    expect((request('/view/string!9352%2Esvg')).mime).toBe('image/svg+xml')
    expect((request('/tokenHTML/9352')).mime).toBe('')
    expect((request('/')).mime).toBe('')
    expect((request('/f/string!5.png', 'mime.type=html')).mime).toBe('text/html')
  })

  it('refuses a mime attribute that is not a type', () => {
    expect((thrown(() => request('/f', 'mime.content=html'))).facts['reason']).toBe('mime')
    expect((thrown(() => request('/f', 'mime.type=a%2Fb'))).facts['reason']).toBe('mime')
  })

  it('ignores mime attributes when returns is given, and declares JSON', () => {
    expect((request('/f', 'returns=(uint256)&mime.content=text%2Fhtml')).mime).toBe('application/json')
    expect((request('/f', 'returns=()&mime.type=svg')).mime).toBe('application/json')
  })
})

describe('auto mode: the answer', () => {
    const text = (answer: { body: Uint8Array }) => new TextDecoder().decode(answer.body)

  function answer (data: Uint8Array | string, path: string, query: string | null) {
    return processAutoAnswer(request(path, query), typeof data === 'string' ? fromHex(data) : data)
  }

  it('is the ABI bytes of the contract when returns is absent, with the type the URL declared', () => {
    const bytes = encode(['bytes'], [utf8('<svg/>')])
    const processed = answer(bytes, '/view/string!1.svg', null)
    expect(text(processed)).toBe('<svg/>')
    expect(processed.mime).toBe('image/svg+xml')
  })

  it('is an error when the contract returned nothing, or something that is not bytes', () => {
    expect((thrown(() => answer('0x', '/f', null))).facts).toMatchObject({ reason: 'empty' })
    expect((thrown(() => answer('0x' + word(1), '/f', null))).facts).toMatchObject({ reason: 'abi' })
  })

  it('is an error when the contract answered raw bytes, which only manual mode takes as the page', () => {
    const error = thrown(() => answer(utf8('Error: invalid path'), '/f', null))
    expect(error.code).toBe('bad-answer')
    expect(error.facts).toMatchObject({ reason: 'abi', step: 'call' })
  })

  it('is the raw return data in a JSON list when returns is ()', () => {
    expect(text(answer('0x' + word(5), '/f', 'returns=()'))).toBe('["0x' + word(5) + '"]')
    expect(text(answer('0x', '/f', 'returns=()'))).toBe('["0x"]')
  })

  it('shows integers as the shortest 0x quantity, zero as 0x0 and a negative with a minus', () => {
    expect(text(answer('0x' + word(1) + word(0x24), '/f', 'returns=(uint256,uint256)'))).toBe('["0x1","0x24"]')
    expect(text(answer('0x' + word(0), '/f', 'returns=(uint8)'))).toBe('["0x0"]')
    expect(text(answer('0x' + word(-5), '/f', 'returns=(int8)'))).toBe('["-0x5"]')
    expect(text(answer('0x' + word(0xff), '/f', 'returns=(uint8)'))).toBe('["0xff"]')
  })

  it('shows addresses checksummed, bytes as hex, bools and strings as themselves', () => {
    const data = encode(['address', 'bytes', 'bytes4', 'bool', 'string'], [VITALIK.toLowerCase(), '0xcafe', '0xdeadbeef', true, 'hé "q"'])
    expect(text(answer(data, '/f', 'returns=(address,bytes,bytes4,bool,string)'))).toBe(`["${VITALIK}","0xcafe","0xdeadbeef",true,${JSON.stringify('hé "q"')}]`)
  })

  it('shows arrays and tuples as nested lists, as cast encodes them', () => {
    const data = '0x0000000000000000000000000000000000000000000000000000000000000001fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffb00000000000000000000000070997970c51812dc3a010c7d01b50e0d17dc79c80000000000000000000000000000000000000000000000000000000000000140deadbeef000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000000000018000000000000000000000000000000000000000000000000000000000000001c0000000000000000000000000000000000000000000000000000000000000000300000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000002cafe00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000026869000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000070000000000000000000000000000000000000000000000000000000000000008'
    const processed = answer(data, '/f', 'returns=(uint256,int8,address,bytes,bytes4,bool,string,uint256[],(uint8,bool))')
    expect(JSON.parse(text(processed))).toEqual(['0x1', '-0x5', ALICE, '0xcafe', '0xdeadbeef', true, 'hi', ['0x7', '0x8'], ['0x3', false]])
  })

  it('shows a fixed array and a list of tuples', () => {
    const fixed = encode(['uint8[2]', '(uint8,string)[]'], [[1, 2], [[3, 'x']]])
    expect(JSON.parse(text(answer(fixed, '/f', 'returns=(uint8[2],(uint8,string)[])')))).toEqual([['0x1', '0x2'], [['0x3', 'x']]])
  })

  it('is a bad-answer error when the data does not decode as the types', () => {
    const error = thrown(() => answer('0x' + word(1), '/f', 'returns=(uint256,uint256)'))
    expect(error.code).toBe('bad-answer')
    expect(error.facts).toMatchObject({ reason: 'abi', step: 'call' })
    expect((thrown(() => answer('0x' + word(300), '/f', 'returns=(uint8)'))).code).toBe('bad-answer')
  })
})
