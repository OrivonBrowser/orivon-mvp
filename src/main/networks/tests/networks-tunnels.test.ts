// The cards of installed tunnels in the Available networks popup: what each says, its switch, and that its failure is said once.
import { describe, expect, it, vi } from 'vitest'
import type { TunnelDescription } from '../../route/route-domain.js'
import { tunnelReadingsOf, tunnelsInUse } from '../../route/route-domain.js'
import { tunnelCard } from '../networks-view.js'
import { createNetworksSource } from '../networks-source.js'
import type { NetworksEnv } from '../networks-source.js'

const tor = (over: Partial<TunnelDescription> = {}): TunnelDescription => ({ key: 't-1', name: 'Tor', row: 'https://tor.example#relay', installed: true, isDefault: false, state: 'idle', connections: 0, ...over })

describe('which installed tunnels have a card', () => {
  it('are the default one and each a site is set to, never a tunnel of the build or the person\'s own address', () => {
    const all = [tor({ key: 'a', isDefault: true }), tor({ key: 'b' }), tor({ key: 'c' }), tor({ key: 'socks5', installed: false })]
    expect(tunnelsInUse(all, ['b', 'socks5']).map((tunnel) => tunnel.key)).toEqual(['a', 'b'])
  })
})

describe('the tunnels of a report', () => {
  it('are named only as the build knows them: never by a site, and never by what an installed tunnel calls itself', () => {
    const tunnels = [tor({ name: 'My site tunnel', from: 'https://secret.example', state: 'failing', strikes: 3, connections: 1 }), tor({ name: 'Carried', from: 'https://ours.example' }), tor({ key: 'socks5', name: 'Your own SOCKS5 address', installed: false, state: 'no-address' })]
    const read = tunnelReadingsOf(tunnels, (origin) => origin === 'https://ours.example')
    expect(read).toEqual([
      { id: 'installed', on: true, state: 'failing', connections: 1, strikes: 3 },
      { id: 'Carried', on: true, state: 'idle', connections: 0, strikes: 0 },
      { id: 'proxy', on: true, state: 'no-address', connections: 0, strikes: 0 }
    ])
    expect(JSON.stringify(read)).not.toMatch(/secret|My site/)
  })
})

describe('the card of an installed tunnel', () => {
  it('says what state it is in, and that sites set to it are stopped while it cannot carry them', () => {
    expect(tunnelCard(tor({ state: 'ready', connections: 3 }))).toMatchObject({ id: 't-1', name: 'Tor', status: 'Running', tone: 'ok', on: true, metrics: [{ label: 'Connections', value: '3' }] })
    expect(tunnelCard(tor())).toMatchObject({ status: 'Asleep', tone: 'idle', on: true })
    expect(tunnelCard(tor({ state: 'connecting' }))).toMatchObject({ status: 'Starting', tone: 'busy' })
    expect(tunnelCard(tor({ state: 'failing', reason: 'the tunnel\'s code failed' }))).toMatchObject({ status: 'Not running', tone: 'bad', note: expect.stringMatching(/^the tunnel's code failed\. /) as string })
    expect(tunnelCard(tor({ state: 'off' }))).toMatchObject({ status: 'Off', on: false, disabled: false, note: expect.stringContaining('not sent directly') as string })
  })

  it('has a switch that cannot move once its row is gone', () => {
    const { row: _row, ...gone } = tor({ state: 'missing' })
    expect(tunnelCard(gone)).toMatchObject({ status: 'Needs setup', on: false, disabled: true, note: expect.stringContaining('not sent directly') as string })
  })
})

describe('the popup with an installed tunnel', () => {
  const FAILING = { status: 'failing', reason: 'it stopped', since: 1, strikes: 3 } as const
  function source (tunnel: TunnelDescription) {
    const use = vi.fn(() => true)
    const nodes = vi.fn(() => true)
    const env: NetworksEnv = {
      nodes: { list: () => [], use: nodes, onChange: () => () => {} },
      settings: { get: (key) => key === 'network.route.kind' ? 't-1' : false, set: () => ({ ok: true }) as never, onChange: () => () => {} },
      nym: { state: () => ({ state: 'off' }), tunnels: () => ({ connecting: 0, ready: 0 }), processInfo: () => undefined, onChange: () => () => {} },
      installedTunnels: { list: () => [tunnel], use },
      integrations: { list: () => [{ id: tunnel.row as string, name: 'Tor', typeWords: 'tunnel', health: FAILING }], onChange: () => () => {} },
      nodesThroughTunnel: () => false,
      metrics: () => []
    }
    return { popup: createNetworksSource(env), use, nodes }
  }

  it('moves the tunnel\'s switch by its row, not a node\'s', () => {
    const { popup, use, nodes } = source(tor({ state: 'ready' }))
    expect(popup.setSwitch('t-1', false)).toBe(true)
    expect(use).toHaveBeenCalledWith(expect.objectContaining({ key: 't-1' }), false)
    expect(nodes).not.toHaveBeenCalled()
  })

  it('names an installed default on the card of the build\'s own tunnel, never the person\'s proxy', () => {
    const view = source(tor({ isDefault: true })).popup.view()
    expect(view.cards.at(-1)?.note).toContain('your tunnel is Tor, the tunnel you installed')
  })

  it('says a failing tunnel on its own card alone', () => {
    const view = source(tor({ state: 'failing', reason: 'it stopped' })).popup.view()
    expect(view.cards.map((card) => card.id)).toEqual(['t-1', 'nym'])
    expect(view.integrations).toEqual([])
    expect(view.dot).toBe('red')
  })
})
