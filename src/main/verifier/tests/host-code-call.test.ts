import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isAnsweredBy, isFromHost } from '../host-messages.js'
import { MAX_NAMES_CALL_MS } from '../../../protocols/verifier-host/protocol.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const call = { type: 'code-call', id: 1, code: 'NAMES_0_1', fn: 'resolve', args: ['vitalik.eth'], deadlineMs: 20_000, onBehalfOf: 'load of vitalik.eth', provider: 'a1b2c3' }

describe('isFromHost code-call', () => {
  it('accepts a resolve of one name', () => {
    expect(isFromHost(call)).toBe(true)
  })

  it.each([
    ['a read of the latest block over the Ethereum read-only code, which the host may not ask', { code: 'ETH_NET_0_1_READONLY', fn: 'getBlock', args: ['latest'] }],
    ['a call with a transaction and options over the Ethereum read-only code', { code: 'ETH_NET_0_1_READONLY', fn: 'call', args: [{ to: '0x0000000000000000000000000000000000000001', data: new Uint8Array([1, 2]) }, '0x10', { ccipRead: true }] }],
    ['no arguments over the Ethereum read-only code', { code: 'ETH_NET_0_1_READONLY', fn: 'chainId', args: [] }],
    ['another code', { code: 'ETH_NET_0_1' }],
    ['a code that sends', { code: 'ETH_NET_0_1_BROADCAST' }],
    ['a function name that is not a name', { fn: 'get Block' }],
    ['an empty function name', { fn: '' }],
    ['arguments that are not a list', { args: 'latest' }],
    ['more than eight arguments', { args: [1, 2, 3, 4, 5, 6, 7, 8, 9] }],
    ['an argument that is a class instance', { args: [new Date()] }],
    ['an argument with a function in it', { args: [{ run: () => 1 }] }],
    ['bytes past the size of a transaction', { args: [{ data: new Uint8Array(128 * 1024 + 1) }] }],
    ['a string past the bound', { args: ['x'.repeat(4097)] }],
    ['a value nested past the bound', { args: [[[[[[[[1]]]]]]]] }],
    ['no deadline', { deadlineMs: undefined }],
    ['a deadline of zero', { deadlineMs: 0 }],
    ['a fractional deadline', { deadlineMs: 1.5 }],
    ['a deadline past a minute', { deadlineMs: 60_001 }],
    ['a party that is not a load', { onBehalfOf: 'the browser' }],
    ['a provider named by a long id', { provider: 'https://example.org#node' }],
    ['a provider named in capitals', { provider: 'ABC' }],
    ['a provider named with nothing', { provider: '' }],
    ['an id that is negative', { id: -1 }]
  ])('refuses %s', (_what, change) => {
    expect(isFromHost({ ...call, ...change })).toBe(false)
  })

  it('accepts the cancel of a call, and refuses one without an id', () => {
    expect(isFromHost({ type: 'code-cancel', id: 4 })).toBe(true)
    expect(isFromHost({ type: 'code-cancel' })).toBe(false)
  })
})

describe('isFromHost code-call to an installed name resolver', () => {
  const asked = { type: 'code-call', id: 4, code: 'NAMES_0_1', fn: 'resolve', args: ['site.fixturens'], deadlineMs: 20_000, onBehalfOf: 'load of site.fixturens', provider: 'r1a2b3c' }

  it('accepts a call of resolve for one name by the handle of a resolver, within the longest a resolver may be waited on', () => {
    expect(isFromHost(asked)).toBe(true)
    expect(isFromHost({ ...asked, deadlineMs: MAX_NAMES_CALL_MS })).toBe(true)
  })

  it.each([
    ['a deadline past the longest a resolver may be waited on', { deadlineMs: MAX_NAMES_CALL_MS + 1 }],
    ['a deadline of nothing', { deadlineMs: 0 }],
    ['a deadline that is not whole', { deadlineMs: 1500.5 }],
    ['a deadline that is not a number', { deadlineMs: '5000' }],
    ['a function other than resolve', { fn: 'ownerOf' }],
    ['no name', { args: [] }],
    ['more than a name', { args: ['site.fixturens', 'other.fixturens'] }],
    ['a name that is not a string', { args: [5] }],
    ['a name outside the punycode spelling', { args: ['Site.fixturens'] }],
    ['an empty name', { args: [''] }],
    ['a name past the longest a host name may be', { args: ['a'.repeat(254)] }],
    ['a party that is not a load', { onBehalfOf: 'the page at https://evil.example' }],
    ['a load of a name with a bidi override', { onBehalfOf: 'load of a\u202eb.fixturens' }],
    ['a handle with a capital', { provider: 'R1' }],
    ['a handle that is an id of a principal', { provider: 'integration:abc' }],
    ['no handle', { provider: undefined }],
    ['an id that is not a count', { id: -1 }]
  ])('refuses %s', (_what, change) => {
    expect(isFromHost({ ...asked, ...change })).toBe(false)
  })
})

describe('isAnsweredBy', () => {
  it('believes no word of a proven answer from the host, which proves nothing, the light client\'s id included', () => {
    expect(isAnsweredBy({ id: 'helios', provider: 'Helios', proven: true })).toBe(false)
    expect(isAnsweredBy({ id: 'a1b2c3', provider: 'dRPC', proven: true })).toBe(false)
    expect(isAnsweredBy({ id: 'builtin-ethereum', provider: 'Helios', proven: true })).toBe(false)
  })

  it('takes a node that proved nothing, under a name that does not pass for one of Orivon\'s own sources', () => {
    expect(isAnsweredBy({ id: 'a1b2c3', provider: 'dRPC', proven: false })).toBe(true)
    expect(isAnsweredBy({ id: 'a1b2c3', provider: 'Helios', proven: false })).toBe(false)
  })

  it('takes no node under the name of one of Orivon\'s own sources whatever id it goes by, the id the light client went by included', () => {
    expect(isAnsweredBy({ id: 'helios', provider: 'Helios', proven: false })).toBe(false)
    expect(isAnsweredBy({ id: 'helios', provider: 'Orivon', proven: false })).toBe(false)
    expect(isAnsweredBy({ id: 'helios', provider: 'dRPC', proven: false })).toBe(true)
  })
})

describe('isFromHost source-held for an unproven node', () => {
  const held = { type: 'source-held', host: 'server.eth', row: 'https://fixture-node.example#ipfs', node: 'dRPC', navigation: true }

  it('accepts the node that said where the name points, and refuses one that cannot be shown', () => {
    expect(isFromHost(held)).toBe(true)
    expect(isFromHost({ ...held, node: '' })).toBe(false)
    expect(isFromHost({ ...held, node: 'n'.repeat(65) })).toBe(false)
    expect(isFromHost({ ...held, node: 'd‮RPC' })).toBe(false)
    expect(isFromHost({ ...held, node: 5 })).toBe(false)
  })
})
