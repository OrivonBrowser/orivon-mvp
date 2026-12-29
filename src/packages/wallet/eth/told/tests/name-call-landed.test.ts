import { hexToBytes } from '@noble/hashes/utils.js'
import { encodeAbiParameters, encodeFunctionData, getAddress, parseAbi, stringToHex } from 'viem'
import type { Hex } from 'viem'
import { describe, expect, it } from 'vitest'
import type { NameCallContract, NameCallFunction } from '../../../../../contracts/integrations.js'
import { planNameCall } from '../name-calls.js'
import type { NameCallContext } from '../name-calls.js'

const CONTRACT = `0x${'f1'.repeat(20)}`
const SIGNER = `0x${'5e'.repeat(20)}`
const OTHER = `0x${'77'.repeat(20)}`

const label = { role: 'name', as: 'label-bytes32' } as const
const FUNCTIONS: NameCallFunction[] = [
  { signature: 'setText(bytes32,string,string)', shape: 'set-record', args: [label, { role: 'key' }, { role: 'value', as: 'text' }], now: { signature: 'textOf(bytes32,string)', args: ['name', 'key'], returns: 'text' } },
  { signature: 'clearText(bytes32,string)', shape: 'clear-record', args: [label, { role: 'key' }], now: { signature: 'textOf(bytes32,string)', args: ['name', 'key'], returns: 'text' } },
  { signature: 'setHash(bytes32,bytes)', shape: 'set-record', args: [label, { role: 'value', as: 'contenthash' }], now: { signature: 'hashOf(bytes32)', args: ['name'], returns: 'contenthash' } },
  { signature: 'clearHash(bytes32)', shape: 'clear-record', args: [label], now: { signature: 'hashOf(bytes32)', args: ['name'], returns: 'contenthash' } },
  { signature: 'setAddr(bytes32,address)', shape: 'set-record', args: [label, { role: 'value', as: 'address' }], now: { signature: 'addrOf(bytes32)', args: ['name'], returns: 'address' } },
  { signature: 'clearAddr(bytes32)', shape: 'clear-record', args: [label], now: { signature: 'addrOf(bytes32)', args: ['name'], returns: 'address' } },
  { signature: 'setWord(bytes32,bytes32)', shape: 'set-record', args: [label, { role: 'value', as: 'bytes32' }], now: { signature: 'wordOf(bytes32)', args: ['name'], returns: 'bytes32' } },
  { signature: 'setTextAsHash(bytes32,bytes)', shape: 'set-record', args: [label, { role: 'value', as: 'contenthash' }], now: { signature: 'textOf(bytes32,string)', args: ['name', 'key'], returns: 'text' } },
  { signature: 'setNothing(bytes32,string)', shape: 'set-record', args: [label, { role: 'value', as: 'text' }] },
  { signature: 'reserve(bytes32)', shape: 'claim-name', args: [label], now: { signature: 'holderOf(bytes32)', args: ['name'], returns: 'address' } },
  { signature: 'giveTo(bytes32,address)', shape: 'give-name', args: [label, { role: 'account' }], now: { signature: 'holderOf(bytes32)', args: ['name'], returns: 'address' } }
]
const ENTRY: NameCallContract = { chainId: 1, address: CONTRACT, codeHash: `0x${'c0'.repeat(32)}`, namespace: '.fixturens', functions: FUNCTIONS }
const context: NameCallContext = { entry: ENTRY, siblings: [], integration: 'Fixture names', providers: [], code: 'unproven', signer: SIGNER }

