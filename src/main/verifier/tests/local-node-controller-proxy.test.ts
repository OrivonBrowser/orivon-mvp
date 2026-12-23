// A local node on a computer whose system has a proxy: how it starts, what it is told of each connection, and what a proxy
// that comes, goes or moves does to it.

import { describe, expect, it, vi } from 'vitest'
import type { LocalNodeConfig, SystemWay } from '../../../protocols/local-node/protocol.js'
import { SWARM_NODE_IDENTITY } from '../../../protocols/swarm-node/protocol.js'
import { signInReason } from '../local-node-controller.js'
import { harness, settle } from './local-node-controller.test-helpers.js'
import type { FakeNode, Harness } from './local-node-controller.test-helpers.js'

describe('a node while the system has a proxy', () => {
  const PROXY: SystemWay = { kind: 'proxies', proxies: [{ scheme: 'http', host: 'proxy.test', port: 3128 }] }
  const configOf = (node: FakeNode | undefined): LocalNodeConfig => (node?.sent[0] as { config: LocalNodeConfig }).config

  async function running (h: Harness): Promise<void> {
    void h.controller.ensure()
    await settle()
    h.nodes.at(-1)?.say({ type: 'ready', peers: 0 })
  }

  it.each([[true, 'there is one'], ['throws' as const, 'it cannot be told']])('starts, told to ask about each connection, when %s: %s', async (proxy, _why) => {
    const h = harness()
    h.proxy = proxy
    await running(h)
    expect(configOf(h.nodes[0]).proxied).toBe(true)
    expect(configOf(h.nodes[0]).routed).toBeUndefined()
    expect(h.controller.path()).toBe('proxy')
  })

  it('is told nothing of a proxy when the system has none', async () => {
    const h = harness()
    await running(h)
    expect(configOf(h.nodes[0]).proxied).toBeUndefined()
    expect(h.controller.path()).toBe('direct')
  })

  it('is told which way the system sends each connection it asks about', async () => {
    const h = harness()
    h.proxy = true
    h.way = PROXY
    await running(h)
    h.nodes[0]?.say({ type: 'way-ask', id: 3, host: '8.8.8.8', port: 4001 })
    await settle()
    expect(h.calls.ways).toEqual([['8.8.8.8', 4001]])
    expect(h.nodes[0]?.sent).toContainEqual({ type: 'way', id: 3, way: PROXY })
  })

  it('asks again when the proxy moved while the system was answering, so an old answer is never followed', async () => {
    const answers: Array<(way: SystemWay) => void> = []
    let moved: () => void = () => {}
    const h = harness(undefined, undefined, { proxy: { applies: async () => true, wayTo: async () => await new Promise<SystemWay>((resolve) => { answers.push(resolve) }), onMoved: (listener) => { moved = listener; return () => {} } } })
    await running(h)
    h.nodes[0]?.say({ type: 'way-ask', id: 5, host: '8.8.8.8', port: 4001 })
    await settle()
    moved()
    answers[0]?.({ kind: 'direct' })
    await settle()
    expect(h.nodes[0]?.sent.filter((message) => (message as { type: string }).type === 'way')).toEqual([])
    answers[1]?.(PROXY)
    await settle()
    expect(h.nodes[0]?.sent).toContainEqual({ type: 'way', id: 5, way: PROXY })
  })

  it('refuses the ask of a node that was started direct, without asking the system', async () => {
    const h = harness()
    await running(h)
    h.nodes[0]?.say({ type: 'way-ask', id: 1, host: '8.8.8.8', port: 4001 })
    await settle()
    expect(h.calls.ways).toEqual([])
    expect(h.nodes[0]?.sent).toContainEqual({ type: 'way', id: 1, way: { kind: 'refused' } })
  })

  it('stops a node that runs direct when a proxy appears, and the next ask starts it on the way through it', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const h = harness()
    await running(h)
    h.proxy = true
    h.proxyMoves()
    await settle()
    expect(h.nodes[0]?.killed).toBe(true)
    expect(h.controller.state()).toEqual({ state: 'off' })
    h.nodes[0]?.exit(0)
    await running(h)
    expect(configOf(h.nodes[1]).proxied).toBe(true)
    errors.mockRestore()
  })

  it('leaves a node that runs direct alone when what moved is no proxy', async () => {
    const h = harness()
    await running(h)
    h.proxyMoves()
    await settle()
    expect(h.nodes[0]?.killed).toBe(false)
  })

  it('tells a node that asks about each connection to end the ones it has when the proxy moved, and keeps it', async () => {
    const h = harness()
    h.proxy = true
    await running(h)
    h.proxyMoves()
    await settle()
    expect(h.nodes[0]?.sent).toContainEqual({ type: 'route-reset' })
    expect(h.nodes[0]?.killed).toBe(false)
  })

  it('checks again when a proxy appeared between the check and the start, so a node never starts around it', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    const h = harness(undefined, undefined, { artifact: async () => { await gate; return { ok: true, directory: '/artifact' } } })
    void h.controller.ensure()
    await settle()
    h.proxy = true
    h.proxyMoves()
    release()
    await settle()
    expect(h.nodes).toHaveLength(1)
    expect(configOf(h.nodes[0]).proxied).toBe(true)
  })

  it('stops and says why when the proxy asks for a sign-in', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const h = harness()
    h.proxy = true
    await running(h)
    h.nodes[0]?.say({ type: 'proxy-sign-in' })
    expect(h.nodes[0]?.killed).toBe(true)
    expect(h.controller.state()).toEqual({ state: 'off', reason: signInReason(SWARM_NODE_IDENTITY) })
    expect(h.controller.path()).toBeUndefined()
    errors.mockRestore()
  })
})
