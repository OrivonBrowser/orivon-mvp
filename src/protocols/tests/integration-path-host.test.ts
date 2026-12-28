// What a lookup that skips a session's proxy setting does for a host on the integration path: it refuses before it asks anyone, and the
// refusal reads the host the way the router does, in every spelling and from the table a process holds only the contents of.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { INTEGRATION_HOST_NOT_LOOKED_UP, isIntegrationHost, refuseIntegrationHost, withoutIntegrationHosts } from '../integration-path-host.js'
import { NAME_ROUTER, NameRouter, pathInSets } from '../name-router.js'

const PATHS = { integration: ['orv', 'eth'], engine: ['com'], other: 'engine' } as const

afterEach(() => { NAME_ROUTER.setGroups([]) })

describe('pathInSets', () => {
  it('reads a host as the router does, in every spelling', () => {
    const router = new NameRouter()
    router.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'a', state: 'on' }] }, { key: '.eth', rows: [{ kind: 'integration', id: 'a', state: 'on' }] }, { key: '.com', rows: [{ kind: 'engine', id: 'chromium', state: 'on' }] }])
    for (const host of ['shop.orv', 'Shop.ORV', 'shop.orv.', 'a..orv', 'vitalik.eth', 'example.com', 'example.org', 'localhost', '127.0.0.1', '[::1]', 'shop.orv:443', 'x.orv。', '']) {
      expect(pathInSets(PATHS, host), host).toBe(router.pathOf(host))
    }
  })

  it('sends every other name where `other` says', () => {
    expect(pathInSets({ ...PATHS, other: 'integration' }, 'example.org')).toBe('integration')
    expect(pathInSets({ ...PATHS, other: 'integration' }, 'example.com')).toBe('engine')
  })
})

describe('the refusal of a host on the integration path', () => {
  it('names a host the table puts there, and no other', () => {
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'a', state: 'on' }] }])
    expect(isIntegrationHost('shop.orv')).toBe(true)
    expect(isIntegrationHost('shop.orv.')).toBe(true)
    expect(isIntegrationHost('example.com')).toBe(false)
    expect(() => { refuseIntegrationHost('shop.orv') }).toThrow(INTEGRATION_HOST_NOT_LOOKED_UP)
    expect(() => { refuseIntegrationHost('example.com') }).not.toThrow()
  })

  it('wraps a resolver so that it rejects for such a host without calling it, and passes every other host and every argument through', async () => {
    const resolve = vi.fn(async (host: string, url?: string) => [`${host}|${url ?? ''}`])
    const guarded = withoutIntegrationHosts(resolve, (host) => host.endsWith('.orv') ? 'integration' : 'engine')
    await expect(guarded('shop.orv', 'https://shop.orv/')).rejects.toThrow(INTEGRATION_HOST_NOT_LOOKED_UP)
    expect(resolve).not.toHaveBeenCalled()
    expect(await guarded('example.com', 'https://example.com/')).toEqual(['example.com|https://example.com/'])
    expect(resolve).toHaveBeenCalledTimes(1)
  })
})
