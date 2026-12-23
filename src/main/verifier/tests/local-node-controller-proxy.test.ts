// A local node on a computer whose system has a proxy: how it starts, what it is told of each connection, and what a proxy
// that comes, goes or moves does to it.

import { describe, expect, it, vi } from 'vitest'
import type { LocalNodeConfig, SignInAnswer, SignInAsk, SystemWay } from '../../../protocols/local-node/protocol.js'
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

  it('says so when the kind of sign-in is one it cannot give', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const h = harness()
    h.proxy = true
    await running(h)
    h.nodes[0]?.say({ type: 'proxy-sign-in', unsupported: true })
    expect(h.controller.state()).toMatchObject({ state: 'off', reason: expect.stringContaining('of a kind') as string })
    errors.mockRestore()
  })
})

describe('a sign-in a node asks for', () => {
  const CORP = { scheme: 'http', host: 'proxy.corp', port: 3128 } as const
  const ASK: SignInAsk = { proxy: CORP, kind: 'basic', realm: 'corp' }
  const GIVEN: SignInAnswer = { username: 'ann', password: 'right', revision: 1 }

  /** A running node whose system names `CORP`, and the asks that reached the person's answers. */
  async function signingIn (answer: () => Promise<SignInAnswer>): Promise<{ h: Harness, asked: SignInAsk[], say: (id: number, ask: SignInAsk) => Promise<unknown[]> }> {
    const asked: SignInAsk[] = []
    let moved: () => void = () => {}
    const h = harness(undefined, undefined, { proxy: { applies: async () => true, wayTo: async () => ({ kind: 'proxies', proxies: [CORP] }), signIn: async (ask) => { asked.push(ask); return await answer() }, onMoved: (listener) => { moved = listener; return () => {} } } })
    Object.assign(h, { proxyMoves: () => { moved() } })
    void h.controller.ensure()
    await settle()
    h.nodes[0]?.say({ type: 'ready', peers: 0 })
    const say = async (id: number, ask: SignInAsk): Promise<unknown[]> => {
      h.nodes[0]?.say({ type: 'sign-in-ask', id, ask })
      await settle()
      return h.nodes[0]?.sent.filter((message) => (message as { type: string }).type === 'sign-in') ?? []
    }
    return { h, asked, say }
  }

  it('is given for the proxy the system sent it through, and for no other it may name', async () => {
    const { h, asked, say } = await signingIn(async () => GIVEN)
    expect(await say(1, ASK), 'before it was sent through any').toEqual([{ type: 'sign-in', id: 1, answer: { none: 'unanswered' } }])
    h.nodes[0]?.say({ type: 'way-ask', id: 1, host: '8.8.8.8', port: 443 })
    await settle()
    for (const proxy of [{ ...CORP, host: 'proxy.evil' }, { ...CORP, port: 3129 }, { ...CORP, scheme: 'https' as const }]) await say(2, { ...ASK, proxy })
    expect(asked).toEqual([])
    expect((await say(3, ASK)).at(-1)).toEqual({ type: 'sign-in', id: 3, answer: GIVEN })
    expect(asked).toEqual([ASK])
  })

  it('is asked for in three kinds or realms at most: a node cannot put sheet after sheet before the person', async () => {
    const { h, asked, say } = await signingIn(async () => ({ none: 'unanswered' }))
    h.nodes[0]?.say({ type: 'way-ask', id: 1, host: '8.8.8.8', port: 443 })
    await settle()
    for (let id = 1; id <= 6; id += 1) await say(id, { ...ASK, realm: `made up ${String(id)}` })
    expect(asked).toHaveLength(3)
    await say(7, { ...ASK, realm: 'made up 1' })
    expect(asked).toHaveLength(4)
  })

  it('is asked for again by a running node once the person\'s answers changed', async () => {
    const { h } = await signingIn(async () => GIVEN)
    h.controller.signInsChanged()
    expect(h.nodes[0]?.sent).toContainEqual({ type: 'sign-in-renew' })
  })

  it('is not given for the last proxy once the system\'s moved, nor to the process that follows the one that asked', async () => {
    let answer: (given: SignInAnswer) => void = () => {}
    const { h, asked, say } = await signingIn(async () => await new Promise((resolve) => { answer = resolve }))
    h.nodes[0]?.say({ type: 'way-ask', id: 1, host: '8.8.8.8', port: 443 })
    await settle()
    await say(1, ASK)
    h.proxyMoves()
    await say(2, ASK)
    expect(asked).toHaveLength(1)
    h.controller.verifierIdle()
    h.nodes[0]?.exit()
    void h.controller.ensure()
    await settle()
    answer(GIVEN)
    await settle()
    expect(JSON.stringify(h.nodes.map(({ sent }) => sent))).not.toContain('right')
  })
})
