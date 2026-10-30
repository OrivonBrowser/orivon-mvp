import { describe, expect, it } from 'vitest'
import { isAnsweredBy, isFromHost } from '../host-messages.js'

const call = { type: 'code-call', id: 1, code: 'ETH_NET_0_1_READONLY', fn: 'getBlock', args: ['latest'], deadlineMs: 20_000, onBehalfOf: 'load of vitalik.eth', provider: 'a1b2c3' }

describe('isFromHost code-call', () => {
  it.each([
    ['a read of the latest block', call],
    ['a call with a transaction and options', { ...call, fn: 'call', args: [{ to: '0x0000000000000000000000000000000000000001', data: new Uint8Array([1, 2]) }, '0x10', { ccipRead: true }] }],
    ['no arguments', { ...call, fn: 'chainId', args: [] }]
  ])('accepts %s', (_what, message) => {
    expect(isFromHost(message)).toBe(true)
  })

  it.each([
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
    ['a node named by a long id', { provider: 'https://example.org#node' }],
    ['a node named in capitals', { provider: 'ABC' }],
    ['a node named with nothing', { provider: '' }],
    ['an id that is negative', { id: -1 }]
  ])('refuses %s', (_what, change) => {
    expect(isFromHost({ ...call, ...change })).toBe(false)
  })

  it('accepts the cancel of a call, and refuses one without an id', () => {
    expect(isFromHost({ type: 'code-cancel', id: 4 })).toBe(true)
    expect(isFromHost({ type: 'code-cancel' })).toBe(false)
  })
})

describe('isAnsweredBy', () => {
  it('believes only the light client the host runs to have proved an answer', () => {
    expect(isAnsweredBy({ id: 'helios', provider: 'Helios', proven: true })).toBe(true)
    expect(isAnsweredBy({ id: 'a1b2c3', provider: 'dRPC', proven: false })).toBe(true)
    expect(isAnsweredBy({ id: 'a1b2c3', provider: 'dRPC', proven: true })).toBe(false)
    expect(isAnsweredBy({ id: 'builtin-ethereum', provider: 'Helios', proven: true })).toBe(false)
  })
})

describe('isFromHost source-held for an unproven node', () => {
  const held = { type: 'source-held', host: 'server.eth', row: 'ipfs-node', node: 'dRPC', navigation: true }

  it('accepts the node that said where the name points, and refuses one that cannot be shown', () => {
    expect(isFromHost(held)).toBe(true)
    expect(isFromHost({ ...held, node: '' })).toBe(false)
    expect(isFromHost({ ...held, node: 'n'.repeat(65) })).toBe(false)
    expect(isFromHost({ ...held, node: 'd‮RPC' })).toBe(false)
    expect(isFromHost({ ...held, node: 5 })).toBe(false)
  })
})
