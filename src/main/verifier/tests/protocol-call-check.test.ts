// The shapes of a `protocol-call` the verifier host may post: a host that is a separate process sends untrusted values, so each field is held to its bound.
import { describe, expect, it } from 'vitest'
import { isFromHost } from '../host-messages.js'

const call = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  type: 'protocol-call', id: 1, row: 'p0123456789ab', scheme: 'fixproto', onBehalfOf: 'load of fixproto://hello', partition: 'abcDEF_-123', deadlineMs: 5000,
  call: { fn: 'canonical', name: 'Hello' },
  ...over
})
const mount = (name = 'hello', partition = 'abcDEF_-123'): Record<string, unknown> => ({ fn: 'mount', name, partition })
const read = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ fn: 'read', name: 'hello', mountId: 'm1', path: '/a/b', query: 'x=1&y=2', offset: 0, length: 1024, ...over })

describe('a protocol-call from the verifier host', () => {
  it('is taken in the shape of each of the three calls, with or without the wish for the row\'s lines', () => {
    expect(isFromHost(call())).toBe(true)
    expect(isFromHost(call({ call: mount() }))).toBe(true)
    expect(isFromHost(call({ call: read(), progress: true }))).toBe(true)
    expect(isFromHost(call({ call: read({ path: '/', query: '', length: 0 }) }))).toBe(true)
    expect(isFromHost({ type: 'protocol-cancel', id: 4 })).toBe(true)
  })

  it('takes a read with the form list or stat, or none, and no other', () => {
    for (const form of ['list', 'stat']) expect(isFromHost(call({ call: read({ path: '/', query: '', length: 0, form }) })), form).toBe(true)
    expect(isFromHost(call({ call: read({ form: undefined }) }))).toBe(true)
    for (const forged of ['bytes', 'List', '', 7, null, {}, ['list']]) expect(isFromHost(call({ call: read({ form: forged }) })), String(forged)).toBe(false)
  })

  it('names a row by a handle, a scheme that can be a host label, and a load of that very scheme', () => {
    expect(isFromHost(call({ row: 'https://row.example#id' }))).toBe(false)
    expect(isFromHost(call({ row: 'P0123' }))).toBe(false)
    expect(isFromHost(call({ scheme: 'Fixproto' }))).toBe(false)
    expect(isFromHost(call({ scheme: 'a'.repeat(32) }))).toBe(false)
    expect(isFromHost(call({ onBehalfOf: 'load of otherproto://hello' }))).toBe(false)
    expect(isFromHost(call({ onBehalfOf: 'load of hello' }))).toBe(false)
    expect(isFromHost(call({ onBehalfOf: 'fetch for hello.eth' }))).toBe(false)
    expect(isFromHost(call({ onBehalfOf: `load of fixproto://${'a'.repeat(254)}` }))).toBe(false)
  })

  it('carries the scope of the load only as a token of the shape the shell stamps, or none', () => {
    expect(isFromHost(call({ scope: 'abcDEF_-123abcDEF_-123' }))).toBe(true)
    for (const forged of ['', 'short', 'abcDEF_-123abcDEF_-123x', 'abcDEF_-123abcDEF_-12!', 7, null, {}]) expect(isFromHost(call({ scope: forged })), String(forged)).toBe(false)
  })

  it('names the tunnel of the load as one a website can have, or none, and takes no other route for it', () => {
    for (const route of ['nym', 'socks5', 'integration']) expect(isFromHost(call({ route })), route).toBe(true)
    expect(isFromHost(call({ call: mount(), route: 'nym' }))).toBe(true)
    for (const forged of ['direct', 'Nym', 'NYM', '', 'nym ', 'tor', 7, null, true, {}, ['nym']]) expect(isFromHost(call({ route: forged })), String(forged)).toBe(false)
  })
  it('names the space by an opaque key and a deadline within the most a call may take', () => {
    expect(isFromHost(call({ partition: '' }))).toBe(false)
    expect(isFromHost(call({ partition: 'a/b' }))).toBe(false)
    expect(isFromHost(call({ partition: 'k'.repeat(65) }))).toBe(false)
    expect(isFromHost(call({ deadlineMs: 0 }))).toBe(false)
    expect(isFromHost(call({ deadlineMs: 60_001 }))).toBe(false)
    expect(isFromHost(call({ deadlineMs: 1.5 }))).toBe(false)
    expect(isFromHost(call({ id: -1 }))).toBe(false)
    expect(isFromHost(call({ progress: false }))).toBe(false)
  })

  it('holds canonical to a name as written, mount to a name that can be a label in the space the message names, and read to the bounds of the contract', () => {
    expect(isFromHost(call({ call: { fn: 'canonical', name: '0xAbC:1' } }))).toBe(true)
    expect(isFromHost(call({ call: { fn: 'canonical', name: '' } }))).toBe(false)
    expect(isFromHost(call({ call: { fn: 'canonical', name: 'a b' } }))).toBe(false)
    expect(isFromHost(call({ call: { fn: 'canonical', name: 'a'.repeat(254) } }))).toBe(false)
    expect(isFromHost(call({ call: mount('Hello') }))).toBe(false)
    expect(isFromHost(call({ call: mount('hello', 'other-space') }))).toBe(false)
    expect(isFromHost(call({ call: read({ mountId: 'has space' }) }))).toBe(false)
    expect(isFromHost(call({ call: read({ mountId: 'm'.repeat(65) }) }))).toBe(false)
    expect(isFromHost(call({ call: read({ path: 'a' }) }))).toBe(false)
    expect(isFromHost(call({ call: read({ path: `/${'a'.repeat(1024)}` }) }))).toBe(false)
    expect(isFromHost(call({ call: read({ path: '/a b' }) }))).toBe(false)
    expect(isFromHost(call({ call: read({ query: 'a\nb' }) }))).toBe(false)
    expect(isFromHost(call({ call: read({ query: 'a'.repeat(2049) }) }))).toBe(false)
    expect(isFromHost(call({ call: read({ offset: 512 * 1024 * 1024 }) }))).toBe(true)
    expect(isFromHost(call({ call: read({ offset: 512 * 1024 * 1024 + 1 }) }))).toBe(false)
    expect(isFromHost(call({ call: read({ offset: -1 }) }))).toBe(false)
    expect(isFromHost(call({ call: read({ length: 1024 * 1024 + 1 }) }))).toBe(false)
    expect(isFromHost(call({ call: { fn: 'report', mountId: 'm1' } }))).toBe(false)
    expect(isFromHost(call({ call: 'canonical' }))).toBe(false)
  })

  it('is refused for a cancel with no id', () => {
    expect(isFromHost({ type: 'protocol-cancel' })).toBe(false)
  })
})

