import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_LOAD_ORDER, encodeLoadOrder, moveRow, setMode, withIpfsSource } from '../../../protocols/resolution/load-order.js'
import type { LocalNodeState } from '../../../protocols/local-node/protocol.js'
import type { NymState } from '../../route/nym-status.js'
import type { LightClientView } from '../../verifier/status-view.js'
import { createNetworksSource, isNetworkId, switchSetting } from '../networks-source.js'
import type { NetworksEnv, ProcessMetric } from '../networks-source.js'

interface Rig {
  readonly env: NetworksEnv
  readonly values: Record<string, unknown>
  readonly sets: Array<[string, unknown]>
  readonly emit: { setting: (key: string) => void, nodes: () => void }
  light: LightClientView
  ipfsState: LocalNodeState
  nymState: NymState
  metrics: ProcessMetric[]
  forced: boolean
}

function rig (): Rig {
  const values: Record<string, unknown> = { 'web3.lightClient': true, 'web3.loadOrder': encodeLoadOrder(DEFAULT_LOAD_ORDER), 'web3.swarmNode': true, 'network.nym.enabled': true, 'network.route.kind': 'nym' }
  const sets: Array<[string, unknown]> = []
  const settingListeners = new Set<(change: { key: string }) => void>()
  const nodeListeners = new Set<() => void>()
  const r = { light: { state: 'waiting', summary: '', checkpoint: '', about: '', endpoints: [] } as LightClientView, ipfsState: { state: 'off' } as LocalNodeState, nymState: { state: 'off' } as NymState, metrics: [] as ProcessMetric[], forced: false }
  const subscribe = (listeners: Set<() => void>) => (listener: () => void) => { const own = (): void => { listener() }; listeners.add(own); return () => { listeners.delete(own) } }
  const env: NetworksEnv = {
    now: () => 5_000_000,
    settings: {
      get: (key) => values[key] as never,
      set: (key, value) => { sets.push([key, value]); values[key] = value; return { ok: true } },
      onChange: (listener) => { settingListeners.add(listener); return () => { settingListeners.delete(listener) } }
    },
    lightClient: { view: () => r.light, forcedOff: () => r.forced, process: () => ({ pid: 11, startedAt: 4_000_000 }), onChange: subscribe(nodeListeners) },
    ipfs: { state: () => r.ipfsState, processInfo: () => ({ pid: undefined, startedAt: 4_500_000 }), onChange: subscribe(nodeListeners) },
    swarm: { state: () => ({ state: 'off' }), processInfo: () => undefined, onChange: subscribe(nodeListeners) },
    traffic: (node) => node === 'ipfs-node' ? { active: 1, bytes: 2048 } : { active: 0, bytes: 0 },
    nym: { state: () => r.nymState, tunnels: () => ({ connecting: 0, ready: 2 }), processInfo: () => undefined, onChange: subscribe(nodeListeners) },
    metrics: () => r.metrics
  }
  return Object.assign(r, { env, values, sets, emit: { setting: (key: string) => { for (const listener of settingListeners) listener({ key }) }, nodes: () => { for (const listener of nodeListeners) listener() } } })
}

describe('the view the popup is drawn from', () => {
  it('matches a process to its card by the process id, and falls back to its service name when the supervisor has none', () => {
    const r = rig()
    r.light = { ...r.light, state: 'synced', block: 5, headAt: 4_990_000 }
    r.ipfsState = { state: 'ready', peers: 0 }
    r.nymState = { state: 'idle' }
    r.metrics = [
      { pid: 11, serviceName: 'Orivon verifier', memoryKb: 40_960, cpuPercent: 1.2 },
      { pid: 22, serviceName: 'Orivon IPFS node', memoryKb: 204_800, cpuPercent: undefined },
      { pid: 33, serviceName: 'Orivon Swarm node', memoryKb: 1, cpuPercent: 0 }
    ]
    const view = createNetworksSource(r.env).view()
    expect(view.cards[0]?.metrics).toContainEqual({ label: 'Memory', value: '40 MB' })
    expect(view.cards[0]?.metrics).toContainEqual({ label: 'CPU', value: '1%' })
    expect(view.cards[1]?.metrics).toContainEqual({ label: 'Memory', value: '200 MB' })
    expect(view.cards[1]?.metrics.map((metric) => metric.label)).not.toContain('CPU')
    expect(view.cards[1]?.metrics).toContainEqual({ label: 'Data read this session', value: '2.0 KB' })
    expect(view.cards[3]?.metrics).toEqual([{ label: 'Tunnels open', value: '2' }])
  })

  it('measures nothing for the dot', () => {
    const r = rig()
    const measured = vi.fn(() => [] as ProcessMetric[])
    const source = createNetworksSource({ ...r.env, metrics: measured })
    expect(source.dot()).toBe('none')
    expect(measured).not.toHaveBeenCalled()
    source.view()
    expect(measured).toHaveBeenCalledTimes(1)
  })
})

