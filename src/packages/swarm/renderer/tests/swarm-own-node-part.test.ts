import { describe, expect, it, vi } from 'vitest'
import { swarmGui } from '../index.js'
import { SwarmOwnNodePart } from '../swarm-own-node-part.js'
import type { OrivonInternal } from '../../../../renderer/pages/shared/bridge.js'

const EMPTY = { chosen: 'builtin', named: false, url: undefined, shown: undefined, road: undefined, tokenKept: false, tokenLasts: false, checking: false, words: 'No node of yours is named.' }
const KEPT = { ...EMPTY, named: true, url: 'http://192.168.1.20:1633', shown: 'http://192.168.1.20:1633', road: 'local', words: 'Your node answered as a Swarm node.' }

function part (replies: unknown[]): { part: SwarmOwnNodePart, request: ReturnType<typeof vi.fn>, redraws: () => number } {
  let redraws = 0
  const request = vi.fn(async () => {
    const reply = replies.shift()
    if (reply instanceof Error) throw reply
    return reply
  })
  return { part: new SwarmOwnNodePart({ request } as unknown as OrivonInternal, () => { redraws += 1 }), request, redraws: () => redraws }
}

describe('the own-node part of the Swarm package page', () => {
  it('is registered under its name', () => {
    expect(swarmGui.parts.map((def) => def.name)).toContain('swarmOwnNode')
  })

  it('asks main for its view and keeps it', async () => {
    const { part: p, request } = part([EMPTY])
    expect(p.view).toBeNull()
    await p.load()
    expect(p.view).toEqual(EMPTY)
    expect(request).toHaveBeenCalledWith('swarmOwnNode', { type: 'view' })
  })

  it('shows the node that is kept in the box until the person types another address', async () => {
    const { part: p } = part([KEPT])
    await p.load()
    expect(p.addressShown()).toBe('http://192.168.1.20:1633')
    p.typedAddress('http://192.168.1.21:1633')
    expect(p.addressShown()).toBe('http://192.168.1.21:1633')
    p.typedAddress('')
    expect(p.addressShown()).toBe('')
  })

  it('sends the address and the token that were typed to be checked, and shows main\'s words', async () => {
    const { part: p, request, redraws } = part([EMPTY, { ok: true, words: 'Your node answered as a Swarm node.', view: KEPT }])
    await p.load()
    p.typedAddress('http://192.168.1.20:1633')
    p.typedToken('tok-9f2c7a1e5b3d')
    await p.check()
    expect(request).toHaveBeenLastCalledWith('swarmOwnNode', { type: 'check', url: 'http://192.168.1.20:1633', token: 'tok-9f2c7a1e5b3d' })
    expect(p.view).toEqual(KEPT)
    expect(redraws()).toBeGreaterThanOrEqual(2)
    expect(p.busy).toBe(false)
  })

  it('says the sentence of a kept node once: the view holds it, and the message adds nothing when it only repeats it', async () => {
    const { part: p } = part([EMPTY, { ok: true, words: KEPT.words, view: KEPT }])
    await p.load()
    await p.check()
    expect(p.view?.words).toBe('Your node answered as a Swarm node.')
    expect(p.message).toBeUndefined()
  })

  it('keeps a message that says more than the view does, and every failure', async () => {
    const { part: p } = part([KEPT, { ok: true, words: 'Your node publishes.', view: { ...KEPT, chosen: 'own' } }, { ok: false, words: KEPT.words, view: KEPT }])
    await p.load()
    await p.choose('own')
    expect(p.message).toEqual({ ok: true, words: 'Your node publishes.' })
    await p.forget()
    expect(p.message).toEqual({ ok: false, words: KEPT.words })
  })

  it('drops the token once it was kept, and keeps what was typed when the check failed so it can be fixed', async () => {
    const bad = { ok: false, words: 'Nothing answered at that address.', view: EMPTY }
    const { part: p, request } = part([bad, bad, { ok: true, words: 'ok', view: KEPT }, KEPT])
    p.typedAddress('http://192.168.1.20:1633')
    p.typedToken('tok-9f2c7a1e5b3d')
    await p.check()
    expect(p.message).toEqual({ ok: false, words: 'Nothing answered at that address.' })
    expect(p.addressShown()).toBe('http://192.168.1.20:1633')
    await p.check()
    expect(request).toHaveBeenLastCalledWith('swarmOwnNode', { type: 'check', url: 'http://192.168.1.20:1633', token: 'tok-9f2c7a1e5b3d' })
    await p.check()
    await p.check()
    expect(request).toHaveBeenLastCalledWith('swarmOwnNode', { type: 'check', url: 'http://192.168.1.20:1633', token: '' })
  })

  it('chooses a node and forgets one by asking main, and shows the view it answers', async () => {
    const { part: p, request } = part([{ ok: true, words: 'Your node publishes.', view: { ...KEPT, chosen: 'own' } }, { ok: true, words: 'No node of yours is named.', view: EMPTY }])
    await p.choose('own')
    expect(request).toHaveBeenLastCalledWith('swarmOwnNode', { type: 'choose', node: 'own' })
    expect(p.view?.chosen).toBe('own')
    await p.forget()
    expect(request).toHaveBeenLastCalledWith('swarmOwnNode', { type: 'forget' })
    expect(p.view).toEqual(EMPTY)
  })

  it('is busy while main works, and says so when main does not answer', async () => {
    const { part: p } = part([new Error('closed'), 42])
    await p.check()
    expect(p.message?.ok).toBe(false)
    expect(p.busy).toBe(false)
    await p.choose('builtin')
    expect(p.message).toEqual({ ok: false, words: expect.stringContaining('could not reach') as string })
  })

  it('hides itself in a private window, which names no node', async () => {
    const { part: p } = part([{ unavailable: 'private' }])
    await p.load()
    expect(p.isPrivate).toBe(true)
    expect(p.view).toBeNull()
  })
})
