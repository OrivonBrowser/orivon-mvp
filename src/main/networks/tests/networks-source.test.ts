import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_LOAD_ORDER as BUILTIN_ORDER, moveRow, setMode } from '../../../protocols/resolution/load-order.js'
import type { LoadRow } from '../../../protocols/resolution/load-order.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import type { LocalNodeState } from '../../../protocols/local-node/protocol.js'
import type { NymState } from '../../route/nym-status.js'
import type { LightClientView } from '../../verifier/status-view.js'
import { integrationNotes } from '../../integrations/integration-problems.js'
import { createNetworksSource, isNetworkId, switchSetting } from '../networks-source.js'
import type { NetworksEnv, ProcessMetric } from '../networks-source.js'
import type { IntegrationFacts } from '../networks-view.js'

/**
 * The load order as `NetworksEnv.loadOrder` speaks it: the IPFS node's and the gateways' rows under the two ids the card reads, which the runner's `asEarlierRows` gives the
 * rows of the IPFS package when it hands the view the order. `source` sets them as the one-choice IPFS switch does: `node` has the node On and the gateways asking, `gateways`
 * the node Off and the gateways On.
 */
function withIpfsSource (rows: readonly LoadRow[], source: 'node' | 'gateways'): LoadRow[] {
  const modes = source === 'node' ? { 'ipfs-node': 'on', 'ipfs-gateways': 'ask' } as const : { 'ipfs-node': 'off', 'ipfs-gateways': 'on' } as const
  const present = rows.some((row) => row.id === 'ipfs-node') && rows.some((row) => row.id === 'ipfs-gateways')
  const full: LoadRow[] = present ? [...rows] : [...rows.slice(0, 1), { id: 'ipfs-node', mode: 'on' }, ...rows.slice(1, 2), { id: 'ipfs-gateways', mode: 'ask' }, ...rows.slice(2)]
  return full.map((row) => row.id === 'ipfs-node' || row.id === 'ipfs-gateways' ? { id: row.id, mode: modes[row.id] } : row)
}

const DEFAULT_LOAD_ORDER: readonly LoadRow[] = withIpfsSource(BUILTIN_ORDER, 'node')

interface Rig {
  readonly env: NetworksEnv
  readonly values: Record<string, unknown>
  readonly sets: Array<[string, unknown]>
  readonly emit: { setting: (key: string) => void, nodes: () => void, loadOrder: () => void }
  /** The load order the registry holds. */
  order: readonly LoadRow[]
  /** What the IPFS switch asked the registry for. */
  readonly ipfsAsked: Array<'node' | 'gateways'>
  /** The card each of those asks was for: the record type the registry is told the choice is about. */
  readonly cardAsked: string[]
  /** What a switch that moves the row of an earlier id asked the registry for: the earlier id and the mode. */
  readonly rowAsked: Array<[string, 'on' | 'off']>
  light: LightClientView
  ipfsState: LocalNodeState
  nymState: NymState
  metrics: ProcessMetric[]
  forced: boolean
  /** Whether a proxy of the system's own applies now, which puts the nodes on the tunnel the whole browser is on whatever the nodes setting says. */
  proxied: boolean
}

