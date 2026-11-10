import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { MAX_CHAIN_ARG_BYTES, MAX_CHAIN_DATA_BYTES } from '../../../protocols/local-node/chain-limits.js'
import type { ChainResult } from '../../../protocols/local-node/protocol.js'
import { SWARM_NODE_IDENTITY } from '../../../protocols/swarm-node/protocol.js'
import type { HostProcess } from '../process-supervisor.js'
import { LocalNodeController } from '../local-node-controller.js'
import type { NodeChainAnswerer, NodeChainCall } from '../node-chain-answerer.js'

class FakeNode extends EventEmitter implements HostProcess {
  readonly sent: unknown[] = []
  postMessage (message: unknown): void { this.sent.push(message) }
  kill (): boolean { return true }
  say (message: unknown): void { this.emit('message', message) }
  exit (code = 0): void { this.emit('exit', code) }
}

function setup (withChain: boolean) {
  const nodes: FakeNode[] = []
  const answered: Array<{ call: NodeChainCall, reply: (result: ChainResult) => void }> = []
  const dropped: string[] = []
  let stops = 0
  const chain: NodeChainAnswerer = { answer: (call, reply) => { answered.push({ call, reply }) }, dropped: (fn) => { dropped.push(fn) }, stop: () => { stops += 1 }, counts: () => ({}) }
  const controller = new LocalNodeController({
    kind: SWARM_NODE_IDENTITY,
    fork: () => { const node = new FakeNode(); nodes.push(node); return node },
    artifact: async () => ({ ok: true, directory: '/artifact' }),
    files: [],
    now: () => 1_000_000,
    proxyConfigured: async () => false,
    disabled: () => undefined,
    apiPort: () => 24_242,
    dataDir: () => '/profile/swarm-node',
    componentName: 'swarm-node',
    sleep: async () => await new Promise<void>(() => {}),
    setTimer: () => {},
    ...(withChain ? { chain } : {})
  })
  return { controller, nodes, answered, dropped, stops: () => stops }
}

const settle = async (): Promise<void> => { await new Promise((resolve) => setImmediate(resolve)) }

describe('answering a node\'s calls for the chain', () => {
  it('gives the call to the answerer, and sends its outcome back with the id the node asked with', async () => {
    const t = setup(true)
    void t.controller.ensure()
    await settle()
    t.nodes[0]?.say({ type: 'chain-call', id: 5, fn: 'blockNumber', args: [] })
    expect(t.answered.map((a) => a.call)).toEqual([{ id: 5, fn: 'blockNumber', args: [] }])
    t.answered[0]?.reply({ ok: true, value: '0x10' })
    t.answered[0]?.reply({ ok: false, failure: 'timeout' })
    expect(t.nodes[0]?.sent).toContainEqual({ type: 'chain-reply', id: 5, ok: true, value: '0x10' })
  })

  it('drops a call whose arguments are over the bound before it is used: the answerer is told only its function, nothing goes back, and nothing of it is logged', async () => {
    const t = setup(true)
    void t.controller.ensure()
    await settle()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      t.nodes[0]?.say({ type: 'chain-call', id: 8, fn: 'call', args: [{ data: new Uint8Array(MAX_CHAIN_ARG_BYTES + 1) }] })
      t.nodes[0]?.say({ type: 'chain-call', id: 9, fn: 'getBalance', args: ['x'.repeat(MAX_CHAIN_ARG_BYTES + 1), 'latest'] })
      t.nodes[0]?.say({ type: 'chain-call', id: 10, fn: 'sendRawTransaction', args: [new Uint8Array(100_000), new Uint8Array(100_000)] })
      expect(t.answered).toEqual([])
      expect(t.dropped).toEqual(['call', 'getBalance', 'sendRawTransaction'])
      expect(t.nodes[0]?.sent.filter((message) => (message as { type?: string }).type === 'chain-reply')).toEqual([])
      expect(JSON.stringify(log.mock.calls)).not.toContain('xxxx')
    } finally {
      log.mockRestore()
    }
  })

  it('logs a message it drops as malformed by its type alone, so a hostile process cannot fill the log with what it posts', async () => {
    const t = setup(true)
    void t.controller.ensure()
    await settle()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      t.nodes[0]?.say({ type: 'chain-call', id: 1, fn: 'call', args: [1, 2, 3, 4, 'x'.repeat(5_000)] })
      expect(log.mock.calls).toEqual([[expect.stringContaining('dropped a malformed message') as unknown, 'chain-call']])
      expect(t.answered).toEqual([])
      expect(t.dropped).toEqual([])
    } finally {
      log.mockRestore()
    }
  })

  it('takes a call of the largest datum the standard allows, and the next call after a dropped one', async () => {
    const t = setup(true)
    void t.controller.ensure()
    await settle()
    t.nodes[0]?.say({ type: 'chain-call', id: 1, fn: 'call', args: [{ data: new Uint8Array(MAX_CHAIN_ARG_BYTES + 1) }] })
    t.nodes[0]?.say({ type: 'chain-call', id: 2, fn: 'call', args: [{ data: new Uint8Array(MAX_CHAIN_DATA_BYTES) }, 'latest'] })
    expect(t.answered.map((a) => a.call.id)).toEqual([2])
    expect(t.dropped).toEqual(['call'])
  })

  it('sends a failure as the reason it was', async () => {
    const t = setup(true)
    void t.controller.ensure()
    await settle()
    t.nodes[0]?.say({ type: 'chain-call', id: 6, fn: 'chainId', args: [] })
    t.answered[0]?.reply({ ok: false, failure: 'unavailable' })
    expect(t.nodes[0]?.sent).toContainEqual({ type: 'chain-reply', id: 6, ok: false, failure: 'unavailable' })
  })

  it('answers unavailable when it has no answerer, as a node that is not given the chain would', async () => {
    const t = setup(false)
    void t.controller.ensure()
    await settle()
    t.nodes[0]?.say({ type: 'chain-call', id: 2, fn: 'chainId', args: [] })
    expect(t.nodes[0]?.sent).toContainEqual({ type: 'chain-reply', id: 2, ok: false, failure: 'unavailable' })
  })

  it('answers only the process that asked: a successor that reuses the id never gets the answer', async () => {
    const t = setup(true)
    void t.controller.ensure()
    await settle()
    t.nodes[0]?.say({ type: 'chain-call', id: 1, fn: 'blockNumber', args: [] })
    t.controller.verifierIdle()
    t.nodes[0]?.exit(0)
    void t.controller.ensure()
    await settle()
    expect(t.nodes).toHaveLength(2)
    t.answered[0]?.reply({ ok: true, value: '0x1' })
    expect(t.nodes[1]?.sent.filter((message) => (message as { type: string }).type === 'chain-reply')).toEqual([])
  })

  it('stops the calls in flight when the node starts again, goes idle, or the controller stops', async () => {
    const t = setup(true)
    void t.controller.ensure()
    await settle()
    const afterStart = t.stops()
    expect(afterStart).toBeGreaterThan(0)
    t.controller.verifierIdle()
    expect(t.stops()).toBeGreaterThan(afterStart)
    const afterIdle = t.stops()
    t.controller.stop()
    expect(t.stops()).toBeGreaterThan(afterIdle)
  })
})