const abi = parseAbi([
  'function setText(bytes32 name, string key, string value)', 'function clearText(bytes32 name, string key)', 'function setHash(bytes32 name, bytes hash)', 'function clearHash(bytes32 name)',
  'function setAddr(bytes32 name, address to)', 'function clearAddr(bytes32 name)', 'function setWord(bytes32 name, bytes32 word)', 'function setTextAsHash(bytes32 name, bytes hash)',
  'function setNothing(bytes32 name, string value)', 'function reserve(bytes32 name)', 'function giveTo(bytes32 name, address to)'
])
const call = (functionName: string, args: readonly unknown[]): Uint8Array => hexToBytes(encodeFunctionData({ abi, functionName, args } as never).slice(2))
const name = stringToHex('alice', { size: 32 })
const landedBy = (functionName: string, args: readonly unknown[]): ((answer: Uint8Array) => boolean) | undefined => {
  const plan = planNameCall(CONTRACT, 1n, call(functionName, args), 0n, context)
  return plan.ok ? plan.landed : undefined
}
const answer = (type: 'string' | 'bytes' | 'address' | 'bytes32', value: unknown): Uint8Array => hexToBytes(encodeAbiParameters([{ type }], [value] as never).slice(2))

describe('whether an answer of the declared read is the record a signed call leaves', () => {
  it('is the new value for a call that sets a record, and not the old one or another', () => {
    const text = landedBy('setText', [name, 'url', 'https://new.example'])
    expect(text?.(answer('string', 'https://new.example'))).toBe(true)
    expect(text?.(answer('string', 'https://old.example'))).toBe(false)
    expect(text?.(answer('string', ''))).toBe(false)
    const hash: Hex = '0xe301017012200102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20'
    const content = landedBy('setHash', [name, hash])
    expect(content?.(answer('bytes', hash))).toBe(true)
    expect(content?.(answer('bytes', '0xe3010170122001'))).toBe(false)
    expect(content?.(answer('bytes', '0x'))).toBe(false)
    const to = landedBy('setAddr', [name, SIGNER])
    expect(to?.(answer('address', getAddress(SIGNER)))).toBe(true)
    expect(to?.(answer('address', OTHER))).toBe(false)
    const word = landedBy('setWord', [name, `0x${'ab'.repeat(32)}`])
    expect(word?.(answer('bytes32', `0x${'ab'.repeat(32)}`))).toBe(true)
    expect(word?.(answer('bytes32', `0x${'cd'.repeat(32)}`))).toBe(false)
  })

  it('is the empty record for a call that clears one, of the kind the read answers in', () => {
    expect(landedBy('clearText', [name, 'url'])?.(answer('string', ''))).toBe(true)
    expect(landedBy('clearText', [name, 'url'])?.(answer('string', 'still here'))).toBe(false)
    expect(landedBy('clearHash', [name])?.(answer('bytes', '0x'))).toBe(true)
    expect(landedBy('clearHash', [name])?.(answer('bytes', '0xe301'))).toBe(false)
    expect(landedBy('clearAddr', [name])?.(answer('address', `0x${'0'.repeat(40)}`))).toBe(true)
    expect(landedBy('clearAddr', [name])?.(answer('address', OTHER))).toBe(false)
  })

  it('is a set to an empty value too: the answer must be the empty one', () => {
    const emptied = landedBy('setText', [name, 'url', ''])
    expect(emptied?.(answer('string', ''))).toBe(true)
    expect(emptied?.(answer('string', 'x'))).toBe(false)
  })

  it('is no answer that is not the strict encoding of the kind the read gives', () => {
    const text = landedBy('setText', [name, 'url', 'https://new.example'])
    const good = answer('string', 'https://new.example')
    expect(text?.(good)).toBe(true)
    expect(text?.(Uint8Array.from([...good, 0]))).toBe(false)
    expect(text?.(good.subarray(0, 40))).toBe(false)
    expect(text?.(new Uint8Array())).toBe(false)
    expect(text?.(answer('bytes', '0x1234'))).toBe(false)
  })

  it('is not told for a call the browser cannot spell the result of: a value of another kind than the read gives, no read declared, another shape', () => {
    expect(landedBy('setTextAsHash', [name, '0xe301'])).toBeUndefined()
    expect(landedBy('setNothing', [name, 'x'])).toBeUndefined()
    expect(landedBy('reserve', [name])).toBeUndefined()
    expect(landedBy('giveTo', [name, OTHER])).toBeUndefined()
  })
})
