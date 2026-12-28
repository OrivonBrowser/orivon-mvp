// fetch.open's payload check: the one shape a page may send, and nothing a hostile renderer could add to it. The address
// itself is judged later, by the reader; this layer only bounds what reaches it.

import { describe, expect, it } from 'vitest'
import { isControlMethod } from '../control-methods.js'
import { isFetchOpenParams } from '../ipc-validation.js'

describe('fetch.open is a control method', () => {
  it('is one the channel routes, and no other fetch.* name is', () => {
    expect(isControlMethod('fetch.open')).toBe(true)
    expect(isControlMethod('fetch.close')).toBe(false)
    expect(isControlMethod('fetch')).toBe(false)
  })
})

describe('isFetchOpenParams', () => {
  it('takes an address alone, and an address with a method or a range', () => {
    expect(isFetchOpenParams({ input: 'vitalik.eth' })).toBe(true)
    expect(isFetchOpenParams({ input: 'ipfs://bafy/p', method: 'GET' })).toBe(true)
    expect(isFetchOpenParams({ input: 'https://example.com/', method: 'HEAD', range: 'bytes=0-99' })).toBe(true)
  })

  it('takes an address of 2,048 characters and refuses one of 2,049', () => {
    expect(isFetchOpenParams({ input: 'a'.repeat(2048) })).toBe(true)
    expect(isFetchOpenParams({ input: 'a'.repeat(2049) })).toBe(false)
  })

  it('refuses anything that is not an object with a string address', () => {
    for (const payload of [undefined, null, 'vitalik.eth', 42, [], [{ input: 'a.eth' }], {}, { input: 42 }, { input: null }, { input: ['a.eth'] }, { input: undefined }]) {
      expect(isFetchOpenParams(payload)).toBe(false)
    }
  })

  it('takes only GET and HEAD, in capitals, or no method', () => {
    expect(isFetchOpenParams({ input: 'a.eth', method: undefined })).toBe(true)
    for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS', 'get', 'head', 'GET ', '', 7, null, {}]) {
      expect(isFetchOpenParams({ input: 'a.eth', method })).toBe(false)
    }
  })

  it('takes one byte range of the forms HTTP defines, and nothing else as a range', () => {
    for (const range of ['bytes=0-99', 'bytes=100-', 'bytes=-500', 'bytes=0-0', 'bytes=999999999999999-']) {
      expect(isFetchOpenParams({ input: 'a.eth', range })).toBe(true)
    }
    const refused = [
      '', 'bytes=', 'bytes=-', 'bytes=1', 'bytes=a-b', 'bytes=0-1,5-9', 'bytes=0-99 ', ' bytes=0-99', 'Bytes=0-99', 'items=0-9',
      'bytes=0-99\r\nx-a: b', 'bytes=0-99\n', 'bytes=-1-2', 'bytes=1000000000000000-', 'bytes=0-1000000000000000', 'bytes=0x10-0x20',
      'bytes=+1-2', 'bytes=1e3-', 'bytes=0-99;x', 7, null, {}, ['bytes=0-1']
    ]
    for (const range of refused) expect(isFetchOpenParams({ input: 'a.eth', range }), JSON.stringify(range)).toBe(false)
  })

  it('does not take an origin, a sender, a signal or a deadline as a reason to refuse, and reads none of them', () => {
    const payload = { input: 'a.eth', origin: 'https://other.example', senderId: 9, topUrl: 'https://x.example/', signal: {}, timeoutMs: 1 }
    expect(isFetchOpenParams(payload)).toBe(true)
  })
})
