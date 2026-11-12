// The host's own lookups and the names on the integration path: a name the paths main sent put there reaches neither the host's resolver nor
// the one for what runs outside the tunnel, and follows the table as main changes it.

import { describe, expect, it, vi } from 'vitest'
import { INTEGRATION_HOST_NOT_LOOKED_UP } from '../../integration-path-host.js'
import { guardHostResolvers } from '../integration-guard.js'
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
