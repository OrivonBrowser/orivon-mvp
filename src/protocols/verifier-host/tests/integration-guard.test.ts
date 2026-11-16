// The host's own lookups and requests, and the names on the integration path: a name the paths main sent put there reaches neither the host's
// resolver nor the one for what runs outside the tunnel, and reaches the host's `net` fetch only while its road is carried by a front that decides
// the name; each follows the table and the road as main changes them.

import { describe, expect, it, vi } from 'vitest'
import { INTEGRATION_HOST_NOT_LOOKED_UP } from '../../integration-path-host.js'
import { guardHostFetch, guardHostResolvers } from '../integration-guard.js'
import { createLiveNamePaths } from '../live-name-paths.js'
import { createRequestsRoad } from '../requests-road.js'

const PATHS = { integration: ['orv', 'orivon'], engine: ['com'], other: 'engine', found: [] } as const
const WITH_FOUND = { integration: ['orv', 'orivon'], engine: ['com', 'tunnelled'], other: 'engine', found: ['tunnelled'] } as const

function rig (paths = createLiveNamePaths(PATHS)) {
  const own = vi.fn(async (name: string) => [`own:${name}`])
  const outside = vi.fn(async (name: string) => [`outside:${name}`])
  return { own, outside, paths, ...guardHostResolvers(paths, { own, outside }) }
}

describe('the host\'s resolvers', () => {
  it('reject a name on the integration path before either resolver is called, in every spelling', async () => {
    const { resolveHost, resolveOutside, own, outside } = rig()
    for (const name of ['shop.orv', 'Shop.ORV', 'shop.orv.', 'x.orivon']) {
      await expect(resolveHost(name), name).rejects.toThrow(INTEGRATION_HOST_NOT_LOOKED_UP)
      await expect(resolveOutside(name), name).rejects.toThrow(INTEGRATION_HOST_NOT_LOOKED_UP)
    }
    expect(own).not.toHaveBeenCalled()
    expect(outside).not.toHaveBeenCalled()
  })

  it('pass every other name to the resolver they guard, and no other', async () => {
    const { resolveHost, resolveOutside, own, outside } = rig()
    expect(await resolveHost('example.com')).toEqual(['own:example.com'])
    expect(await resolveOutside('example.com')).toEqual(['outside:example.com'])
    expect(own).toHaveBeenCalledOnce()
    expect(outside).toHaveBeenCalledOnce()
  })

  it('follow the paths main sends while the host runs', async () => {
    const { resolveHost, paths } = rig()
    await expect(resolveHost('example.org')).resolves.toEqual(['own:example.org'])
    paths.set({ integration: ['orv', 'orivon'], engine: [], other: 'integration', found: [] })
    await expect(resolveHost('example.org')).rejects.toThrow(INTEGRATION_HOST_NOT_LOOKED_UP)
    paths.set({ integration: ['orivon'], engine: [], other: 'engine', found: [] })
    await expect(resolveHost('shop.orv')).resolves.toEqual(['own:shop.orv'])
  })

  it('treat every name as the engine\'s while no paths were sent, and keep the ones held when a bad message arrives', async () => {
    const empty = rig(createLiveNamePaths(undefined))
    await expect(empty.resolveHost('shop.orv')).resolves.toEqual(['own:shop.orv'])
    const { resolveHost, paths } = rig()
    paths.set({ integration: 'not a list' })
    await expect(resolveHost('shop.orv')).rejects.toThrow(INTEGRATION_HOST_NOT_LOOKED_UP)
  })
})

describe('the host\'s resolvers and a domain found for a proxy', () => {
  it('reject a name under a found domain before either resolver is called, in every spelling, whatever the domain\'s state and path', async () => {
    const { resolveHost, resolveOutside, own, outside, paths } = rig(createLiveNamePaths(WITH_FOUND))
    for (const name of ['shop.tunnelled', 'Shop.TUNNELLED', 'shop.tunnelled.', 'a.b.tunnelled', 'shop.tunnelled\u3002']) {
      await expect(resolveHost(name), name).rejects.toThrow(/under \.tunnelled, a domain found for a proxy/)
      await expect(resolveOutside(name), name).rejects.toThrow(/opens only through the proxy it was found for/)
    }
    // Switched off, the domain is on the integration path; the words are still the found domain's.
    paths.set({ integration: ['orv', 'orivon', 'tunnelled'], engine: ['com'], other: 'engine', found: ['tunnelled'] })
    await expect(resolveHost('shop.tunnelled')).rejects.toThrow(/a domain found for a proxy/)
    expect(own).not.toHaveBeenCalled()
    expect(outside).not.toHaveBeenCalled()
  })

  it('pass a name under no found domain, a name that only ends like one, and the domain\'s own bare label', async () => {
    const { resolveHost } = rig(createLiveNamePaths(WITH_FOUND))
    await expect(resolveHost('shop.tunnelled.example')).resolves.toEqual(['own:shop.tunnelled.example'])
    await expect(resolveHost('nottunnelled')).resolves.toEqual(['own:nottunnelled'])
    await expect(resolveHost('tunnelled')).resolves.toEqual(['own:tunnelled'])
  })

  it('follow the found domains main sends, and keep the ones held when a message leaves them out', async () => {
    const { resolveHost, paths } = rig()
    await expect(resolveHost('shop.alt')).resolves.toEqual(['own:shop.alt'])
    paths.set({ integration: ['orivon'], engine: ['alt'], other: 'engine', found: ['alt'] })
    await expect(resolveHost('shop.alt')).rejects.toThrow(/a domain found for a proxy/)
    paths.set({ integration: ['orivon'], engine: [], other: 'engine' })
    await expect(resolveHost('shop.alt')).rejects.toThrow(/a domain found for a proxy/)
    paths.set({ integration: ['orivon'], engine: [], other: 'engine', found: [] })
    await expect(resolveHost('shop.alt')).resolves.toEqual(['own:shop.alt'])
  })
})

