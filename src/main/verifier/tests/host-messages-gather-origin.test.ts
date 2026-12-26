// The origin of the page that a `gather-call` may name, on a mount alone, and the tunnel of its profile, on every call: main makes the stamp the source is handed from them, so nothing but a website's own origin and a tunnel the browser has is taken.
import { describe, expect, it } from 'vitest'
import { isFromHost } from '../host-messages.js'

describe('isFromHost gather-call origin', () => {
  const KEY = 'k'.repeat(43)
  const ask = (call: Record<string, unknown>, over: Record<string, unknown> = {}): Record<string, unknown> =>
    ({ type: 'gather-call', id: 4, row: 'https://source.example#arw', onBehalfOf: 'load of bisq.eth', partition: KEY, deadlineMs: 5_000, call, ...over })
  const mount = { fn: 'mount', recordType: 'arw', value: 'A'.repeat(43), partition: KEY }
  const read = { fn: 'read', value: 'A'.repeat(43), mountId: 'm1', path: '/index.html', offset: 0, length: 1024 }

  it('accepts a website\'s own origin and a tunnel the browser has, on a mount', () => {
    expect(isFromHost(ask(mount))).toBe(true)
    expect(isFromHost(ask(mount, { origin: 'https://hash.bzz.orivon' }))).toBe(true)
    expect(isFromHost(ask(mount, { origin: 'http://localhost:8080', route: 'nym' }))).toBe(true)
  })

  it('refuses what is not a website\'s own origin, and a tunnel the browser does not have', () => {
    for (const forged of ['https://a.example/path', 'https://a.example#frag', 'a.example', '', 7, null, {}, `https://${'a'.repeat(300)}.example`, 'code:app.example']) expect(isFromHost(ask(mount, { origin: forged })), String(forged)).toBe(false)
    for (const forged of ['direct', 'wireguard', '', 7, null]) expect(isFromHost(ask(mount, { origin: 'https://a.example', route: forged })), String(forged)).toBe(false)
  })

  it('accepts a load with no profile space on a mount that names no origin, and refuses it anywhere else or in any other form', () => {
    expect(isFromHost(ask(mount, { unspaced: true }))).toBe(true)
    expect(isFromHost(ask(mount, { unspaced: true, origin: 'https://a.example' }))).toBe(false)
    for (const forged of [false, 1, 'true', null, {}]) expect(isFromHost(ask(mount, { unspaced: forged })), String(forged)).toBe(false)
    for (const call of [read, { fn: 'report', mountId: 'm1' }]) expect(isFromHost(ask(call, { unspaced: true }))).toBe(false)
  })

  it('refuses an origin on a call that is not a mount, and accepts the tunnel on every call', () => {
    for (const call of [read, { fn: 'report', mountId: 'm1' }]) {
      expect(isFromHost(ask(call, { origin: 'https://a.example' }))).toBe(false)
      expect(isFromHost(ask(call, { route: 'nym' }))).toBe(true)
      expect(isFromHost(ask(call, { route: 'direct' }))).toBe(false)
    }
  })
})
