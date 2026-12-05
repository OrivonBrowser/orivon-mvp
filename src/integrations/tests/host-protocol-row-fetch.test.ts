// The messages that carry the server of a row to a document and back: what a call may say of its row, and the two messages of a read.
import { describe, expect, it } from 'vitest'
import { ROW_FETCH, isRowAsk, parseFromIntegration, parseToIntegration } from '../host-protocol.js'

const ENDPOINT = { name: 'Gateway Co', origin: 'https://gateway.example' }
const CALL = { type: 'call', id: 1, code: 'PROTOCOL_0_1', fn: 'mount', args: ['mynet', 'x', 'p'], depth: 1, deadlineAt: 5 }

describe('the row a call carries', () => {
  it('may name the integration and the origin of a server another integration declared, and then has no word of its own', () => {
    expect(isRowAsk({ id: 'a#b@c', endpoint: ENDPOINT })).toBe(true)
    expect(isRowAsk({ id: 'a#b@c', own: 'node' })).toBe(true)
    expect(isRowAsk({ id: 'a#b@c', own: 'node', endpoint: ENDPOINT })).toBe(false)
  })

  it('refuses a server that is not an origin, or that says more than its name and origin', () => {
    for (const endpoint of [{ ...ENDPOINT, origin: 'http://gateway.example' }, { ...ENDPOINT, origin: 'https://gateway.example/path' }, { ...ENDPOINT, origin: 'https://user:pw@gateway.example' }, { ...ENDPOINT, origin: 'gateway.example' }, { ...ENDPOINT, name: '' }, { ...ENDPOINT, fetch: () => {} }, { name: 'x' }, 'https://gateway.example']) {
      expect(isRowAsk({ id: 'a#b@c', endpoint }), JSON.stringify(endpoint)).toBe(false)
    }
  })

  it('reaches the document as the id and the server, copied', () => {
    const parsed = parseToIntegration({ ...CALL, row: { id: 'a#b@c', endpoint: ENDPOINT } })
    expect(parsed).toMatchObject({ ok: true, message: { row: { id: 'a#b@c', endpoint: ENDPOINT } } })
    expect(parseToIntegration({ ...CALL, row: { id: 'a#b@c', endpoint: { ...ENDPOINT, fetch: () => {} } } })).toMatchObject({ ok: false })
  })
})

describe("the document's read of a row's server (`row-fetch`)", () => {
  const read = { type: 'row-fetch', id: 4, serving: 1, path: '/ipfs/bafy?format=raw' }

  it('names the call it is made inside and a path from the root, to read, with a few headers', () => {
    expect(parseFromIntegration(read)).toEqual({ ok: true, message: read })
    expect(parseFromIntegration({ ...read, method: 'HEAD', headers: { accept: '*/*' } })).toMatchObject({ ok: true, message: { method: 'HEAD', headers: { accept: '*/*' } } })
  })

  it('is refused when it names an address, a fragment or a space, a method that writes, an origin of its own, or too much', () => {
    const refused: unknown[] = [
      { ...read, path: 'https://evil.example/x' }, { ...read, path: '/a b' }, { ...read, path: '/a#b' }, { ...read, path: '' },
      { ...read, path: `/${'a'.repeat(ROW_FETCH.pathChars)}` }, { ...read, method: 'POST' }, { ...read, origin: 'https://evil.example' }, { ...read, serving: undefined },
      { ...read, headers: Object.fromEntries(Array.from({ length: ROW_FETCH.headers + 1 }, (_, index) => [`h${String(index)}`, 'v'])) }, { ...read, headers: { accept: 5 } }, { ...read, headers: ['accept', '*/*'] }
    ]
    for (const message of refused) expect(parseFromIntegration(message), JSON.stringify(message)).toMatchObject({ ok: false })
  })
})

describe("the browser's answer to a read (`row-fetched`)", () => {
  const answer = { type: 'row-fetched', id: 4, ok: true, status: 200, statusText: 'OK', headers: [['etag', '"a"']], body: new Uint8Array([1]) }

  it('is a status, its words, a few header pairs and bytes, or a code', () => {
    expect(parseToIntegration(answer)).toMatchObject({ ok: true, message: { status: 200, headers: [['etag', '"a"']], body: new Uint8Array([1]) } })
    expect(parseToIntegration({ type: 'row-fetched', id: 4, ok: false, code: 'denied' })).toEqual({ ok: true, message: { type: 'row-fetched', id: 4, ok: false, code: 'denied' } })
  })

  it('is refused when it is not that: a status outside 200 to 599, a body that is not bytes, a header that is not a pair, a failure that carries a body', () => {
    const refused: unknown[] = [
      { ...answer, status: 199 }, { ...answer, status: 600 }, { ...answer, status: 200.5 }, { ...answer, body: 'text' }, { ...answer, body: [1] }, { ...answer, headers: [['etag']] }, { ...answer, headers: 'etag' },
      { ...answer, body: new Uint8Array(ROW_FETCH.bodyBytes + 1) }, { ...answer, extra: 1 }, { type: 'row-fetched', id: 4, ok: false, code: 'denied', body: new Uint8Array(1) }
    ]
    for (const message of refused) expect(parseToIntegration(message), JSON.stringify(message).slice(0, 80)).toMatchObject({ ok: false })
  })
})