describe('the origin a protocol-call names', () => {
  it('is a website\'s own origin, and only on a mount: the stamp a row is handed is made from it', () => {
    expect(isFromHost(call({ call: mount(), origin: 'https://hash.bzz.orivon' }))).toBe(true)
    expect(isFromHost(call({ call: mount(), origin: 'http://localhost:8080' }))).toBe(true)
    expect(isFromHost(call({ call: mount() }))).toBe(true)
    for (const forged of ['https://a.example/path', 'https://a.example#frag', 'a.example', '', 7, null, {}, `https://${'a'.repeat(300)}.example`, 'code:app.example']) expect(isFromHost(call({ call: mount(), origin: forged })), String(forged)).toBe(false)
    expect(isFromHost(call({ call: { fn: 'canonical', name: 'Hello' }, origin: 'https://hash.bzz.orivon' }))).toBe(false)
    expect(isFromHost(call({ call: read(), origin: 'https://hash.bzz.orivon' }))).toBe(false)
    // A load with no profile space names no origin: `unspaced: true` on a mount alone.
    expect(isFromHost(call({ call: mount(), unspaced: true }))).toBe(true)
    expect(isFromHost(call({ call: mount(), unspaced: true, origin: 'https://hash.bzz.orivon' }))).toBe(false)
    for (const forged of [false, 1, 'true', null, {}]) expect(isFromHost(call({ call: mount(), unspaced: forged })), String(forged)).toBe(false)
    expect(isFromHost(call({ call: read(), unspaced: true }))).toBe(false)
    expect(isFromHost(call({ call: { fn: 'canonical', name: 'Hello' }, unspaced: true }))).toBe(false)
  })
})
