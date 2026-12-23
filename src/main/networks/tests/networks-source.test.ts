import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import type { NymState } from '../../route/nym-status.js'
import { integrationNotes } from '../../integrations/integration-problems.js'
import { createNetworksSource, switchSetting } from '../networks-source.js'
import type { NetworksEnv, NodeRow, ProcessMetric } from '../networks-source.js'
import type { IntegrationFacts } from '../networks-view.js'

/** Two nodes that run on this computer, as the registry's rows say: the first is the one the specs move, the second only sleeps. */
const A = 'https://a.example#node'
const B = 'https://b.example#node'

interface Rig {
  readonly env: NetworksEnv
  readonly values: Record<string, unknown>
  readonly sets: Array<[string, unknown]>
  readonly emit: { setting: (key: string) => void, nodes: () => void, nym: () => void }
  /** The node rows the registry holds, in its order. */
  nodes: NodeRow[]
  /** What the switch asked the registry for: the node's id and the position. */
  readonly used: Array<[string, boolean]>
  /** Whether the registry refuses the change a switch asks for. */
  refuse: boolean
  /** Whether a file of the registry cannot be used. */
  unusable: boolean
  nymState: NymState
  metrics: ProcessMetric[]
  /** Whether a proxy of the system's own applies now, which puts the nodes on the tunnel the whole browser is on whatever the nodes setting says. */
  proxied: boolean
  /** The first node's host runs: its process is known. */
  run: () => void
  /** The first node's health says it is failing, for `reason`. */
  fail: (reason: string) => void
}

function rig (): Rig {
  const values: Record<string, unknown> = { 'network.nym.enabled': true, 'network.route.kind': 'nym' }
  const sets: Array<[string, unknown]> = []
  const settingListeners = new Set<(change: { key: string }) => void>()
  const nodeListeners = new Set<() => void>()
  const nymListeners = new Set<() => void>()
  const subscribe = (listeners: Set<() => void>) => (listener: () => void) => { const own = (): void => { listener() }; listeners.add(own); return () => { listeners.delete(own) } }
  const r = {
    nodes: [
      { id: A, name: 'First node', health: { status: 'working' }, on: true, read: true },
      { id: B, name: 'Second node', health: { status: 'working' }, on: true, read: true }
    ] as NodeRow[],
    used: [] as Array<[string, boolean]>,
    refuse: false,
    unusable: false,
    nymState: { state: 'off' } as NymState,
    metrics: [] as ProcessMetric[],
    proxied: false
  }
  const first = (change: Partial<NodeRow>): void => { r.nodes = r.nodes.map((node) => node.id === A ? { ...node, ...change } : node) }
  const env: NetworksEnv = {
    now: () => 5_000_000,
    nodes: {
      list: () => r.nodes,
      use: (id, on) => {
        r.used.push([id, on])
        if (r.refuse) return false
        r.nodes = r.nodes.map((node) => node.id === id ? { ...node, on } : node)
        for (const listener of nodeListeners) listener()
        return true
      },
      unusable: () => r.unusable,
      onChange: subscribe(nodeListeners)
    },
    settings: {
      get: (key) => values[key] as never,
      set: (key, value) => { sets.push([key, value]); values[key] = value; return { ok: true } },
      onChange: (listener) => { settingListeners.add(listener); return () => { settingListeners.delete(listener) } }
    },
    nodesThroughTunnel: () => values['network.tunnel.everywhere'] === true && (values['network.tunnel.nodes'] === true || r.proxied),
    nym: { state: () => r.nymState, tunnels: () => ({ connecting: 0, ready: 2 }), processInfo: () => undefined, onChange: subscribe(nymListeners) },
    metrics: () => r.metrics
  }
  return Object.assign(r, {
    env,
    values,
    sets,
    emit: { setting: (key: string) => { for (const listener of settingListeners) listener({ key }) }, nodes: () => { for (const listener of nodeListeners) listener() }, nym: () => { for (const listener of nymListeners) listener() } },
    run: () => { first({ processInfo: { pid: 22, startedAt: 4_500_000 } }) },
    fail: (reason: string) => { first({ health: { status: 'failing', reason, since: 1, strikes: 3 } }) },
  }) as unknown as Rig
}

