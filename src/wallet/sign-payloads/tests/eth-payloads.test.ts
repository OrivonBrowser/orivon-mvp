import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { serializeTransaction } from 'viem'
import { describe, expect, it } from 'vitest'
import { ethBody, ethDigest, ethPayload, MAX_MESSAGE_BYTES, type EthPayloadType } from '../eth.js'
import { signEthPayload } from '../eth-sign.js'
import { addressOfPublicKey, parseAddress, toChecksumAddress } from '../eth-address.js'
import { parseUnsignedTransaction, rlpDecode } from '../eth-transaction.js'
import { readTypedData } from '../eth-typed-data.js'

const KEY = hexToBytes('c85ef7d79691fe79573b1a7064c19c1a9819ebdbd1faaab1a8ec92344438aaf4')
const TO = '0x3535353535353535353535353535353535353535'
const eip1559 = hexToBytes(serializeTransaction({ type: 'eip1559', chainId: 1, nonce: 3, maxPriorityFeePerGas: 5n, maxFeePerGas: 9n, gas: 21000n, to: TO, value: 7n, data: '0x1234' }).slice(2))
const legacy = hexToBytes(serializeTransaction({ type: 'legacy', chainId: 1, nonce: 3, gasPrice: 9n, gas: 21000n, to: TO, value: 7n }).slice(2))
const hex = (text: string): Uint8Array => hexToBytes(text)
const withByte = (bytes: Uint8Array, at: number, value: number): Uint8Array => Uint8Array.from(bytes, (byte, index) => index === at ? value : byte)

describe('a payload names its kind', () => {
  it('is signed only under the type its first byte names', () => {
    const message = hex('68656c6c6f')
    for (const type of ['eth-transaction', 'eth-personal-message', 'eth-typed-data'] as EthPayloadType[]) {
      for (const other of ['eth-transaction', 'eth-personal-message', 'eth-typed-data'] as EthPayloadType[]) {
        if (type !== other) expect(ethDigest(other, ethPayload(type, message)), `${type} read as ${other}`).toBeNull()
      }
    }
    expect(ethBody('eth-personal-message', ethPayload('eth-personal-message', message))).toEqual(message)
    expect(ethBody('eth-personal-message', new Uint8Array())).toBeNull()
  })

  it('refuses a type it has no handler for, and an empty payload', () => {
    expect(ethDigest('digest-ecdsa', new Uint8Array(33))).toBeNull()
    expect(ethDigest('eth-personal-message', new Uint8Array())).toBeNull()
  })

  it('refuses a message past the limit and signs one at it', () => {
    expect(ethDigest('eth-personal-message', ethPayload('eth-personal-message', new Uint8Array(MAX_MESSAGE_BYTES)))).not.toBeNull()
    expect(ethDigest('eth-personal-message', ethPayload('eth-personal-message', new Uint8Array(MAX_MESSAGE_BYTES + 1)))).toBeNull()
  })

  it('answers 65 bytes with a recovery id of 0 or 1, and nothing for a refused payload', () => {
    const signature = signEthPayload('eth-personal-message', ethPayload('eth-personal-message', hex('00')), KEY)
    expect(signature).toHaveLength(65)
    expect([0, 1]).toContain(signature?.[64])
    expect(signEthPayload('eth-transaction', ethPayload('eth-transaction', hex('c0')), KEY)).toBeNull()
  })
})

