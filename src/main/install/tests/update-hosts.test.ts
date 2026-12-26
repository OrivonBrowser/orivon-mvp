// An update stops every host of the integration before anything of the new version is written: the declaration's own and its instances on tunnels' routes.
import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { createHostPool } from '../../integration-host/host-pool.js'
import type { HostSpec } from '../../integration-host/host-pool.js'
import { forkRig } from '../../integration-host/tests/host-fakes.js'
import type { TunnelKind } from '../../route/route-state.js'
import { updateHostsOf } from '../update-hosts.js'

const ORIGIN = 'https://offer.example'
const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''
const specOf = (id: string, route?: TunnelKind): HostSpec => ({
  principal: principalOf(id), origin: ORIGIN, declarationId: id, kind: 'installed', allowedInPrivate: true, background: false, egress: true, tunnel: false,
  entryUrl: `${ORIGIN}/${id}.html`, source: { storage: undefined as never, bundleHash: 'h' }, ...(route === undefined ? {} : { route })
})

describe('the hosts an update stops', () => {
  it('are the integration\'s own and its instances on a route, and no other integration\'s', async () => {
    const pool = createHostPool({ privateSession: false, fork: forkRig().fork, clearStorage: async () => {}, setTimer: () => 0, exitWaitMs: 50 })
    for (const id of ['node', 'other']) {
      await pool.acquire(principalOf(id), () => specOf(id))
      await pool.acquire(principalOf(id), () => specOf(id, 'nym'), 'nym')
    }

    await updateHostsOf(() => ({ ...pool, refuseStarts: () => {}, allowStarts: () => {} })).sleep(principalOf('node'))

    expect(pool.adapterOf(principalOf('node'))).toBeUndefined()
    expect(pool.adapterOf(principalOf('node'), 'nym')).toBeUndefined()
    expect(pool.adapterOf(principalOf('other'), 'nym')).toBeDefined()
  })

  it('are refused new starts from the hold until it is let go', () => {
    const said: string[] = []
    const host = { sleep: async () => {}, sleepRoutes: async () => {}, end: async () => {}, refuseStarts: (who: string) => { said.push(`refuse ${who}`) }, allowStarts: (who: string) => { said.push(`allow ${who}`) } }
    const release = updateHostsOf(() => host).hold?.(principalOf('node') as never)
    expect(said).toEqual([`refuse ${principalOf('node')}`])
    release?.()
    expect(said).toEqual([`refuse ${principalOf('node')}`, `allow ${principalOf('node')}`])
  })
})