describe('the view the popup is drawn from', () => {
  it('draws a node from its row: its name, its package\'s summary and its icon, and the row\'s id as the card\'s', () => {
    const r = rig()
    r.nodes = [{ ...r.nodes[0] as NodeRow, summary: 'Reads pages from its network.', iconUrl: 'data:image/png;base64,AAAA' }, r.nodes[1] as NodeRow]
    const [first, second, nym] = createNetworksSource(r.env).view().cards
    expect(first).toMatchObject({ id: A, name: 'First node', does: 'Reads pages from its network.', iconUrl: 'data:image/png;base64,AAAA', status: 'Asleep' })
    expect(second).toMatchObject({ id: B, name: 'Second node', does: '' })
    expect(nym).toMatchObject({ id: 'nym', name: 'Nym tunnel' })
  })

  it('matches a node\'s host process to its figures by the process id, and shows only its running time when the supervisor gave no pid', () => {
    const r = rig()
    r.run()
    r.nymState = { state: 'idle' }
    r.metrics = [
      { pid: 22, serviceName: 'Orivon IPFS node', memoryKb: 204_800, cpuPercent: undefined },
      { pid: 33, serviceName: 'Orivon Swarm node', memoryKb: 1, cpuPercent: 0 }
    ]
    const view = createNetworksSource(r.env).view()
    expect(view.cards[0]).toMatchObject({ status: 'Running' })
    expect(view.cards[0]?.metrics).toContainEqual({ label: 'Memory', value: '200 MB' })
    expect(view.cards[0]?.metrics.map((metric) => metric.label)).not.toContain('CPU')
    expect(view.cards[2]?.metrics).toEqual([{ label: 'Tunnels open', value: '2' }])
    // Memory not read yet is left out, never shown as another figure.
    r.metrics = [{ pid: 22, serviceName: undefined, memoryKb: undefined, cpuPercent: undefined }]
    expect(createNetworksSource(r.env).view().cards[0]?.metrics.map((metric) => metric.label)).not.toContain('Memory')
    r.nodes = r.nodes.map((node) => node.id === A ? { ...node, processInfo: { pid: undefined, startedAt: 4_500_000 } } : node)
    expect(createNetworksSource(r.env).view().cards[0]?.metrics).toEqual([{ label: 'Running for', value: '8 min' }])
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
    const listed = vi.fn(() => r.nodes)
    const source = createNetworksSource({ ...r.env, nodes: { ...r.env.nodes, list: listed } })
    expect(source.dot()).toBe('none')
    source.dot()
    source.dot()
    expect(listed).toHaveBeenCalledTimes(1)
    r.fail('it trapped')
    r.emit.nodes()
    expect(source.dot()).toBe('red')
    expect(source.dot()).toBe('red')
    expect(listed).toHaveBeenCalledTimes(2)
  })

  it('follows a switch moved in Settings too', () => {
    const r = rig()
    r.nymState = { state: 'ready' }
    const source = createNetworksSource(r.env)
    expect(source.dot()).toBe('green')
    r.values['network.nym.enabled'] = false
    r.emit.setting('network.nym.enabled')
    expect(source.dot()).toBe('none')
  })
})