describe('the transaction reader', () => {
  it('reads both forms and the hash is that of the bytes as they came', () => {
    expect(parseUnsignedTransaction(eip1559)).toMatchObject({ type: 2, chainId: 1n, nonce: 3n, maxPriorityFeePerGas: 5n, maxFeePerGas: 9n, gasLimit: 21000n, value: 7n })
    expect(parseUnsignedTransaction(legacy)).toMatchObject({ type: 0, chainId: 1n, nonce: 3n, maxFeePerGas: 9n, value: 7n, data: new Uint8Array() })
    expect(toChecksumAddress(parseUnsignedTransaction(legacy)?.to as Uint8Array).toLowerCase()).toBe(TO)
    expect(ethDigest('eth-transaction', ethPayload('eth-transaction', legacy))).not.toBeNull()
  })

  it.each([
    ['an access-list transaction (type 1)', withByte(eip1559, 0, 1)],
    ['a blob transaction (type 3)', withByte(eip1559, 0, 3)],
    ['a set-code transaction (type 4)', withByte(eip1559, 0, 4)],
    ['an unknown type', withByte(eip1559, 0, 0x7f)],
    ['trailing bytes', Uint8Array.of(...eip1559, 0)],
    ['a cut transaction', eip1559.subarray(0, eip1559.length - 1)],
    ['nothing', new Uint8Array()],
    ['a legacy transaction already signed', hex('f86c098504a817c800825208943535353535353535353535353535353535353535880de0b6b3a76400008025a028ef61340bd939bc2195fe537567866003e1a15d3c71ff63e1590620aa636276a067cbe9d8997f761aecb703304b3800ccf555c9f3dc64214b297fb1966a3b6d83')],
    ['a legacy transaction without a chain id', hex('e6098504a817c800825208943535353535353535353535353535353535353535880de0b6b3a764000080')]
  ])('refuses %s', (_name, bytes) => {
    expect(parseUnsignedTransaction(bytes)).toBeNull()
  })

  const fields = (overrides: Record<number, string>): Uint8Array => {
    const base = ['01', '03', '05', '09', '825208', '943535353535353535353535353535353535353535', '07', '821234', 'c0']
    const items = base.map((item, index) => overrides[index] ?? item).join('')
    const length = items.length / 2
    return hex(`02${length < 56 ? (0xc0 + length).toString(16) : `f8${length.toString(16).padStart(2, '0')}`}${items}`)
  }

  it('reads a hand-built transaction, then refuses one change at a time', () => {
    expect(parseUnsignedTransaction(fields({}))).not.toBeNull()
    expect(parseUnsignedTransaction(fields({ 0: '80' }))).toBeNull()
    expect(parseUnsignedTransaction(fields({ 1: '8100' }))).toBeNull()
    expect(parseUnsignedTransaction(fields({ 1: '00' }))).toBeNull()
    expect(parseUnsignedTransaction(fields({ 2: '0a', 3: '09' }))).toBeNull()
    expect(parseUnsignedTransaction(fields({ 5: '93353535353535353535353535353535353535' }))).toBeNull()
    expect(parseUnsignedTransaction(fields({ 4: '89ffffffffffffffffff' }))).toBeNull()
    expect(parseUnsignedTransaction(fields({ 8: '80' }))).toBeNull()
  })

  it('reads an access list, and refuses a malformed one', () => {
    const entry = `d694${'11'.repeat(20)}c0`
    expect(parseUnsignedTransaction(fields({ 8: `d7${entry}` }))?.accessList).toHaveLength(1)
    expect(parseUnsignedTransaction(fields({ 8: `d7${entry.replace('d694', 'd594')}` }))).toBeNull()
  })

  it('reads RLP in its canonical form only', () => {
    expect(rlpDecode(hex('c0'))).toEqual([])
    expect(rlpDecode(hex('00'))).toEqual(hex('00'))
    expect(rlpDecode(hex('8100'))).toBeNull()
    expect(rlpDecode(hex('b800'))).toBeNull()
    expect(rlpDecode(hex(`b805${'00'.repeat(5)}`))).toBeNull()
    expect(rlpDecode(hex(`b838${'00'.repeat(56)}`))).toEqual(new Uint8Array(56))
    expect(rlpDecode(hex('b9003800'))).toBeNull()
    expect(rlpDecode(hex('8301'))).toBeNull()
    expect(rlpDecode(hex('c0c0'))).toBeNull()
    expect(rlpDecode(hex(`${'c1'.repeat(8)}c0`))).toBeNull()
  })
})

describe('an address', () => {
  it('is taken in one case as it is written, and in mixed case only with its checksum', () => {
    const address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'
    expect(parseAddress(address)).not.toBeNull()
    expect(parseAddress(address.toLowerCase())).not.toBeNull()
    expect(parseAddress(`0x${address.slice(2).toUpperCase()}`)).not.toBeNull()
    expect(parseAddress(address.replace('5aAe', '5AAe'))).toBeNull()
    expect(parseAddress('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAe')).toBeNull()
    expect(parseAddress(5)).toBeNull()
  })

  it('is taken from a compressed or an uncompressed key, and from nothing else', () => {
    expect(bytesToHex(addressOfPublicKey(hex('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798')) as Uint8Array)).toBe('7e5f4552091a69125d5dfcb7b8c2659029395bdf')
    expect(addressOfPublicKey(new Uint8Array(33))).toBeNull()
  })
})

