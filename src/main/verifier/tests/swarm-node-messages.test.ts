import { describe, expect, it } from 'vitest'
import { MAX_FAILURE_MESSAGE, failure } from '../../../protocols/local-node/protocol.js'
import { isFromHost, isFromNode } from '../host-messages.js'

describe('isFromNode, for a failure message', () => {
  it('accepts one of the longest length the node sends, and refuses a longer one', () => {
    expect(isFromNode({ type: 'failed', stage: 'run', message: 'x'.repeat(MAX_FAILURE_MESSAGE) })).toBe(true)
    expect(isFromNode({ type: 'failed', stage: 'run', message: 'x'.repeat(MAX_FAILURE_MESSAGE + 1) })).toBe(false)
  })

  it('accepts the port stage', () => {
    expect(isFromNode({ type: 'failed', stage: 'port', message: 'its API port 1 is taken by another program' })).toBe(true)
  })
})

describe('isFromNode', () => {
  it.each([
    { type: 'listening' }, { type: 'peers', count: 0 }, { type: 'peers', count: 120 }, { type: 'ready', peers: 8 },
    { type: 'failed', stage: 'artifact', message: 'x' }, { type: 'failed', stage: 'compile', message: '' }, { type: 'failed', stage: 'start', message: 'x' }, { type: 'failed', stage: 'run', message: 'x' }
  ])('accepts %j', (message) => {
    expect(isFromNode(message)).toBe(true)
  })

  it.each([
    null, undefined, 'ready', 7, [], {}, { type: 'unknown' }, { type: 'peers' }, { type: 'peers', count: -1 }, { type: 'peers', count: 1.5 }, { type: 'peers', count: '3' },
    { type: 'ready' }, { type: 'ready', peers: Number.NaN }, { type: 'failed' }, { type: 'failed', stage: 'elsewhere', message: 'x' }, { type: 'failed', stage: 'run' }, { type: 'failed', stage: 'run', message: 5 },
    { type: 'reply', id: 1, ok: true, value: 1 }, { type: 'node-wanted', node: 'swarm-node' }
  ])('refuses %j', (message) => {
    expect(isFromNode(message)).toBe(false)
  })
})

describe('isFromNode, for a call of the chain', () => {
  it('accepts one that names a function and carries a few arguments', () => {
    expect(isFromNode({ type: 'chain-call', id: 4, fn: 'getLogs', args: [{ fromBlock: '0x1' }] })).toBe(true)
    expect(isFromNode({ type: 'chain-call', id: 0, fn: 'chainId', args: [] })).toBe(true)
  })

  it.each([
    { type: 'chain-call', id: -1, fn: 'chainId', args: [] }, { type: 'chain-call', id: 1.5, fn: 'chainId', args: [] }, { type: 'chain-call', fn: 'chainId', args: [] },
    { type: 'chain-call', id: 1, fn: 7, args: [] }, { type: 'chain-call', id: 1, args: [] }, { type: 'chain-call', id: 1, fn: 'x'.repeat(41), args: [] },
    { type: 'chain-call', id: 1, fn: 'chainId' }, { type: 'chain-call', id: 1, fn: 'chainId', args: 'none' }, { type: 'chain-call', id: 1, fn: 'chainId', args: [1, 2, 3, 4, 5] },
    { type: 'chain-reply', id: 1, ok: true, value: 1 }
  ])('refuses %j', (message) => {
    expect(isFromNode(message)).toBe(false)
  })
})

describe('failure', () => {
  it('cuts a text to what main accepts, keeping a short one as it is', () => {
    expect(isFromNode(failure('run', 'y'.repeat(100_000)))).toBe(true)
    expect(failure('run', 'short')).toEqual({ type: 'failed', stage: 'run', message: 'short' })
  })
})

describe('the verifier host and a local node', () => {
  it('says nothing of a node: a message that asks for one, or counts what was read from one, is an unknown kind', () => {
    expect(isFromHost({ type: 'node-wanted', node: 'swarm-node' })).toBe(false)
    expect(isFromHost({ type: 'node-wanted', node: 'ipfs-node' })).toBe(false)
    expect(isFromHost({ type: 'node-traffic', node: 'ipfs-node', active: 1, bytes: 10 })).toBe(false)
    expect(isFromNode({ type: 'node-wanted', node: 'swarm-node' })).toBe(false)
  })
})