function rig (): Rig {
  const values: Record<string, unknown> = { 'web3.nodeLightClient': true, 'network.nym.enabled': true, 'network.route.kind': 'nym' }
  const sets: Array<[string, unknown]> = []
  const settingListeners = new Set<(change: { key: string }) => void>()
  const nodeListeners = new Set<() => void>()
  const orderListeners = new Set<() => void>()
  const r = { order: DEFAULT_LOAD_ORDER as readonly LoadRow[], ipfsAsked: [] as Array<'node' | 'gateways'>, cardAsked: [] as string[], rowAsked: [] as Array<[string, 'on' | 'off']>, light: { state: 'waiting', summary: '', checkpoint: '', about: '', endpoints: [] } as LightClientView, ipfsState: { state: 'off' } as LocalNodeState, nymState: { state: 'off' } as NymState, metrics: [] as ProcessMetric[], forced: false, proxied: false }
  const subscribe = (listeners: Set<() => void>) => (listener: () => void) => { const own = (): void => { listener() }; listeners.add(own); return () => { listeners.delete(own) } }
  const env: NetworksEnv = {
    now: () => 5_000_000,
    loadOrder: {
      rows: () => r.order,
      // The rig's registry is its `order`, which holds the two IPFS rows under the ids an earlier build gave them: its answers are theirs.
      nodeSources: () => ({ node: r.order.some((row) => row.id === 'ipfs-node' && row.mode !== 'off'), gateways: r.order.some((row) => row.id === 'ipfs-gateways' && row.mode === 'on') }),
      useNodeCardSource: (card, source) => { r.cardAsked.push(card); r.ipfsAsked.push(source); r.order = withIpfsSource(r.order, source); for (const listener of orderListeners) listener(); return true },
      useRowMode: (from, mode) => {
        r.rowAsked.push([from, mode])
        if (!r.order.some((row) => row.id === from)) return false
        r.order = r.order.map((row) => row.id === from ? { id: from, mode } : row)
        for (const listener of orderListeners) listener()
        return true
      },
      onChange: (listener) => { orderListeners.add(listener); return () => { orderListeners.delete(listener) } }
    },
    settings: {
      get: (key) => values[key] as never,
      set: (key, value) => { sets.push([key, value]); values[key] = value; return { ok: true } },
      onChange: (listener) => { settingListeners.add(listener); return () => { settingListeners.delete(listener) } }
    },
    lightClient: { view: () => r.light, forcedOff: () => r.forced, onChange: subscribe(nodeListeners) },
    ipfs: { state: () => r.ipfsState, processInfo: () => ({ pid: undefined, startedAt: 4_500_000 }), onChange: subscribe(nodeListeners) },
    swarm: { state: () => ({ state: 'off' }), processInfo: () => undefined, onChange: subscribe(nodeListeners) },
    nodesThroughTunnel: () => values['network.tunnel.everywhere'] === true && (values['network.tunnel.nodes'] === true || r.proxied),
    traffic: (node) => node === 'ipfs-node' ? { active: 1, bytes: 2048 } : { active: 0, bytes: 0 },
    nym: { state: () => r.nymState, tunnels: () => ({ connecting: 0, ready: 2 }), processInfo: () => undefined, onChange: subscribe(nodeListeners) },
    metrics: () => r.metrics
  }
  return Object.assign(r, { env, values, sets, emit: { loadOrder: () => { for (const listener of orderListeners) listener() }, setting: (key: string) => { for (const listener of settingListeners) listener({ key }) }, nodes: () => { for (const listener of nodeListeners) listener() } } })
}

describe('the view the popup is drawn from', () => {
  it('reads from the Swarm node whether a key of an earlier version is still kept in plain text, each time the view is built', () => {
    const r = rig()
    let left = false
    const source = createNetworksSource({ ...r.env, swarmPlainKeyLeft: () => left })
    expect(source.view().cards[1]?.note).not.toContain('unprotected')
    left = true
    expect(source.view().cards[1]?.note).toContain('still kept unprotected on this computer')
    expect(createNetworksSource(r.env).view().cards[1]?.note ?? '').not.toContain('unprotected')
  })

  it('matches a process to its card by the process id, and falls back to its service name when the supervisor has none', () => {
    const r = rig()
    r.ipfsState = { state: 'ready', peers: 0 }
    r.nymState = { state: 'idle' }
    r.metrics = [
      { pid: 22, serviceName: 'Orivon IPFS node', memoryKb: 204_800, cpuPercent: undefined },
      { pid: 33, serviceName: 'Orivon Swarm node', memoryKb: 1, cpuPercent: 0 }
    ]
    const view = createNetworksSource(r.env).view()
    expect(view.cards[0]?.metrics).toContainEqual({ label: 'Memory', value: '200 MB' })
    expect(view.cards[0]?.metrics.map((metric) => metric.label)).not.toContain('CPU')
    expect(view.cards[0]?.metrics).toContainEqual({ label: 'Data read this session', value: '2.0 KB' })
    expect(view.cards[2]?.metrics).toEqual([{ label: 'Tunnels open', value: '2' }])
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
    r.order = withIpfsSource(DEFAULT_LOAD_ORDER, 'gateways')
    r.emit.loadOrder()
    expect(source.dot()).toBe('none')
  })
})