describe('the typed-data reader', () => {
  const types = { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'chainId', type: 'uint256' }], Thing: [{ name: 'a', type: 'uint8' }, { name: 'b', type: 'bytes4' }, { name: 'c', type: 'address[2]' }, { name: 'd', type: 'string' }] }
  const message = { a: 1, b: '0x01020304', c: [TO, TO], d: 'x' }
  const request = (overrides: Record<string, unknown> = {}): Uint8Array => new TextEncoder().encode(JSON.stringify({ types, primaryType: 'Thing', domain: { name: 'n', chainId: 1 }, message, ...overrides }))

  it('reads a request and gives a digest', () => {
    expect(readTypedData(request())?.digest).toHaveLength(32)
  })

  it.each([
    ['a domain key its type does not name', { domain: { name: 'n', chainId: 1, extra: 1 } }],
    ['a domain without a field its type names', { domain: { name: 'n' } }],
    ['a message without a declared field', { message: { a: 1, b: '0x01020304', c: [TO, TO] } }],
    ['a number past its type', { message: { ...message, a: 256 } }],
    ['a number a double cannot hold', { message: { ...message, a: 2 ** 60 } }],
    ['a fractional number', { message: { ...message, a: 1.5 } }],
    ['hexadecimal for a signed type', { types: { ...types, Thing: [{ name: 'a', type: 'int8' }] }, message: { a: '0x01' } }],
    ['bytes of the wrong length', { message: { ...message, b: '0x010203' } }],
    ['an array of the wrong length', { message: { ...message, c: [TO] } }],
    ['an address with a wrong checksum', { message: { ...message, c: ['0x5AAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', TO] } }],
    ['a string with a lone surrogate', { message: { ...message, d: '\ud800' } }],
    ['a primary type it has no type for', { primaryType: 'Missing' }],
    ['the domain as the primary type', { primaryType: 'EIP712Domain' }],
    ['a type name that is not an identifier', { types: { ...types, 'bad name': [] } }],
    ['an alias type', { types: { ...types, Thing: [{ name: 'a', type: 'uint' }] } }],
    ['a field of a type nobody defines', { types: { ...types, Thing: [{ name: 'a', type: 'Nope' }] } }]
  ])('refuses %s', (_name, overrides) => {
    expect(readTypedData(request(overrides))).toBeNull()
  })

  it('refuses text that is not JSON, not UTF-8, empty, or too long', () => {
    expect(readTypedData(new TextEncoder().encode('{'))).toBeNull()
    expect(readTypedData(Uint8Array.of(0xff, 0xfe))).toBeNull()
    expect(readTypedData(new Uint8Array())).toBeNull()
    expect(readTypedData(new Uint8Array(200_000).fill(0x20))).toBeNull()
    expect(readTypedData(new TextEncoder().encode('[]'))).toBeNull()
  })

  it('does a bounded amount of work for a request built to be slow', () => {
    const wide = { types: { EIP712Domain: types.EIP712Domain, Big: [{ name: 'xs', type: 'uint8[]' }] }, primaryType: 'Big', domain: { name: 'n', chainId: 1 }, message: { xs: new Array<number>(30_000).fill(1) } }
    const started = performance.now()
    expect(readTypedData(new TextEncoder().encode(JSON.stringify(wide)))).toBeNull()
    const deep = { types: { EIP712Domain: types.EIP712Domain, Node: [{ name: 'next', type: 'Node' }] }, primaryType: 'Node', domain: { name: 'n', chainId: 1 }, message: {} as Record<string, unknown> }
    let tail = deep.message
    for (let level = 0; level < 200; level += 1) { tail.next = {}; tail = tail.next as Record<string, unknown> }
    expect(readTypedData(new TextEncoder().encode(JSON.stringify(deep)))).toBeNull()
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it('derives the domain type from the domain when the request leaves it out', () => {
    const { EIP712Domain: _domain, ...rest } = types
    const bare = readTypedData(request({ types: rest }))
    expect(bare?.digest).toEqual(readTypedData(request())?.digest)
    expect(readTypedData(request({ types: rest, domain: {} }))).toBeNull()
  })

  it('hashes a domain written in any order of keys the same way', () => {
    expect(readTypedData(request({ domain: { chainId: 1, name: 'n' } }))?.digest).toEqual(readTypedData(request())?.digest)
  })
})
