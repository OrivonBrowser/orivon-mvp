import { describe, expect, it } from 'vitest'
import {
  isCreditMessage, isSendMessage, isWriteAbortMessage, isWriteEndMessage, isWriteMessage, parseRendererToBrokerMessage, parseSendMany
} from '../port-messages.js'
import { packDatagrams } from '../../../../shared/datagram-batch.js'
import { LIMITS } from '../../../../contracts/index.js'

const HANDLE = 'handle-1'

describe('isCreditMessage', () => {
  it('accepts a well-formed credit message', () => {
    expect(isCreditMessage({ kind: 'credit', handleId: HANDLE, bytesConsumed: 10 })).toBe(true)
  })

  it.each([
    ['non-object', null],
    ['a plain string', 'credit'],
    ['wrong kind', { kind: 'write', handleId: HANDLE, bytesConsumed: 10 }],
    ['missing handleId', { kind: 'credit', bytesConsumed: 10 }],
    ['non-string handleId', { kind: 'credit', handleId: 1, bytesConsumed: 10 }],
    ['non-number bytesConsumed', { kind: 'credit', handleId: HANDLE, bytesConsumed: '10' }],
    ['NaN bytesConsumed', { kind: 'credit', handleId: HANDLE, bytesConsumed: Number.NaN }],
    ['Infinity bytesConsumed', { kind: 'credit', handleId: HANDLE, bytesConsumed: Number.POSITIVE_INFINITY }],
    ['negative bytesConsumed', { kind: 'credit', handleId: HANDLE, bytesConsumed: -1 }]
  ])('rejects %s', (_name, value) => {
    expect(isCreditMessage(value)).toBe(false)
  })
})

describe('isWriteMessage', () => {
  it('accepts a well-formed write message', () => {
    expect(isWriteMessage({ kind: 'write', handleId: HANDLE, chunk: new Uint8Array([1, 2]) })).toBe(true)
  })

  it.each([
    ['non-object', undefined],
    ['wrong kind', { kind: 'credit', handleId: HANDLE, chunk: new Uint8Array() }],
    ['missing handleId', { kind: 'write', chunk: new Uint8Array() }],
    ['non-string handleId', { kind: 'write', handleId: 1, chunk: new Uint8Array() }],
    ['chunk not a Uint8Array (plain array)', { kind: 'write', handleId: HANDLE, chunk: [1, 2] }],
    ['chunk not a Uint8Array (raw ArrayBuffer)', { kind: 'write', handleId: HANDLE, chunk: new ArrayBuffer(4) }],
    ['missing chunk', { kind: 'write', handleId: HANDLE }],
    ['chunk larger than the write window', { kind: 'write', handleId: HANDLE, chunk: new Uint8Array(LIMITS.writeWindowBytes + 1) }]
  ])('rejects %s', (_name, value) => {
    expect(isWriteMessage(value)).toBe(false)
  })

  it('rejects a short view over a buffer larger than the write window', () => {
    const chunk = new Uint8Array(new ArrayBuffer(LIMITS.writeWindowBytes + 1), 0, 1)
    expect(isWriteMessage({ kind: 'write', handleId: HANDLE, chunk })).toBe(false)
  })

  it('accepts a chunk exactly at the write-window boundary', () => {
    expect(isWriteMessage({ kind: 'write', handleId: HANDLE, chunk: new Uint8Array(LIMITS.writeWindowBytes) })).toBe(true)
  })
})

describe('isSendMessage', () => {
  const send = (over: object): boolean => isSendMessage({ kind: 'send', handleId: HANDLE, data: new Uint8Array(4), address: 'peer.example', port: 1, ...over })

  it('accepts a datagram that fills its own buffer', () => {
    expect(send({ data: new Uint8Array(LIMITS.maxDatagramBytes) })).toBe(true)
  })

  it('rejects a short view over a buffer larger than a datagram, and an address no name is that long', () => {
    expect(send({ data: new Uint8Array(new ArrayBuffer(LIMITS.maxDatagramBytes + 1), 0, 1) })).toBe(false)
    expect(send({ address: 'a'.repeat(256) })).toBe(false)
  })
})

describe('isWriteEndMessage', () => {
  it('accepts a well-formed write-end message', () => {
    expect(isWriteEndMessage({ kind: 'write-end', handleId: HANDLE })).toBe(true)
  })

  it.each([
    ['wrong kind', { kind: 'write-abort', handleId: HANDLE }],
    ['missing handleId', { kind: 'write-end' }],
    ['non-object', 42]
  ])('rejects %s', (_name, value) => {
    expect(isWriteEndMessage(value)).toBe(false)
  })
})

