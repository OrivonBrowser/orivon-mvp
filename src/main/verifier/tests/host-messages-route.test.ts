// A name resolver's `code-call` may name the tunnel of the website it serves, so main serves the call and every call inside it as it serves that website;
// a call over the Ethereum read-only code is refused whole, with a tunnel or without.

import { describe, expect, it } from 'vitest'
import { isFromHost } from '../host-messages.js'

describe('isFromHost code-call, for the tunnel a name resolver\'s call serves', () => {
  const asked = { type: 'code-call', id: 4, code: 'NAMES_0_1', fn: 'resolve', args: ['site.fixturens'], deadlineMs: 5_000, onBehalfOf: 'load of site.fixturens', provider: 'r1a2b3c' }

  it.each(['nym', 'socks5', 'integration'])('accepts a call that serves a website in the %s tunnel', (route) => {
    expect(isFromHost({ ...asked, route })).toBe(true)
  })

  it('accepts a call with no tunnel, as it always was', () => {
    expect(isFromHost(asked)).toBe(true)
    expect(isFromHost({ ...asked, route: undefined })).toBe(true)
  })

  it.each([
    ['another word', 'tor'],
    ['the direct route, which a call names by leaving the tunnel out', 'direct'],
    ['a word in another case', 'Nym'],
    ['a number', 1],
    ['null', null],
    ['an object', { kind: 'nym' }]
  ])('refuses a tunnel that is %s', (_what, route) => {
    expect(isFromHost({ ...asked, route })).toBe(false)
  })

  it('refuses a call over the Ethereum read-only code, with a tunnel or without: only a name resolver\'s call is a call that serves a website', () => {
    const node = { type: 'code-call', id: 3, code: 'ETH_NET_0_1_READONLY', fn: 'getBlock', args: ['latest'], deadlineMs: 20_000, onBehalfOf: 'load of bisq.eth', provider: 'a1b2c3' }
    expect(isFromHost(node)).toBe(false)
    expect(isFromHost({ ...node, route: 'nym' })).toBe(false)
  })
})