describe('moving a card\'s switch', () => {
  it('writes the setting Settings uses for the same thing, and the value that means the switch\'s position', () => {
    expect(switchSetting('nym', true)).toEqual({ key: 'network.nym.enabled', value: true })
  })

  it('asks the registry for the node by its row\'s id, whoever made it, and writes no setting for it', () => {
    const r = rig()
    const source = createNetworksSource(r.env)
    expect(source.setSwitch(A, false)).toBe(true)
    expect(source.setSwitch(B, false)).toBe(true)
    expect(source.setSwitch(A, true)).toBe(true)
    expect(r.used).toEqual([[A, false], [B, false], [A, true]])
    expect(r.sets).toEqual([])
  })

  it('moves the node, and the next view shows the card off, and on again', () => {
    const r = rig()
    const source = createNetworksSource(r.env)
    expect(source.setSwitch(A, false)).toBe(true)
    expect(source.view().cards[0]).toMatchObject({ id: A, on: false, status: 'Off' })
    expect(source.view().cards[1]).toMatchObject({ id: B, on: true })
    expect(source.setSwitch(A, true)).toBe(true)
    expect(source.view().cards[0]).toMatchObject({ on: true })
  })

  it('refuses a node\'s switch when the registry refuses the change', () => {
    const r = rig()
    r.refuse = true
    expect(createNetworksSource(r.env).setSwitch(A, false)).toBe(false)
  })

  it('holds the switch while a file of the registry cannot be used: the card says so and a press moves nothing', () => {
    const r = rig()
    r.unusable = true
    const source = createNetworksSource(r.env)
    expect(source.view().cards[0]).toMatchObject({ id: A, disabled: true, note: expect.stringContaining('Integrations, Health') as string })
    expect(source.setSwitch(A, false)).toBe(false)
    expect(r.used).toEqual([])
    r.unusable = false
    expect(source.view().cards[0]).toMatchObject({ disabled: false })
    expect(source.setSwitch(A, false)).toBe(true)
  })

  it('refuses what is not a card or not on or off, writing nothing', () => {
    const r = rig()
    const source = createNetworksSource(r.env)
    for (const [id, on] of [['nope', true], [5, true], [undefined, false], [A, 'yes'], [A, 1], [B, undefined]] as const) expect(source.setSwitch(id, on)).toBe(false)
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

  it('tells a node\'s card that the system\'s proxy carries it, once one of its connections went that way, and nothing of it while a tunnel carries the node', () => {
    const r = rig()
    r.run()
    const source = createNetworksSource(r.env)
    expect(source.view().cards[0]?.note).toBeUndefined()
    r.nodes = r.nodes.map((node) => node.id === A ? { ...node, atProxy: 'through' } : node)
    expect(source.view().cards[0]?.note).toBe('Connected through your system\'s proxy, as your pages are.')
    expect(source.states()[0], 'a bug report says it too').toMatchObject({ id: A, atProxy: 'through' })
    expect(source.states()[1]).not.toHaveProperty('atProxy')
    r.values['network.tunnel.everywhere'] = true
    r.values['network.tunnel.nodes'] = true
    expect(source.view().cards[0]?.note).toMatch(/^Connected through Nym/)
  })

  it('tells the nodes\' cards which tunnel carries them while the whole browser and the nodes are on it, and redraws when that setting moves', () => {
    const r = rig()
    r.run()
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
    r.run()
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
      r.run()
      const listeners = new Set<() => void>()
      const env: NetworksEnv = { ...r.env, tunnel: { defaultKind: () => read.kind, integrationName: () => read.name, onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } } } }
      return { env, source: createNetworksSource(env), listeners }
    }
    const note = (source: ReturnType<typeof createNetworksSource>, id: string): string | undefined => source.view().cards.find((one) => one.id === id)?.note

    it('names the tunnel the nodes go through when that is the one, and the nodes\' peers see it by that name', () => {
      const { source } = tunnelRig('integration', { kind: 'integration', name: 'Relay tunnel' })
      expect(note(source, A)).toMatch(/^Connected through Relay tunnel: its peers see Relay tunnel, not your address\./)
      expect(note(source, 'nym'), 'and Nym says it is not in use, naming it instead of the proxy').toBe('Nym is not in use: your tunnel is Relay tunnel, the tunnel you installed. Choose Nym under Tunnels in Settings to use it.')
    })

    it('says Nym after the tunnel went away: the saved choice stays, and the nodes follow Nym, not "your tunnel"', () => {
      const { source } = tunnelRig('integration', { kind: 'nym', name: undefined })
      expect(note(source, A)).toMatch(/^Connected through Nym: its peers see Nym's exit/)
      expect(source.view().cards.find((one) => one.id === 'nym')).toMatchObject({ disabled: false })
    })

    it('shows both facts while the setting is Nym and an installed tunnel is active', () => {
      const { source } = tunnelRig('nym', { kind: 'nym', name: 'Relay tunnel' })
      expect(source.view().cards.find((one) => one.id === 'nym')?.does).toContain('Relay tunnel, the tunnel you installed, carries the sites that chose it.')
    })

    it('shows both facts while the setting is the proxy and an installed tunnel is active: the proxy is the default, the installed one carries the sites that chose it', () => {
      const { source } = tunnelRig('socks5', { kind: 'socks5', name: 'Relay tunnel' })
      expect(note(source, A)).toMatch(/^Connected through your tunnel: /)
      expect(note(source, 'nym')).toBe('Nym is not in use: your tunnel is your own SOCKS5 address. Relay tunnel, the tunnel you installed, carries the sites that chose it. Choose Nym under Tunnels in Settings to use it.')
    })

    it('redraws when the tunnel integration changes, and falls back to the saved choice before the routes are published', () => {
      const { source, listeners } = tunnelRig('socks5', { kind: undefined, name: undefined })
      expect(note(source, A), 'the saved choice stands').toMatch(/^Connected through your tunnel/)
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

  it('refuses an id that is no card', () => {
    const r = rig()
    for (const id of ['tor', 'light-client', 'https://other.example#node']) expect(createNetworksSource(r.env).setSwitch(id, false)).toBe(false)
    expect(r.used).toEqual([])
  })
})

describe('what wakes a listener', () => {
  it('is a node or the tunnel changing and a setting a card shows changing, and no other setting', () => {
    const r = rig()
    const heard = vi.fn()
    const stop = createNetworksSource(r.env).onChange(heard)
    r.emit.nodes()
    r.emit.nym()
    expect(heard).toHaveBeenCalledTimes(2)
    heard.mockClear()
    r.emit.setting('network.tunnel.nodes')
    r.emit.setting('network.nym.enabled')
    r.emit.setting('toolbar.home')
    expect(heard).toHaveBeenCalledTimes(2)
    stop()
    heard.mockClear()
    r.emit.nodes()
    r.emit.nym()
    r.emit.setting('network.tunnel.nodes')
    expect(heard).not.toHaveBeenCalled()
  })
})

describe('the integrations in the view', () => {
  it('shows an installed integration that fails, and the dot goes red and back as it recovers', () => {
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
    expect(source.dot()).toBe('red')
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
    expect(source.dot()).toBe('red')
    expect(source.states()).toHaveLength(3)
    expect(asked).toEqual([])
    expect(source.reportPath(NODE)).toBeUndefined()
  })

  it('notes a failing node by its row\'s id, through the integration note and with the health\'s reason, so the Health view shares it, and draws no integration card for it', () => {
    const asked = noter()
    const r = rig()
    r.fail('did not answer 3 times')
    const source = createNetworksSource(r.env)
    const view = source.view()
    expect(view.cards[0]).toMatchObject({ id: A, tone: 'bad', status: 'Not running' })
    expect(view.integrations).toEqual([])
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ area: 'integration', summary: 'An integration you installed (network node): Failing.', code: 'failing' })
    expect(asked[0]?.summary).not.toContain('First node')
    expect(asked[0]?.detail).toContain('did not answer 3 times')
    expect(source.reportPath(A)).toBe('/problem/0000000000000001')
    expect(source.reportPath(B)).toBeUndefined()
  })

  it('names a node a package of the build carries in the note, and forgets the note of a node that works again', () => {
    const asked = noter()
    const r = rig()
    r.nodes = r.nodes.map((node) => node.id === A ? { ...node, shipped: true as const } : node)
    r.fail('did not answer 3 times')
    const source = createNetworksSource(r.env)
    source.view()
    expect(asked[0]?.summary).toBe('First node: Failing.')
    r.nodes = r.nodes.map((node) => node.id === A ? { ...node, health: { status: 'working' as const } } : node)
    source.view()
    expect(source.reportPath(A)).toBeUndefined()
  })

  it('notes a failing node only while its switch is On: one the person switched off is noted for nothing, and noted again once it is switched on', () => {
    const asked = noter()
    const r = rig()
    r.fail('did not answer 3 times')
    r.nodes = r.nodes.map((node) => node.id === A ? { ...node, on: false } : node)
    const source = createNetworksSource(r.env)
    expect(source.view().cards[0]).toMatchObject({ id: A, on: false, status: 'Off' })
    expect(asked).toEqual([])
    expect(source.reportPath(A)).toBeUndefined()
    expect(source.setSwitch(A, true)).toBe(true)
    source.view()
    expect(asked).toHaveLength(1)
    expect(source.reportPath(A)).toBe('/problem/0000000000000001')
  })

  it('still answers the tunnel\'s card by its name, and nothing for a name that is neither a card nor a noted integration', () => {
    noter()
    const source = sourceOf()
    source.view()
    expect(source.reportPath('nym')).toBe('/')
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
    r.nymState = { state: 'failed', reason: 'the Nym tunnel exited with code 1' }
    const source = createNetworksSource(r.env)
    expect(source.view().cards[2]).toMatchObject({ id: 'nym', tone: 'bad' })
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ area: 'nym-tunnel', summary: 'Nym tunnel: Not running.', code: 'exit-1' })
  })

  it('notes nothing while no card failed, and nothing for the toolbar dot', () => {
    const asked = noter()
    const r = rig()
    r.nymState = { state: 'failed', reason: 'it stopped' }
    const source = createNetworksSource(r.env)
    expect(source.dot()).toBe('red')
    expect(source.states()).toHaveLength(3)
    expect(asked).toEqual([])
    r.nymState = { state: 'ready' }
    source.view()
    expect(asked).toEqual([])
  })

  it('notes a failure that goes on once a minute and not on every redraw, so its count is not the number of redraws', () => {
    const asked = noter()
    const r = rig()
    r.nymState = { state: 'failed', reason: 'it stopped' }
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
    r.nymState = { state: 'failed', reason: 'it stopped' }
    const source = createNetworksSource(r.env)
    source.view()
    r.nymState = { state: 'failed', reason: 'it stopped again, differently' }
    source.view()
    expect(asked.map((problem) => problem.summary)).toEqual(['Nym tunnel: Not running.'])
  })

  it('opens the report at the note it made for the card, and at the plain form for a card with no note', () => {
    noter()
    const r = rig()
    r.nymState = { state: 'failed', reason: 'it stopped' }
    const source = createNetworksSource(r.env)
    expect(source.reportPath('nym')).toBe('/')
    source.view()
    expect(source.reportPath('nym')).toBe('/problem/0000000000000001')
    expect(source.reportPath(B), 'a node that does not fail has no note').toBeUndefined()
  })

  it('forgets the note of a card that recovered, so a press does not open a report about what no longer fails', () => {
    noter()
    const r = rig()
    r.nymState = { state: 'failed', reason: 'it stopped' }
    const source = createNetworksSource(r.env)
    source.view()
    r.nymState = { state: 'ready' }
    source.view()
    expect(source.reportPath('nym')).toBe('/')
  })

  it('answers nothing for what is not a card, so a request for another name opens nothing', () => {
    noter()
    const source = createNetworksSource(rig().env)
    for (const id of ['tor', '', 5, undefined, null, { id: 'nym' }, '0000000000000001']) expect(source.reportPath(id)).toBeUndefined()
  })

  it('is read as plain words and flags by a bug report: each card\'s id, status, tone and switch, and nothing else', () => {
    const r = rig()
    r.nodes = r.nodes.map((node) => node.id === B ? { ...node, on: false } : node)
    r.fail('it stopped')
    expect(createNetworksSource(r.env).states()).toEqual([
      { id: A, status: 'Not running', tone: 'bad', on: true },
      { id: B, status: 'Off', tone: 'idle', on: false },
      { id: 'nym', status: 'Asleep', tone: 'idle', on: true }
    ])
  })
})