describe('isWriteAbortMessage', () => {
  it('accepts a well-formed write-abort message', () => {
    expect(isWriteAbortMessage({ kind: 'write-abort', handleId: HANDLE })).toBe(true)
  })

  it.each([
    ['wrong kind', { kind: 'write-end', handleId: HANDLE }],
    ['missing handleId', { kind: 'write-abort' }]
  ])('rejects %s', (_name, value) => {
    expect(isWriteAbortMessage(value)).toBe(false)
  })
})

describe('parseRendererToBrokerMessage', () => {
  it('dispatches each recognised kind to its own validated shape', () => {
    expect(parseRendererToBrokerMessage({ kind: 'credit', handleId: HANDLE, bytesConsumed: 1 }))
      .toEqual({ kind: 'credit', handleId: HANDLE, bytesConsumed: 1 })
    expect(parseRendererToBrokerMessage({ kind: 'write', handleId: HANDLE, chunk: new Uint8Array([1]) }))
      .toEqual({ kind: 'write', handleId: HANDLE, chunk: new Uint8Array([1]) })
    expect(parseRendererToBrokerMessage({ kind: 'write-end', handleId: HANDLE }))
      .toEqual({ kind: 'write-end', handleId: HANDLE })
    expect(parseRendererToBrokerMessage({ kind: 'write-abort', handleId: HANDLE }))
      .toEqual({ kind: 'write-abort', handleId: HANDLE })
  })

  it.each([
    ['null', null],
    ['a bare string', 'write'],
    ['an unrecognised kind', { kind: 'nonsense', handleId: HANDLE }],
    ['a recognised kind with a malformed body', { kind: 'write', handleId: HANDLE, chunk: 'not bytes' }],
    ['no kind at all', { handleId: HANDLE }]
  ])('returns undefined for %s', (_name, value) => {
    expect(parseRendererToBrokerMessage(value)).toBeUndefined()
  })
})

describe('isSendMessage -- ttl', () => {
  const message = { kind: 'send', handleId: HANDLE, data: new Uint8Array(1), address: '127.0.0.1', port: 9 }

  it.each([undefined, 1, 64, 255])('accepts %s', (ttl) => {
    expect(isSendMessage({ ...message, ttl })).toBe(true)
  })

  it.each([0, 256, 1.5, '5', null])('rejects %s', (ttl) => {
    expect(isSendMessage({ ...message, ttl })).toBe(false)
  })
})

describe('parseSendMany', () => {
  const datagrams = [{ data: new Uint8Array(1), address: '127.0.0.1', port: 9 }, { data: new Uint8Array(2), address: '127.0.0.1', port: 9, ttl: 5 }]
  const message = { kind: 'send-many', handleId: HANDLE, ...packDatagrams(datagrams) }
  const viewOfMore = (data: Uint8Array): Uint8Array => {
    const all = new Uint8Array(1 << 20)
    all.set(data)
    return all.subarray(0, data.byteLength)
  }

  it('gives the datagrams of a batch for this handle', () => {
    expect(parseSendMany(message, HANDLE)).toEqual(datagrams)
  })

  it('gives the longest datagram there is, to the longest name', () => {
    const longest = [{ data: new Uint8Array(65507), address: 'a'.repeat(253), port: 9 }]
    expect(parseSendMany({ ...message, ...packDatagrams(longest) }, HANDLE)).toEqual(longest)
  })

  it.each<[string, unknown]>([
    ['null', null],
    ['another handle', { ...message, handleId: 'another' }],
    ['another kind', { ...message, kind: 'send' }],
    ['one longer than a datagram can be', { ...message, ...packDatagrams([{ data: new Uint8Array(65508), address: '127.0.0.1', port: 9 }]) }],
    ['more bytes than the longest datagram, which one that waits would hold for all', { ...message, ...packDatagrams(Array.from({ length: 2 }, () => ({ data: new Uint8Array(40_000), address: '127.0.0.1', port: 9 }))) }],
    ['a view of more bytes than that, all of which came', { ...message, data: viewOfMore(message.data) }],
    ['an address longer than any, which each refusal would say again', { ...message, ...packDatagrams([{ data: new Uint8Array(1), address: 'a'.repeat(254), port: 9 }]) }]
  ])('gives nothing for %s', (_name, value) => {
    expect(parseSendMany(value, HANDLE)).toBeUndefined()
  })
})
