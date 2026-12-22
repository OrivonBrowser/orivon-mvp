import { hexToBytes } from '@noble/hashes/utils.js'
import { encodeFunctionData, parseAbi, stringToHex } from 'viem'
import type { Hex } from 'viem'
import { describe, expect, it } from 'vitest'
import type { NameCallContract, NameCallFunction } from '../../../../../contracts/integrations.js'
import { planNameCall } from '../name-calls.js'
import type { NameCallContext } from '../name-calls.js'

const CONTRACT = `0x${'f1'.repeat(20)}`
const SIGNER = `0x${'5e'.repeat(20)}`
const OTHER = `0x${'77'.repeat(20)}`

const FUNCTIONS: NameCallFunction[] = [
  { signature: 'reserve(bytes32)', shape: 'claim-name', args: [{ role: 'name', as: 'label-bytes32' }], now: { signature: 'holderOf(bytes32)', args: ['name'], returns: 'address' } },
  { signature: 'settle(bytes32)', shape: 'prepare-wrap', args: [{ role: 'name', as: 'label-bytes32' }] },
  { signature: 'setTextRecord(bytes32,string,string)', shape: 'set-record', args: [{ role: 'name', as: 'label-bytes32' }, { role: 'key' }, { role: 'value', as: 'text' }], now: { signature: 'textOf(bytes32,string)', args: ['name', 'key'], returns: 'text' } },
  { signature: 'setContent(bytes,bytes)', shape: 'set-record', args: [{ role: 'name', as: 'dns-name' }, { role: 'value', as: 'contenthash' }], now: { signature: 'textOf(bytes32,string)', args: ['name', 'key'], returns: 'text' } },
  { signature: 'clearPrimary()', shape: 'clear-primary', args: [], now: { signature: 'primaryOf(address)', args: ['signer'], returns: 'label-bytes32' } },
  { signature: 'unwrap(uint256)', shape: 'unwrap', args: [{ role: 'token' }], nameOf: { signature: 'nameOfToken(uint256)', args: ['token'], returns: 'label-bytes32' } }
]
const ENTRY: NameCallContract = { chainId: 1, address: CONTRACT, codeHash: `0x${'c0'.repeat(32)}`, namespace: '.fixturens', functions: FUNCTIONS }
const context: NameCallContext = { entry: ENTRY, siblings: [], integration: 'Fixture names', providers: [], code: 'unproven', signer: SIGNER }

const abi = parseAbi([
  'function reserve(bytes32 name)', 'function settle(bytes32 name)', 'function setTextRecord(bytes32 name, string key, string value)', 'function setContent(bytes name, bytes hash)',
  'function clearPrimary()', 'function unwrap(uint256 token)', 'function holderOf(bytes32 name)', 'function textOf(bytes32 name, string key)',
  'function primaryOf(address who)', 'function nameOfToken(uint256 token)'
])
const data = (functionName: string, args: readonly unknown[] = []): Uint8Array => hexToBytes(encodeFunctionData({ abi, functionName, args } as never).slice(2))
const label = (text: string): Hex => stringToHex(text, { size: 32 })
const plan = (call: Uint8Array, value = 0n) => planNameCall(CONTRACT, 1n, call, value, context)

describe('what the browser asks the node about a declared call', () => {
  it('writes each declared read from the arguments of the call being signed and from the signer, and from nothing else', () => {
    expect(plan(data('reserve', [label('alice')]))).toEqual({ ok: true, name: 'alice.fixturens', now: data('holderOf', [label('alice')]) })
    expect(plan(data('setTextRecord', [label('alice'), 'url', 'https://new.example']))).toEqual({ ok: true, name: 'alice.fixturens', now: data('textOf', [label('alice'), 'url']), landed: expect.any(Function) })
    expect(plan(data('clearPrimary'))).toEqual({ ok: true, now: data('primaryOf', [SIGNER]) })
    expect(plan(data('unwrap', [42n]))).toEqual({ ok: true, nameOf: data('nameOfToken', [42n]) })
  })

  it('asks nothing for a function that declares no read', () => {
    expect(plan(data('settle', [label('alice')]))).toEqual({ ok: true, name: 'alice.fixturens' })
  })

  it('asks nothing it could not write: a read whose arguments are not the types the call has', () => {
    const wire = Uint8Array.from([5, 97, 108, 105, 99, 101, 9, 102, 105, 120, 116, 117, 114, 101, 110, 115, 0])
    const call = hexToBytes(encodeFunctionData({ abi, functionName: 'setContent', args: [`0x${Buffer.from(wire).toString('hex')}`, '0x'] } as never).slice(2))
    expect(plan(call)).toEqual({ ok: true, name: 'alice.fixturens' })
  })

  it('says why a call to a declared function is not read: coin sent, data that is not the canonical encoding, a name outside the namespace', () => {
    expect(plan(data('reserve', [label('alice')]), 1n)).toEqual({ ok: false, why: 'value-sent' })
    const padded = Uint8Array.from([...data('reserve', [label('alice')]), 0])
    expect(plan(padded)).toEqual({ ok: false, why: 'not-canonical' })
    expect(plan(data('reserve', [`0x${'00'.repeat(32)}`]))).toEqual({ ok: false, why: 'name-unreadable' })
    const outside = hexToBytes(encodeFunctionData({ abi, functionName: 'setContent', args: [`0x${Buffer.from([5, 97, 108, 105, 99, 101, 3, 99, 111, 109, 0]).toString('hex')}`, '0x'] } as never).slice(2))
    expect(plan(outside)).toEqual({ ok: false, why: 'name-outside' })
  })

  it('is not a plan for a call to another contract, another chain, or a selector the declaration does not name', () => {
    expect(planNameCall(OTHER, 1n, data('reserve', [label('alice')]), 0n, context)).toEqual({ ok: false, why: 'not-canonical' })
    expect(planNameCall(CONTRACT, 5n, data('reserve', [label('alice')]), 0n, context)).toEqual({ ok: false, why: 'not-canonical' })
    expect(plan(data('holderOf', [label('alice')]))).toEqual({ ok: false, why: 'not-canonical' })
  })
})
