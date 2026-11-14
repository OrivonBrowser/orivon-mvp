// The host's own lookups and requests, and the names on the integration path: a name the paths main sent put there reaches neither the host's
// resolver, the one for what runs outside the tunnel, nor the host's `net` fetch, and follows the table as main changes it.

import { describe, expect, it, vi } from 'vitest'
import { INTEGRATION_HOST_NOT_LOOKED_UP } from '../../integration-path-host.js'
import { guardHostFetch, guardHostResolvers } from '../integration-guard.js'
import { createLiveNamePaths } from '../live-name-paths.js'

const PATHS = { integration: ['orv', 'orivon'], engine: ['com'], other: 'engine' } as const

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
    paths.set({ integration: ['orv', 'orivon'], engine: [], other: 'integration' })
    await expect(resolveHost('example.org')).rejects.toThrow(INTEGRATION_HOST_NOT_LOOKED_UP)
    paths.set({ integration: ['orivon'], engine: [], other: 'engine' })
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

describe('the host\'s fetch', () => {
  function fetchRig (paths = createLiveNamePaths(PATHS)) {
    const reached: string[] = []
    const inits: Array<RequestInit | undefined> = []
    const fetch = vi.fn(async (url: string, init?: RequestInit) => { reached.push(url); inits.push(init); return new Response('answered') })
    return { reached, inits, fetch, paths, guarded: guardHostFetch(paths, fetch) }
  }

  it('rejects a URL whose host is on the integration path before anything is sent, in every spelling of the host', async () => {
    const { guarded, fetch } = fetchRig()
    for (const url of ['https://shop.orv/', 'https://Shop.ORV/x?y=1', 'https://shop.orv./', 'http://x.orivon:8080/', 'https://shop.orv\u3002/', 'https://user@shop.orv/']) {
      await expect(guarded(url), url).rejects.toThrow(INTEGRATION_HOST_NOT_LOOKED_UP)
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  it('passes every other URL, with its init, to the fetch it guards', async () => {
    const { guarded, reached, inits } = fetchRig()
    const signal = AbortSignal.timeout(1000)
    await expect((await guarded('https://example.com/a', { method: 'POST', signal })).text()).resolves.toBe('answered')
    await guarded('http://127.0.0.1:5001/api/v0/id')
    await guarded('https://[::1]/')
    expect(reached).toEqual(['https://example.com/a', 'http://127.0.0.1:5001/api/v0/id', 'https://[::1]/'])
    expect(inits[0]).toMatchObject({ method: 'POST', signal })
  })

  it('follows the paths main sends while the host runs, and lets everything through until main has sent them', async () => {
    const { guarded, paths } = fetchRig()
    await expect(guarded('https://example.org/')).resolves.toBeInstanceOf(Response)
    paths.set({ integration: ['orv', 'orivon'], engine: [], other: 'integration' })
    await expect(guarded('https://example.org/')).rejects.toThrow(INTEGRATION_HOST_NOT_LOOKED_UP)
    await expect(fetchRig(createLiveNamePaths(undefined)).guarded('https://shop.orv/')).resolves.toBeInstanceOf(Response)
  })
})