describe('the dot on a push', () => {
  it('is read from what the last change left, not built again by every push: the nodes are asked once until one changes', () => {
    const r = rig()
    const viewed = vi.fn(() => r.light)
    const source = createNetworksSource({ ...r.env, lightClient: { ...r.env.lightClient, view: viewed } })
    expect(source.dot()).toBe('none')
    source.dot()
    source.dot()
    expect(viewed).toHaveBeenCalledTimes(1)
    r.ipfsState = { state: 'failed', reason: 'it trapped' }
    r.emit.nodes()
    expect(source.dot()).toBe('red')
    expect(viewed).toHaveBeenCalledTimes(2)
  })

  it('follows a switch moved in Settings too', () => {
    const r = rig()
    r.ipfsState = { state: 'ready', peers: 0 }
    const source = createNetworksSource(r.env)
    expect(source.dot()).toBe('green')
    r.values['web3.loadOrder'] = encodeLoadOrder(withIpfsSource(DEFAULT_LOAD_ORDER, 'gateways'))
    r.emit.setting('web3.loadOrder')
    expect(source.dot()).toBe('none')
  })
})

describe('moving a card\'s switch', () => {
  it('writes the setting Settings uses for the same thing, and the value that means the switch\'s position', () => {
    const settings = { get: () => encodeLoadOrder(DEFAULT_LOAD_ORDER) as never }
    expect(switchSetting('light-client', false, settings)).toEqual({ key: 'web3.lightClient', value: false })
    expect(switchSetting('ipfs', true, settings)).toEqual({ key: 'web3.loadOrder', value: encodeLoadOrder(withIpfsSource(DEFAULT_LOAD_ORDER, 'node')) })
    expect(switchSetting('ipfs', false, settings)).toEqual({ key: 'web3.loadOrder', value: encodeLoadOrder(withIpfsSource(DEFAULT_LOAD_ORDER, 'gateways')) })
    expect(switchSetting('swarm', false, settings)).toEqual({ key: 'web3.swarmNode', value: false })
    expect(switchSetting('nym', true, settings)).toEqual({ key: 'network.nym.enabled', value: true })
  })

  it('moves only the two IPFS rows of the order, keeping the other rows\' order and modes', () => {
    const mine = moveRow(setMode(DEFAULT_LOAD_ORDER, 'https', 'ask'), 'swarm-node', 0)
    const settings = { get: () => encodeLoadOrder(mine) as never }
    const off = switchSetting('ipfs', false, settings).value as string
    expect(off).toBe(encodeLoadOrder(withIpfsSource(mine, 'gateways')))
    expect(off.split(' ')[0]).toBe('swarm-node:on')
    expect(off).toContain('https:ask')
    expect(switchSetting('ipfs', true, { get: () => off as never }).value).toBe(encodeLoadOrder(withIpfsSource(mine, 'node')))
  })

  it('treats a stored order it cannot read as the default one', () => {
    expect(switchSetting('ipfs', false, { get: () => 'garbage' as never }).value).toBe(encodeLoadOrder(withIpfsSource(DEFAULT_LOAD_ORDER, 'gateways')))
  })

  it('reports whether the gateways row is On beside the node being the source', () => {
    const r = rig()
    const source = createNetworksSource(r.env)
    expect(source.view().cards[1]).toMatchObject({ on: true })
    r.values['web3.loadOrder'] = encodeLoadOrder(setMode(setMode(DEFAULT_LOAD_ORDER, 'ipfs-node', 'off'), 'ipfs-gateways', 'ask'))
    expect(source.view().cards[1]).toMatchObject({ on: false, note: expect.stringContaining('next IPFS row') as string })
    r.values['web3.loadOrder'] = encodeLoadOrder(withIpfsSource(DEFAULT_LOAD_ORDER, 'gateways'))
    expect(source.view().cards[1]).toMatchObject({ on: false, note: expect.stringContaining('public gateways') as string })
  })

  it('counts the node as in use while its row is Ask, so the card is on', () => {
    const r = rig()
    const source = createNetworksSource(r.env)
    r.values['web3.loadOrder'] = encodeLoadOrder(setMode(DEFAULT_LOAD_ORDER, 'ipfs-node', 'ask'))
    expect(source.view().cards[1]).toMatchObject({ on: true })
  })

  it('writes it, and the next view shows the card off', () => {
    const r = rig()
    const source = createNetworksSource(r.env)
    expect(source.setSwitch('ipfs', false)).toBe(true)
    expect(r.sets).toEqual([['web3.loadOrder', encodeLoadOrder(withIpfsSource(DEFAULT_LOAD_ORDER, 'gateways'))]])
    expect(source.view().cards[1]).toMatchObject({ on: false, status: 'Off' })
  })

  it('refuses what is not a card or not on or off, writing nothing', () => {
    const r = rig()
    const source = createNetworksSource(r.env)
    for (const [id, on] of [['nope', true], [5, true], [undefined, false], ['ipfs', 'yes'], ['ipfs', 1], ['swarm', undefined]] as const) expect(source.setSwitch(id, on)).toBe(false)
    expect(r.sets).toEqual([])
  })

  it('refuses the light client while the run forces it off, and Nym while the tunnel is the person\'s own address', () => {
    const r = rig()
    r.forced = true
    r.values['network.route.kind'] = 'socks5'
    const source = createNetworksSource(r.env)
    expect(source.setSwitch('light-client', true)).toBe(false)
    expect(source.setSwitch('nym', false)).toBe(false)
    expect(r.sets).toEqual([])
  })

  it('takes Nym as in use while the tunnel is the person\'s own address, when a site or app goes through Nym, and redraws when that changes', () => {
    const r = rig()
    r.values['network.route.kind'] = 'socks5'
    let used = false
    const routeListeners = new Set<() => void>()
    const env: NetworksEnv = { ...r.env, nym: { ...r.env.nym, usedByRoutes: () => used, onRoutesChange: (listener) => { routeListeners.add(listener); return () => { routeListeners.delete(listener) } } } }
    const source = createNetworksSource(env)
    const card = (): { note?: string, disabled?: boolean } | undefined => source.view().cards.find((one) => one.id === 'nym')
    expect(card()?.disabled).toBe(true)
    const redraw = vi.fn()
    source.onChange(redraw)
    used = true
    for (const listener of routeListeners) listener()
    expect(redraw).toHaveBeenCalled()
    expect(card()?.disabled).toBe(false)
  })

  it('tells the nodes\' cards which tunnel carries them while the whole browser and the nodes are on it, and redraws when that setting moves', () => {
    const r = rig()
    r.ipfsState = { state: 'ready', peers: 0 }
    const source = createNetworksSource(r.env)
    expect(source.view().cards[1]?.note).toBeUndefined()
    r.values['network.tunnel.everywhere'] = true
    // The nodes follow the tunnel only when the person asked them to.
    expect(source.view().cards[1]?.note).toBeUndefined()
    r.values['network.tunnel.nodes'] = true
    expect(source.view().cards[1]?.note).toMatch(/^Connected through Nym/)
    r.values['network.route.kind'] = 'socks5'
    expect(source.view().cards[1]?.note).toMatch(/^Connected through your tunnel/)
    const redraw = vi.fn()
    source.onChange(redraw)
    r.emit.setting('network.tunnel.everywhere')
    expect(redraw).toHaveBeenCalled()
    redraw.mockClear()
    r.emit.setting('network.tunnel.nodes')
    expect(redraw).toHaveBeenCalled()
  })

  describe('with a tunnel integration the person installed', () => {
    const tunnelRig = (saved: string, read: { kind: 'nym' | 'socks5' | 'integration' | undefined, name: string | undefined }) => {
      const r = rig()
      r.values['network.route.kind'] = saved
      r.values['network.tunnel.everywhere'] = true
      r.values['network.tunnel.nodes'] = true
      r.ipfsState = { state: 'ready', peers: 0 }
      const listeners = new Set<() => void>()
      const env: NetworksEnv = { ...r.env, tunnel: { defaultKind: () => read.kind, integrationName: () => read.name, onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } } } }
      return { env, source: createNetworksSource(env), listeners }
    }
    const note = (source: ReturnType<typeof createNetworksSource>, id: string): string | undefined => source.view().cards.find((one) => one.id === id)?.note

    it('names the tunnel the nodes go through when that is the one, and the nodes\' peers see it by that name', () => {
      const { source } = tunnelRig('integration', { kind: 'integration', name: 'Relay tunnel' })
      expect(note(source, 'ipfs')).toMatch(/^Connected through Relay tunnel: its peers see Relay tunnel, not your address\./)
      expect(note(source, 'nym'), 'and Nym says it is not in use, naming it instead of the proxy').toBe('Nym is not in use: your tunnel is Relay tunnel, the tunnel you installed. Choose Nym under Tunnels in Settings to use it.')
    })

    it('says Nym after the tunnel went away: the saved choice stays, and the nodes follow Nym, not "your tunnel"', () => {
      const { source } = tunnelRig('integration', { kind: 'nym', name: undefined })
      expect(note(source, 'ipfs')).toMatch(/^Connected through Nym: its peers see Nym's exit/)
      expect(source.view().cards.find((one) => one.id === 'nym')).toMatchObject({ disabled: false })
    })

    it('shows both facts while the setting is the proxy and an installed tunnel is active: the proxy is the default, the installed one carries the sites that chose it', () => {
      const { source } = tunnelRig('socks5', { kind: 'socks5', name: 'Relay tunnel' })
      expect(note(source, 'ipfs')).toMatch(/^Connected through your tunnel: /)
      expect(note(source, 'nym')).toBe('Nym is not in use: your tunnel is your own SOCKS5 address. Relay tunnel, the tunnel you installed, carries the sites that chose it. Choose Nym under Tunnels in Settings to use it.')
    })

    it('redraws when the tunnel integration changes, and falls back to the saved choice before the routes are published', () => {
      const { source, listeners } = tunnelRig('socks5', { kind: undefined, name: undefined })
      expect(note(source, 'ipfs'), 'the saved choice stands').toMatch(/^Connected through your tunnel/)
      const redraw = vi.fn()
      source.onChange(redraw)
      for (const listener of listeners) listener()
      expect(redraw).toHaveBeenCalled()
    })
  })

  it('reports a setting that refused the value', () => {
    const r = rig()
    const source = createNetworksSource({ ...r.env, settings: { ...r.env.settings, set: () => ({ ok: false, reason: 'invalid-value' }) } })
    expect(source.setSwitch('swarm', false)).toBe(false)
  })

  it('knows the four cards by id and nothing else', () => {
    expect(['light-client', 'ipfs', 'swarm', 'nym'].every(isNetworkId)).toBe(true)
    expect(isNetworkId('tor')).toBe(false)
  })
})

describe('what wakes a listener', () => {
  it('is any node changing and a setting a card shows changing, and no other setting', () => {
    const r = rig()
    const heard = vi.fn()
    const stop = createNetworksSource(r.env).onChange(heard)
    r.emit.nodes()
    expect(heard).toHaveBeenCalledTimes(4)
    heard.mockClear()
    r.emit.setting('web3.swarmNode')
    r.emit.setting('network.nym.enabled')
    r.emit.setting('toolbar.home')
    expect(heard).toHaveBeenCalledTimes(2)
    stop()
    heard.mockClear()
    r.emit.nodes()
    r.emit.setting('web3.lightClient')
    expect(heard).not.toHaveBeenCalled()
  })
})