describe('moving a card\'s switch', () => {
  it('writes the setting Settings uses for the same thing, and the value that means the switch\'s position', () => {
    expect(switchSetting('nym', true)).toEqual({ key: 'network.nym.enabled', value: true })
  })

  it('asks the registry for the node as the IPFS source, or for the gateways, and writes no setting for it', () => {
    const r = rig()
    const source = createNetworksSource(r.env)
    expect(source.setSwitch('ipfs', true)).toBe(true)
    expect(source.setSwitch('ipfs', false)).toBe(true)
    expect(r.ipfsAsked).toEqual(['node', 'gateways'])
    expect(r.cardAsked, 'the registry is told which card the choice is for').toEqual(['ipfs', 'ipfs'])
    expect(r.sets).toEqual([])
  })

  it('leaves it to the registry to move only the two IPFS rows, keeping the other rows\' order and modes', () => {
    const r = rig()
    const swarmRow = 'https://swarm.orivon.eth#swarm@bzz'
    r.order = moveRow(setMode([...DEFAULT_LOAD_ORDER.slice(0, 2), { id: swarmRow, mode: 'on' }, ...DEFAULT_LOAD_ORDER.slice(2)], 'https', 'ask'), swarmRow, 0)
    expect(createNetworksSource(r.env).setSwitch('ipfs', false)).toBe(true)
    expect(r.order[0]).toEqual({ id: swarmRow, mode: 'on' })
    expect(r.order.find((row) => row.id === 'https')).toEqual({ id: 'https', mode: 'ask' })
  })

  it('refuses the IPFS switch when the registry refuses the change', () => {
    const r = rig()
    const source = createNetworksSource({ ...r.env, loadOrder: { ...r.env.loadOrder, useNodeCardSource: () => false } })
    expect(source.setSwitch('ipfs', false)).toBe(false)
  })

  it('holds the IPFS switch while a file of the registry cannot be used: the card says so and a press moves nothing', () => {
    const r = rig()
    let unusable = true
    const source = createNetworksSource({ ...r.env, loadOrder: { ...r.env.loadOrder, unusable: () => unusable } })
    expect(source.view().cards[0]).toMatchObject({ id: 'ipfs', disabled: true, note: expect.stringContaining('Integrations, Health') as string })
    expect(source.setSwitch('ipfs', false)).toBe(false)
    expect(r.ipfsAsked).toEqual([])
    unusable = false
    expect(source.view().cards[0]).toMatchObject({ disabled: false })
    expect(source.setSwitch('ipfs', false)).toBe(true)
  })

  it('reports whether the gateways row is On beside the node being the source', () => {
    const r = rig()
    const source = createNetworksSource(r.env)
    expect(source.view().cards[0]).toMatchObject({ on: true })
    // The rig's order holds the two rows under the earlier ids only once `withIpfsSource` puts them there: `setMode` leaves an id the order does not hold alone.
    r.order = setMode(setMode(withIpfsSource(DEFAULT_LOAD_ORDER, 'node'), 'ipfs-node', 'off'), 'ipfs-gateways', 'ask')
    expect(source.view().cards[0]).toMatchObject({ on: false, note: expect.stringContaining('next IPFS row') as string })
    r.order = withIpfsSource(DEFAULT_LOAD_ORDER, 'gateways')
    expect(source.view().cards[0]).toMatchObject({ on: false, note: expect.stringContaining('public gateways') as string })
  })

  it('counts the node as in use while its row is Ask, so the card is on', () => {
    const r = rig()
    const source = createNetworksSource(r.env)
    r.order = setMode(withIpfsSource(DEFAULT_LOAD_ORDER, 'node'), 'ipfs-node', 'ask')
    expect(source.view().cards[0]).toMatchObject({ on: true })
  })

  it('moves the rows, and the next view shows the card off', () => {
    const r = rig()
    const source = createNetworksSource(r.env)
    expect(source.setSwitch('ipfs', false)).toBe(true)
    expect(r.order).toEqual(withIpfsSource(DEFAULT_LOAD_ORDER, 'gateways'))
    expect(source.view().cards[0]).toMatchObject({ on: false, status: 'Off' })
  })

  it('moves the Swarm switch by setting the row of the package that took over from the Swarm node row, writing no setting and asking nothing else', () => {
    const r = rig()
    r.order = [...DEFAULT_LOAD_ORDER, { id: 'swarm-node', mode: 'on' }]
    const source = createNetworksSource(r.env)
    expect(source.view().cards[1]).toMatchObject({ id: 'swarm', on: true })
    expect(source.setSwitch('swarm', false)).toBe(true)
    expect(r.order.find((row) => row.id === 'swarm-node')).toEqual({ id: 'swarm-node', mode: 'off' })
    expect(source.view().cards[1]).toMatchObject({ on: false, status: 'Off' })
    expect(source.setSwitch('swarm', true)).toBe(true)
    expect(r.order.find((row) => row.id === 'swarm-node')).toEqual({ id: 'swarm-node', mode: 'on' })
    expect(source.view().cards[1]).toMatchObject({ on: true })
    expect(r.rowAsked).toEqual([['swarm-node', 'off'], ['swarm-node', 'on']])
    expect(r.sets, 'no setting is written for it').toEqual([])
    expect(r.ipfsAsked).toEqual([])
    expect(r.order.map((row) => row.id)).toEqual([...DEFAULT_LOAD_ORDER.map((row) => row.id), 'swarm-node'])
  })

  it('reads the Swarm card Off while the order holds no row that took over from the Swarm node row, as the IPFS card reads Off while it holds none of its own', () => {
    const r = rig()
    const source = createNetworksSource(r.env)
    r.order = DEFAULT_LOAD_ORDER.filter((row) => row.id !== 'ipfs-node' && row.id !== 'ipfs-gateways')
    const [ipfs, swarm] = source.view().cards
    expect(ipfs, 'no row reads through the node').toMatchObject({ id: 'ipfs', on: false })
    expect(swarm, 'no row is the Swarm node row').toMatchObject({ id: 'swarm', on: false, status: 'Off' })
    r.order = [...r.order, { id: 'swarm-node', mode: 'ask' }]
    expect(source.view().cards[1], 'a row that is not Off reads On').toMatchObject({ on: true })
  })

  it('refuses the Swarm switch while no row took over from the Swarm node row, and holds it while a file of the registry cannot be used', () => {
    const r = rig()
    expect(createNetworksSource(r.env).setSwitch('swarm', false)).toBe(false)
    expect(r.rowAsked).toEqual([['swarm-node', 'off']])
    r.order = [...DEFAULT_LOAD_ORDER, { id: 'swarm-node', mode: 'on' }]
    r.rowAsked.length = 0
    const held = createNetworksSource({ ...r.env, loadOrder: { ...r.env.loadOrder, unusable: () => true } })
    expect(held.view().cards[1]).toMatchObject({ id: 'swarm', disabled: true })
    expect(held.setSwitch('swarm', false)).toBe(false)
    expect(r.rowAsked).toEqual([])
    expect(r.order.find((row) => row.id === 'swarm-node')?.mode).toBe('on')
  })

  it('refuses what is not a card or not on or off, writing nothing', () => {
    const r = rig()
    const source = createNetworksSource(r.env)
    for (const [id, on] of [['nope', true], [5, true], [undefined, false], ['ipfs', 'yes'], ['ipfs', 1], ['swarm', undefined]] as const) expect(source.setSwitch(id, on)).toBe(false)
    expect(r.sets).toEqual([])
  })

  it('refuses Nym while the tunnel is the person\'s own address', () => {
    const r = rig()
    r.values['network.route.kind'] = 'socks5'
    const source = createNetworksSource(r.env)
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
    expect(source.view().cards[0]?.note).toBeUndefined()
    r.values['network.tunnel.everywhere'] = true
    // The nodes follow the tunnel only when the person asked them to.
    expect(source.view().cards[0]?.note).toBeUndefined()
    r.values['network.tunnel.nodes'] = true
    expect(source.view().cards[0]?.note).toMatch(/^Connected through Nym/)
    r.values['network.route.kind'] = 'socks5'
    expect(source.view().cards[0]?.note).toMatch(/^Connected through your tunnel/)
    const redraw = vi.fn()
    source.onChange(redraw)
    r.emit.setting('network.tunnel.everywhere')
    expect(redraw).toHaveBeenCalled()
    redraw.mockClear()
    r.emit.setting('network.tunnel.nodes')
    expect(redraw).toHaveBeenCalled()
  })

  it('tells the nodes\' cards which tunnel carries them when a proxy of the system puts them there with the nodes setting off, and nothing while no route puts them there', () => {
    const r = rig()
    r.ipfsState = { state: 'ready', peers: 0 }
    const source = createNetworksSource(r.env)
    r.values['network.tunnel.everywhere'] = true
    expect(source.view().cards[0]?.note, 'the nodes setting is off and no proxy applies: the nodes run direct').toBeUndefined()
    r.proxied = true
    expect(source.view().cards[0]?.note, 'a proxy of the system applies: the nodes run through the tunnel').toMatch(/^Connected through Nym/)
    r.values['network.tunnel.everywhere'] = false
    r.values['network.tunnel.nodes'] = true
    expect(source.view().cards[0]?.note, 'the whole browser is not on a tunnel: the nodes run direct whatever the setting and the proxy say').toBeUndefined()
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

    it('shows both facts while the setting is Nym and an installed tunnel is active', () => {
      const { source } = tunnelRig('nym', { kind: 'nym', name: 'Relay tunnel' })
      expect(source.view().cards.find((one) => one.id === 'nym')?.does).toContain('Relay tunnel, the tunnel you installed, carries the sites that chose it.')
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
    expect(source.setSwitch('nym', false)).toBe(false)
  })

  it('knows the three cards by id and nothing else', () => {
    expect(['ipfs', 'swarm', 'nym'].every(isNetworkId)).toBe(true)
    expect(isNetworkId('tor')).toBe(false)
    expect(isNetworkId('light-client')).toBe(false)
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
    r.emit.setting('web3.nodeLightClient')
    r.emit.setting('network.nym.enabled')
    r.emit.setting('toolbar.home')
    expect(heard).toHaveBeenCalledTimes(2)
    heard.mockClear()
    r.emit.loadOrder()
    expect(heard).toHaveBeenCalledTimes(1)
    stop()
    heard.mockClear()
    r.emit.nodes()
    r.emit.setting('web3.nodeLightClient')
    r.emit.loadOrder()
    expect(heard).not.toHaveBeenCalled()
  })
})

describe('the integrations in the view', () => {
  it('shows an installed integration that fails, and the dot goes amber and back as it recovers', () => {
    const r = rig()
    let health: IntegrationFacts['health'] = { status: 'working' }
    const listeners = new Set<() => void>()
    const source = createNetworksSource({ ...r.env, integrations: {
      list: () => [{ id: 'https://x.eth#node', name: 'X node', typeWords: 'Ethereum node', health }],
      onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }
    } })
    expect(source.view().integrations).toEqual([])
    const heard = vi.fn()
    source.onChange(heard)
    expect(source.dot()).toBe('none')
    health = { status: 'failing', reason: 'did not answer 3 times', since: 1, strikes: 3 }
    for (const listener of listeners) listener()
    expect(heard).toHaveBeenCalled()
    expect(source.view().integrations).toEqual([{ id: 'https://x.eth#node', name: 'X node', typeWords: 'Ethereum node', state: 'Failing: did not answer 3 times', tone: 'bad' }])
    expect(source.dot()).toBe('amber')
    health = { status: 'working' }
    for (const listener of listeners) listener()
    expect(source.dot()).toBe('none')
  })

  it('draws none when the build keeps no integrations', () => {
    expect(createNetworksSource(rig().env).view().integrations).toEqual([])
  })
})

describe('noting an integration that failed', () => {
  const NODE = 'https://x.eth#node'
  const FAILING: IntegrationFacts['health'] = { status: 'failing', reason: 'did not answer 3 times', since: 1, strikes: 3 }
  const NOT_STARTED: IntegrationFacts['health'] = { status: 'needs-setup', reason: 'Could not start in the background', startFailed: true }
  const listing = { health: FAILING as IntegrationFacts['health'], time: 5_000_000 }

  beforeEach(() => { integrationNotes.clear() })
  afterEach(() => { setProblemNoter(() => undefined); integrationNotes.clear() })

  function noter () {
    const asked: NewProblem[] = []
    setProblemNoter((problem) => {
      asked.push(problem)
      return problem.area === 'integration' ? String(asked.length).padStart(16, '0') : undefined
    })
    return asked
  }

  function sourceOf (): ReturnType<typeof createNetworksSource> {
    listing.health = FAILING
    listing.time = 5_000_000
    return createNetworksSource({ ...rig().env, now: () => listing.time, integrations: {
      list: () => [{ id: NODE, name: 'X node', typeWords: 'Ethereum node', health: listing.health }],
      onChange: () => () => {}
    } })
  }

  it('notes a failing integration when the popup\'s view is read, with words that name no site, and flags its card', () => {
    const asked = noter()
    const source = sourceOf()
    expect(source.view().integrations).toEqual([{ id: NODE, name: 'X node', typeWords: 'Ethereum node', state: 'Failing: did not answer 3 times', tone: 'bad', canReport: true }])
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ area: 'integration', summary: 'An integration you installed (Ethereum node): Failing.', code: 'failing' })
    expect(source.reportPath(NODE)).toBe('/problem/0000000000000001')
  })

  it('notes an integration Orivon could not start, and not one that waits for the person', () => {
    const asked = noter()
    const source = sourceOf()
    listing.health = NOT_STARTED
    expect(source.view().integrations).toMatchObject([{ id: NODE, state: 'Could not start in the background', canReport: true }])
    expect(asked[0]?.summary).toBe('An integration you installed (Ethereum node): Could not start.')
    listing.health = { status: 'needs-setup', reason: 'no Bitcoin node' }
    const waiting = source.view().integrations[0]
    expect(waiting).toMatchObject({ id: NODE, state: 'Needs setup: no Bitcoin node' })
    expect(waiting).not.toHaveProperty('canReport')
    expect(source.reportPath(NODE)).toBeUndefined()
    expect(asked).toHaveLength(1)
  })

  it('flags no card, and opens no report, while diagnostics made no note', () => {
    const source = sourceOf()
    expect(source.view().integrations[0]).not.toHaveProperty('canReport')
    expect(source.reportPath(NODE)).toBeUndefined()
  })

  it('notes a failure that goes on once a minute and not on every draw', () => {
    const asked = noter()
    const source = sourceOf()
    source.view()
    listing.time += 2_000
    source.view()
    source.view()
    expect(asked).toHaveLength(1)
    listing.time += 58_000
    source.view()
    expect(asked).toHaveLength(2)
  })

  it('forgets an integration that works again, and flags no card for it', () => {
    noter()
    const source = sourceOf()
    source.view()
    listing.health = { status: 'working' }
    expect(source.view().integrations).toEqual([])
    expect(source.reportPath(NODE)).toBeUndefined()
  })

  it('notes nothing for the toolbar dot or for the states a bug report reads', () => {
    const asked = noter()
    const source = sourceOf()
    expect(source.dot()).toBe('amber')
    expect(source.states()).toHaveLength(4)
    expect(asked).toEqual([])
    expect(source.reportPath(NODE)).toBeUndefined()
  })

  it('still answers a node card by its name, and nothing for a name that is neither a card nor a noted integration', () => {
    noter()
    const source = sourceOf()
    source.view()
    expect(source.reportPath('ipfs')).toBe('/')
    for (const id of ['https://other.example#node', '', 5, undefined, null, '0000000000000001']) expect(source.reportPath(id)).toBeUndefined()
  })
})

