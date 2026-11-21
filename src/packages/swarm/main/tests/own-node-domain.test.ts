import { describe, expect, it, vi } from 'vitest'
import { swarmOwnNodeDomain } from '../own-node-domain.js'
import type { OwnNode } from '../../../../main/swarm-publish/own-node/service.js'

const VIEW = { chosen: 'builtin', named: false }
const caller = { page: 'package-gui', contents: {} } as never

function service (): { node: OwnNode, calls: unknown[][] } {
  const calls: unknown[][] = []
  const node = {
    view: vi.fn(async () => { calls.push(['view']); return VIEW }),
    check: vi.fn(async (input: unknown) => { calls.push(['check', input]); return { ok: true, words: 'w', view: VIEW } }),
    choose: vi.fn(async (which: unknown) => { calls.push(['choose', which]); return { ok: true, words: 'w', view: VIEW } }),
    forget: vi.fn(async () => { calls.push(['forget']); return { ok: true, words: 'w', view: VIEW } })
  } as unknown as OwnNode
  return { node, calls }
}

describe('the swarmOwnNode domain', () => {
  it('is for the package page of the browser\'s own Swarm package, and for no other page', () => {
    expect(swarmOwnNodeDomain({ node: () => undefined, isPrivate: false }).pages).toEqual(['package-gui'])
  })

  it('passes a view, a check, a choice and a forgetting to the service', async () => {
    const { node, calls } = service()
    const domain = swarmOwnNodeDomain({ node: () => node, isPrivate: false })
    expect(await domain.handle({ type: 'view' }, caller)).toEqual(VIEW)
    await domain.handle({ type: 'check', url: 'http://192.168.1.20:1633', token: 'abc', extra: 'ignored' }, caller)
    await domain.handle({ type: 'choose', node: 'own' }, caller)
    await domain.handle({ type: 'forget' }, caller)
    expect(calls).toEqual([['view'], ['check', { url: 'http://192.168.1.20:1633', token: 'abc' }], ['choose', 'own'], ['forget']])
  })

  it.each([undefined, null, 5, 'view', {}, { type: 'other' }, { type: 'choose' }, { type: 'choose', node: 'third' }, { type: 'choose', node: 1 }])('refuses %j as no command', async (command) => {
    const { node, calls } = service()
    expect(await swarmOwnNodeDomain({ node: () => node, isPrivate: false }).handle(command, caller)).toBeUndefined()
    expect(calls).toEqual([])
  })

  it('has nothing to give a private window, which would show that this computer names a node', async () => {
    const { node, calls } = service()
    const domain = swarmOwnNodeDomain({ node: () => node, isPrivate: true })
    for (const command of [{ type: 'view' }, { type: 'check', url: 'http://192.168.1.20:1633' }, { type: 'choose', node: 'own' }, { type: 'forget' }]) {
      expect(await domain.handle(command, caller)).toEqual({ unavailable: 'private' })
    }
    expect(calls).toEqual([])
  })

  it('says it is starting before the publisher is installed', async () => {
    expect(await swarmOwnNodeDomain({ node: () => undefined, isPrivate: false }).handle({ type: 'view' }, caller)).toEqual({ unavailable: 'starting' })
  })
})