describe('the host\'s fetch', () => {
  function fetchRig (carried = false, paths = createLiveNamePaths(PATHS)) {
    const reached: string[] = []
    const inits: Array<RequestInit | undefined> = []
    const fetch = vi.fn(async (url: string, init?: RequestInit) => { reached.push(url); inits.push(init); return new Response('answered') })
    const road = createRequestsRoad(carried)
    return { reached, inits, fetch, paths, road, guarded: guardHostFetch(paths, road, fetch) }
  }
  const SPELLINGS = ['https://shop.orv/', 'https://Shop.ORV/x?y=1', 'https://shop.orv./', 'http://x.orivon:8080/', 'https://shop.orv\u3002/', 'https://user@shop.orv/']

  it('rejects a URL whose host is on the integration path before anything is sent, in every spelling of the host, while its road is not carried', async () => {
    const { guarded, fetch } = fetchRig()
    for (const url of SPELLINGS) await expect(guarded(url), url).rejects.toThrow(INTEGRATION_HOST_NOT_LOOKED_UP)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('sends such a URL, with its init, while its road is carried by a front that decides the name, and still rejects the spelling with a full stop at the end or an empty label', async () => {
    const { guarded, reached, inits } = fetchRig(true)
    const signal = AbortSignal.timeout(1000)
    await expect((await guarded('https://shop.orv/', { method: 'POST', signal })).text()).resolves.toBe('answered')
    await guarded('https://Shop.ORV/x?y=1')
    await guarded('http://x.orivon:8080/')
    expect(reached).toEqual(['https://shop.orv/', 'https://Shop.ORV/x?y=1', 'http://x.orivon:8080/'])
    expect(inits[0]).toMatchObject({ method: 'POST', signal })
    for (const url of ['https://shop.orv./', 'https://shop.orv\u3002/', 'https://a..orv/']) await expect(guarded(url), url).rejects.toThrow(INTEGRATION_HOST_NOT_LOOKED_UP)
    expect(reached).toHaveLength(3)
  })

  it('passes every other URL, with its init, to the fetch it guards, whatever its road', async () => {
    for (const carried of [false, true]) {
      const { guarded, reached, inits } = fetchRig(carried)
      const signal = AbortSignal.timeout(1000)
      await expect((await guarded('https://example.com/a', { method: 'POST', signal })).text()).resolves.toBe('answered')
      await guarded('http://127.0.0.1:5001/api/v0/id')
      await guarded('https://[::1]/')
      expect(reached).toEqual(['https://example.com/a', 'http://127.0.0.1:5001/api/v0/id', 'https://[::1]/'])
      expect(inits[0]).toMatchObject({ method: 'POST', signal })
    }
  })

  it('follows the road and the paths main sends while the host runs, and lets everything through until main has sent the paths', async () => {
    const { guarded, paths, road } = fetchRig()
    await expect(guarded('https://example.org/')).resolves.toBeInstanceOf(Response)
    paths.set({ integration: ['orv', 'orivon'], engine: [], other: 'integration', found: [] })
    await expect(guarded('https://example.org/')).rejects.toThrow(INTEGRATION_HOST_NOT_LOOKED_UP)
    road.set(true)
    await expect(guarded('https://example.org/')).resolves.toBeInstanceOf(Response)
    road.set(false)
    await expect(guarded('https://example.org/')).rejects.toThrow(INTEGRATION_HOST_NOT_LOOKED_UP)
    await expect(fetchRig(false, createLiveNamePaths(undefined)).guarded('https://shop.orv/')).resolves.toBeInstanceOf(Response)
  })

  it('rejects a URL whose host is under a found domain before anything is sent, whatever the road, so the setting that carries the host\'s requests is never asked for it', async () => {
    for (const carried of [false, true]) {
      const { guarded, fetch } = fetchRig(carried, createLiveNamePaths(WITH_FOUND))
      for (const url of ['https://shop.tunnelled/', 'http://Shop.TUNNELLED:8080/x', 'https://shop.tunnelled./', 'https://user@a.b.tunnelled/']) await expect(guarded(url), url).rejects.toThrow(/under \.tunnelled, a domain found for a proxy/)
      expect(fetch).not.toHaveBeenCalled()
      await expect(guarded('https://example.com/')).resolves.toBeInstanceOf(Response)
    }
  })
})