describe('noting what failed', () => {
  afterEach(() => { setProblemNoter(() => undefined) })

  /** A noter that gives every distinct area and summary its own id, as diagnostics does, and keeps what it was asked. */
  function noter () {
    const asked: NewProblem[] = []
    const ids = new Map<string, string>()
    setProblemNoter((problem) => {
      asked.push(problem)
      const key = `${problem.area}|${problem.summary}`
      if (!ids.has(key)) ids.set(key, String(ids.size + 1).padStart(16, '0'))
      return ids.get(key)
    })
    return asked
  }

  it('notes a card that failed when the popup\'s view is read, and a card that did not is not noted', () => {
    const asked = noter()
    const r = rig()
    r.ipfsState = { state: 'failed', reason: 'the IPFS node exited with code 1' }
    const source = createNetworksSource(r.env)
    expect(source.view().cards[0]).toMatchObject({ id: 'ipfs', tone: 'bad' })
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ area: 'ipfs-node', summary: 'IPFS node: Not running.', code: 'exit-1' })
  })

  it('notes nothing while no card failed, and nothing for the toolbar dot', () => {
    const asked = noter()
    const r = rig()
    r.ipfsState = { state: 'failed', reason: 'it stopped' }
    const source = createNetworksSource(r.env)
    expect(source.dot()).toBe('red')
    expect(source.states()).toHaveLength(4)
    expect(asked).toEqual([])
    r.ipfsState = { state: 'ready', peers: 0 }
    source.view()
    expect(asked).toEqual([])
  })

  it('notes a failure that goes on once a minute and not on every redraw, so its count is not the number of redraws', () => {
    const asked = noter()
    const r = rig()
    r.ipfsState = { state: 'failed', reason: 'it stopped' }
    let time = 1_000_000
    const source = createNetworksSource({ ...r.env, now: () => time })
    source.view()
    time += 2_000
    source.view()
    source.view()
    expect(asked).toHaveLength(1)
    time += 58_000
    source.view()
    expect(asked).toHaveLength(2)
  })

  it('keeps one note while the reason of a failure changes, so its retries cannot push the other notes out', () => {
    const asked = noter()
    const r = rig()
    r.ipfsState = { state: 'failed', reason: 'it stopped' }
    const source = createNetworksSource(r.env)
    source.view()
    r.ipfsState = { state: 'failed', reason: 'it stopped again, differently' }
    source.view()
    expect(asked.map((problem) => problem.summary)).toEqual(['IPFS node: Not running.'])
  })

  it('opens the report at the note it made for the card, and at the plain form for a card with no note', () => {
    noter()
    const r = rig()
    r.ipfsState = { state: 'failed', reason: 'it stopped' }
    const source = createNetworksSource(r.env)
    expect(source.reportPath('ipfs')).toBe('/')
    source.view()
    expect(source.reportPath('ipfs')).toBe('/problem/0000000000000001')
    expect(source.reportPath('swarm')).toBe('/')
  })

  it('forgets the note of a card that recovered, so a press does not open a report about what no longer fails', () => {
    noter()
    const r = rig()
    r.ipfsState = { state: 'failed', reason: 'it stopped' }
    const source = createNetworksSource(r.env)
    source.view()
    r.ipfsState = { state: 'ready', peers: 0 }
    source.view()
    expect(source.reportPath('ipfs')).toBe('/')
  })

  it('answers nothing for what is not a card, so a request for another name opens nothing', () => {
    noter()
    const source = createNetworksSource(rig().env)
    for (const id of ['tor', '', 5, undefined, null, { id: 'ipfs' }, '0000000000000001']) expect(source.reportPath(id)).toBeUndefined()
  })

  it('reads Gnosis Chain\'s light client as off while an earlier "off" is not carried, though the mirror of its row never ran and its own setting says on', () => {
    const r = rig()
    r.values['web3.lightClient'] = false
    const gnosis = (): unknown => createNetworksSource(r.env).states().find((card) => card.id === 'gnosis')
    expect(r.values['web3.nodeLightClient']).toBe(true)
    expect(gnosis()).toEqual({ id: 'gnosis', status: 'Off', tone: 'idle', on: false })
    r.values['web3.nodeLightClientCarried'] = true
    expect(gnosis()).toEqual({ id: 'gnosis', status: 'Asleep', tone: 'idle', on: true })
  })

  it('is read as plain words and flags by a bug report: each card\'s id, status, tone and switch, and nothing else', () => {
    const r = rig()
    r.ipfsState = { state: 'failed', reason: 'it stopped' }
    r.order = [...DEFAULT_LOAD_ORDER, { id: 'swarm-node', mode: 'off' }]
    expect(createNetworksSource(r.env).states()).toEqual([
      { id: 'ipfs', status: 'Not running', tone: 'bad', on: true },
      { id: 'swarm', status: 'Off', tone: 'idle', on: false },
      { id: 'nym', status: 'Asleep', tone: 'idle', on: true },
      { id: 'gnosis', status: 'Asleep', tone: 'idle', on: true }
    ])
  })
})
