import { hexToBytes } from '@noble/hashes/utils.js'
import { encodeFunctionData, parseAbi } from 'viem'
import { describe, expect, it } from 'vitest'
import type { NameCallRead } from '../../../../../contracts/integrations.js'
import { decodeArguments, parseSignature } from '../../../../../wallet/eth/abi-read.js'
import type { AbiValue } from '../../../../../wallet/eth/abi-read.js'
import { readCallData } from '../name-call-read-data.js'
import type { ReadParts } from '../name-call-read-data.js'

const SIGNER = `0x${'5e'.repeat(20)}`
const NAME: AbiValue = { kind: 'fixed-bytes', value: `0x${Buffer.from('alice').toString('hex').padEnd(64, '0')}` }
const WIRE = Uint8Array.from([5, 97, 108, 105, 99, 101, 0])
const parts: ReadParts = { name: NAME, key: { kind: 'string', value: 'url' }, token: { kind: 'uint', value: 2n ** 200n + 7n }, signer: SIGNER }

const read = (signature: string, args: NameCallRead['args']): NameCallRead => ({ signature, args, returns: 'address' })
const viem = (abi: string, args: unknown[]): Uint8Array => hexToBytes(encodeFunctionData({ abi: parseAbi([`function ${abi}`] as never), args } as never).slice(2))

describe('the call data of a declared read', () => {
  it('is the call data the ABI gives for each argument type a declaration may name', () => {
    expect(readCallData(read('holderOf(bytes32)', ['name']), parts)).toEqual(viem('holderOf(bytes32 name)', [NAME.kind === 'fixed-bytes' ? NAME.value : '']))
    expect(readCallData(read('primaryOf(address)', ['signer']), parts)).toEqual(viem('primaryOf(address who)', [SIGNER]))
    expect(readCallData(read('ownerOf(uint256)', ['token']), parts)).toEqual(viem('ownerOf(uint256 token)', [2n ** 200n + 7n]))
    expect(readCallData(read('textOf(bytes32,string)', ['name', 'key']), parts)).toEqual(viem('textOf(bytes32 name, string key)', [NAME.kind === 'fixed-bytes' ? NAME.value : '', 'url']))
    expect(readCallData(read('addrOf(string)', ['key']), parts)).toEqual(viem('addrOf(string key)', ['url']))
    expect(readCallData(read('contentOf(bytes)', ['name']), { ...parts, name: { kind: 'bytes', value: WIRE } })).toEqual(viem('contentOf(bytes name)', [`0x${Buffer.from(WIRE).toString('hex')}`]))
  })

  it('lays dynamic arguments after the heads, in the order the signature gives them', () => {
    const wire = { ...parts, name: { kind: 'bytes' as const, value: WIRE } }
    const data = readCallData(read('mixed(bytes,address,string)', ['name', 'signer', 'key']), wire)
    expect(data).toEqual(viem('mixed(bytes name, address who, string key)', [`0x${Buffer.from(WIRE).toString('hex')}`, SIGNER, 'url']))
  })

  it('is read back by the strict reader the browser reads every call with', () => {
    const data = readCallData(read('textOf(bytes32,string)', ['name', 'key']), parts)
    const signature = parseSignature('textOf(bytes32,string)')
    if (data === undefined || !signature.ok) throw new Error('no data')
    const decoded = decodeArguments(signature.types, data.subarray(4))
    expect(decoded).toEqual({ ok: true, values: [NAME, { kind: 'string', value: 'url' }] })
  })

  it('is nothing when a part is missing, is not of the type the signature gives it, or the signature is not one the browser reads', () => {
    expect(readCallData(read('textOf(bytes32,string)', ['name', 'key']), { ...parts, key: undefined })).toBeUndefined()
    expect(readCallData(read('holderOf(bytes32)', ['key']), parts)).toBeUndefined()
    expect(readCallData(read('primaryOf(address)', ['name']), parts)).toBeUndefined()
    expect(readCallData(read('primaryOf(address)', ['signer']), { ...parts, signer: 'not an address' })).toBeUndefined()
    expect(readCallData(read('holderOf(bytes32)', ['name']), { ...parts, name: { kind: 'fixed-bytes', value: '0x1234' } })).toBeUndefined()
    expect(readCallData(read('ownerOf(uint256)', ['token']), { ...parts, token: { kind: 'uint', value: -1n } })).toBeUndefined()
    expect(readCallData(read('ownerOf(uint256)', ['token']), { ...parts, token: { kind: 'uint', value: 2n ** 256n } })).toBeUndefined()
    expect(readCallData(read('holderOf(bytes32)', ['name', 'key']), parts)).toBeUndefined()
    expect(readCallData(read('holderOf(bytes32', ['name']), parts)).toBeUndefined()
    expect(readCallData(read('flag(bool)', ['signer']), parts)).toBeUndefined()
  })
})
