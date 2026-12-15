import { describe, expect, it, vi } from 'vitest'
import { testPrincipal } from '../../../broker/policy/principal.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { ChannelAgentDoor } from '../channel-agent.js'
import { createChannelHub } from '../channel-hub.js'
import type { ChannelHub } from '../channel-hub.js'
import { createHostPool } from '../host-pool.js'
import type { HostPool, HostSpec } from '../host-pool.js'
import { createOffSwitch, hostMayOpen, integrationNotOff, integrationRuns } from '../integration-off.js'
import type { OffSwitch } from '../integration-off.js'
import type { ToIntegration } from '../../../integrations/host-protocol.js'
import { ACCOUNT_CODE } from '../../../integrations/dependency-graph.js'
import { NET, NODE, OTHER_NODE, answersOf, rig } from './channel-fakes.js'
import { forkRig } from './host-fakes.js'

const ORIGIN = 'https://node.example'
type Row = Pick<IntegrationEntry, 'builtIn' | 'principal' | 'state' | 'type'>

const row = (principal: string, state: IntegrationEntry['state'], builtIn = false, type: IntegrationEntry['type'] = 'network-node'): Row => ({ builtIn, principal, state, type })
const later = async (): Promise<void> => { await new Promise<void>((resolve) => { setImmediate(resolve) }) }

function specOf (principal: string, extra: Partial<HostSpec> = {}): HostSpec {
  return { principal, origin: ORIGIN, declarationId: 'node', kind: 'installed', allowedInPrivate: true, background: false, egress: false, tunnel: false, entryUrl: `${ORIGIN}/node.html`, source: { storage: undefined as never, bundleHash: 'h' }, ...extra }
}

interface World {
  readonly rows: Row[]
  readonly pool: HostPool
  readonly hub: ChannelHub
  readonly off: OffSwitch
  readonly forks: ReturnType<typeof forkRig>
  readonly cleared: string[]
  readonly resumed: ReturnType<typeof vi.fn>
  readonly testing: Set<string>
  /** The person's switch for AI agents, which a test turns off to see an agent's host leave. */
  readonly agents: { on: boolean }
  readonly start: (principal?: string) => ReturnType<HostPool['acquire']>
}

/** The real pool, hub and channel over a fake host, the real use capability and the registry's rows as a list the test edits. */
function world (seed: (rows: Row[]) => void = () => {}): World {
  const r = rig()
  const rows: Row[] = [row(NODE, 'on')]
  seed(rows)
  const forks = forkRig()
  const cleared: string[] = []
  const testing = new Set<string>()
  const agents = { on: true }
  const isOn = (principal: string): boolean => testing.has(principal) || integrationNotOff(rows, principal, agents.on)
  const attached: { hub?: ChannelHub } = {}
  const pool = createHostPool({
    privateSession: false,
    fork: (spec) => attached.hub!.attach(spec.principal, forks.fork(spec), spec.route, spec.kind),
    clearStorage: async (origin, id) => { cleared.push(`${origin}#${id}`) },
    exitWaitMs: 50
  })
  const start = async (principal: string = NODE): ReturnType<HostPool['acquire']> => await pool.acquire(principal, () => isOn(principal) ? specOf(principal) : null)
  const hub = createChannelHub({
    start,
    principalOfPort: pool.principalOfPort,
    routeOfPort: pool.routeOfPort,
    broker: () => r.use,
    router: () => r.router.forBroker,
    declared: () => ({ provides: [NET], uses: [NET] }),
    registry: { functionsFor: () => [], groupsFor: () => [], lookup: () => null },
    strike: () => {},
    mayRun: isOn
  })
  attached.hub = hub
  const resumed = vi.fn()
  const off = createOffSwitch({ pool, installed: () => rows.flatMap((r) => r.principal === undefined ? [] : [r.principal]), isOn, resumed, log: () => {} })
  return { rows, pool, hub, off, forks, cleared, resumed, testing, agents, start }
}

/** What the document of a host answered to request `id`. */
const answerTo = (forks: ReturnType<typeof forkRig>, id: number, host = 0): unknown => answersOf(forks.ports[host]!.sent as ToIntegration[]).find((answer) => answer.id === id)

const callCode = async (w: World, id: number, host = 0): Promise<unknown> => {
  w.forks.ports[host]?.arrive({ type: 'call-code', id, code: NET, fn: 'getBlockHeight', args: [] })
  await later()
  await later()
  return answerTo(w.forks, id, host)
}

describe('an integration is not off unless it has rows and all of them are off', () => {
  it('reads the rows of the integration only, a built-in that runs a bundle of its own among them', () => {
    expect(integrationNotOff([row(NODE, 'on')], NODE, true)).toBe(true)
    expect(integrationNotOff([row(NODE, 'off'), row(NODE, 'ask')], NODE, true)).toBe(true)
    expect(integrationNotOff([row(NODE, 'off'), row(NODE, 'off')], NODE, true)).toBe(false)
    expect(integrationNotOff([row(NODE, 'off')], OTHER_NODE, true)).toBe(true)
    expect(integrationNotOff([row(NODE, 'off', true)], NODE, true)).toBe(false)
    expect(integrationNotOff([row(OTHER_NODE, 'off', true)], NODE, true)).toBe(true)
    expect(integrationNotOff([], NODE, true)).toBe(true)
  })

  it('counts an AI agent that is not the one in use as off, since an idle agent never runs', () => {
    expect(integrationNotOff([row(NODE, 'on', false, 'ai-agent')], NODE, true)).toBe(true)
    expect(integrationNotOff([row(NODE, 'idle', false, 'ai-agent')], NODE, true)).toBe(false)
    expect(integrationNotOff([row(NODE, 'off', false, 'ai-agent')], NODE, true)).toBe(false)
    expect(integrationNotOff([row(NODE, 'idle', false, 'crypto')], NODE, true)).toBe(true)
  })

  it('counts the agent in use as off while the switch for AI agents is off, and no other type', () => {
    expect(integrationNotOff([row(NODE, 'on', false, 'ai-agent')], NODE, false)).toBe(false)
    expect(integrationNotOff([row(NODE, 'idle', false, 'ai-agent')], NODE, false)).toBe(false)
    expect(integrationNotOff([row(NODE, 'on', false, 'network-node')], NODE, false)).toBe(true)
    expect(integrationNotOff([row(NODE, 'on', false, 'crypto')], NODE, false)).toBe(true)
  })
})

describe('whether the doors of the network and of the secrets serve an integration', () => {
  it('is true only while a row of the integration lets it run, and never for one that has no row at all', () => {
    expect(integrationRuns([row(NODE, 'on')], NODE, true)).toBe(true)
    expect(integrationRuns([row(NODE, 'ask')], NODE, true)).toBe(true)
    expect(integrationRuns([row(NODE, 'off')], NODE, true)).toBe(false)
    expect(integrationRuns([row(NODE, 'off'), row(NODE, 'on')], NODE, true)).toBe(true)
    expect(integrationRuns([], NODE, true)).toBe(false)
    expect(integrationRuns([row(OTHER_NODE, 'on')], NODE, true)).toBe(false)
    expect(integrationNotOff([], NODE, true)).toBe(true)
  })

  it('opens no socket for a host an install is testing, which holds no row, whatever a grant of its principal left behind by an earlier install allows', () => {
    const testing = { principal: NODE, kind: 'install-check' } as const
    expect(hostMayOpen(testing, [], true)).toBe(false)
    expect(hostMayOpen(testing, [row(OTHER_NODE, 'on')], true)).toBe(false)
    expect(hostMayOpen(testing, [row(NODE, 'off')], true)).toBe(false)
  })

  it('opens sockets for a host of an installed integration only while a row lets it run, as the doors do', () => {
    for (const kind of ['installed', 'on-the-fly'] as const) {
      expect(hostMayOpen({ principal: NODE, kind }, [row(NODE, 'on')], true), kind).toBe(true)
      expect(hostMayOpen({ principal: NODE, kind }, [row(NODE, 'off')], true), kind).toBe(false)
      expect(hostMayOpen({ principal: NODE, kind }, [], true), kind).toBe(false)
    }
    expect(hostMayOpen({ principal: NODE, kind: 'installed' }, [row(NODE, 'on', false, 'ai-agent')], false)).toBe(false)
  })

  it('counts an AI agent as running only while it is the one in use and the switch for AI agents is on', () => {
    expect(integrationRuns([row(NODE, 'on', false, 'ai-agent')], NODE, true)).toBe(true)
    expect(integrationRuns([row(NODE, 'idle', false, 'ai-agent')], NODE, true)).toBe(false)
    expect(integrationRuns([row(NODE, 'on', false, 'ai-agent')], NODE, false)).toBe(false)
    expect(integrationRuns([row(NODE, 'on', false, 'network-node')], NODE, false)).toBe(true)
  })
})

describe('the switch tells a host to leave as the row turns off', () => {
  it('in the same call, not at the pool\'s next turn, and the check does not wait for it: a host that does not leave is logged, and the row still says it does not run', async () => {
    const rows: Row[] = [row(NODE, 'on')]
    const sleepAtOnce = vi.fn(async (_principal: string) => { throw new Error('the host did not exit') })
    const logged: string[] = []
    const off = createOffSwitch({ pool: { live: () => [NODE], sleepAtOnce }, installed: () => [NODE], isOn: (principal) => integrationNotOff(rows, principal, true), resumed: vi.fn(), log: (message) => { logged.push(message) } })

    rows[0] = row(NODE, 'off')
    off.settle()
    expect(sleepAtOnce).toHaveBeenCalledWith(NODE)
    await later()

    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain('did not leave')
    expect(integrationRuns(rows, NODE, true)).toBe(false)
  })
})

describe('switching an integration off, or Orivon turning it off', () => {
  it('ends its host with its storage kept, and refuses a code call that lands before the host has exited', async () => {
    const w = world()
    expect((await w.start()).ok).toBe(true)
    w.forks.ports[0]?.arrive({ type: 'ready', provides: [NET] })
    expect(await callCode(w, 1)).toMatchObject({ id: 1, ok: true })

    // The host is slow to leave: its page still sends requests while the browser waits for the exit.
    w.forks.hosts[0]!.destroyOnClose = false
    w.rows[0] = row(NODE, 'off')
    w.off.settle()
    await later()
    expect(w.pool.live()).toEqual([NODE])
    expect(await callCode(w, 2)).toMatchObject({ id: 2, ok: false, code: 'denied' })
    w.forks.ports[0]?.arrive({ type: 'use', id: 3, codes: [NET] })
    await later()
    expect(answerTo(w.forks, 3)).toMatchObject({ id: 3, ok: false, code: 'denied' })

    w.forks.hosts[0]!.gone(0)
    await later()
    expect(w.pool.live()).toEqual([])
    expect(w.forks.hosts[0]?.closes.count).toBe(1)
    expect(w.cleared).toEqual([])
  })

  it('puts the host to sleep at once when it leaves in time, and nothing restarts it on the supervisor\'s backoff', async () => {
    const w = await readyWorld()
    w.rows[0] = row(NODE, 'off')
    w.off.settle()
    await later()
    expect(w.pool.live()).toEqual([])
    expect(w.forks.hosts[0]?.closes.count).toBe(1)
    expect(w.cleared).toEqual([])
    expect(w.forks.fork).toHaveBeenCalledTimes(1)
    expect((await w.start()).ok).toBe(false)
  })

  it('puts the host of an AI agent to sleep when another agent is chosen in its place, and starts none for it while it is idle', async () => {
    const w = await readyWorld()
    w.rows[0] = row(NODE, 'idle', false, 'ai-agent')
    w.off.settle()
    await later()
    expect(w.pool.live()).toEqual([])
    expect(w.cleared).toEqual([])
    expect((await w.start()).ok).toBe(false)

    w.rows[0] = row(NODE, 'on', false, 'ai-agent')
    w.off.settle()
    await later()
    expect(w.resumed).toHaveBeenCalledWith(NODE)
    expect((await w.start()).ok).toBe(true)
  })

  it('puts the host of the agent in use to sleep when the switch for AI agents is turned off, and starts none until it is on again', async () => {
    const w = await readyWorld()
    w.rows[0] = row(NODE, 'on', false, 'ai-agent')
    w.off.settle()
    await later()
    expect(w.pool.live()).toEqual([NODE])

    w.agents.on = false
    w.off.settle()
    await later()
    expect(w.pool.live()).toEqual([])
    expect(w.cleared).toEqual([])
    expect((await w.start()).ok).toBe(false)

    w.agents.on = true
    w.off.settle()
    await later()
    expect(w.resumed).toHaveBeenCalledWith(NODE)
    expect((await w.start()).ok).toBe(true)
  })

  it('leaves the host of an integration with a row still on, and one an install is testing', async () => {
    const w = await readyWorld()
    w.rows.push(row(NODE, 'off'))
    w.off.settle()
    await later()
    expect(w.pool.live()).toEqual([NODE])

    w.rows.length = 0
    w.testing.add(NODE)
    w.off.settle()
    await later()
    expect(w.pool.live()).toEqual([NODE])
    expect(await callCode(w, 4)).toMatchObject({ id: 4, ok: true })
  })

  it('starts the Background hosts again when the row is switched back on, and not before', async () => {
    const w = await readyWorld()
    w.rows[0] = row(NODE, 'off')
    w.off.settle()
    await later()
    w.off.settle()
    expect(w.resumed).not.toHaveBeenCalled()

    w.rows[0] = row(NODE, 'on')
    w.off.settle()
    expect(w.resumed).toHaveBeenCalledTimes(1)
    expect(w.resumed).toHaveBeenCalledWith(NODE)
    w.off.settle()
    expect(w.resumed).toHaveBeenCalledTimes(1)
    expect((await w.start()).ok).toBe(true)
    expect(w.forks.hosts).toHaveLength(2)
  })

  it('starts a host for a row that was already off when the switch was made, once it is switched on', () => {
    const w = world((rows) => { rows[0] = row(NODE, 'off') })
    w.off.settle()
    expect(w.resumed).not.toHaveBeenCalled()
    w.rows[0] = row(NODE, 'on')
    w.off.settle()
    expect(w.resumed).toHaveBeenCalledWith(NODE)
  })

  it('starts a host for a row that was off with no host up, and sleeps nothing for it', async () => {
    const w = world()
    w.rows[0] = row(NODE, 'off')
    w.off.settle()
    await later()
    expect(w.forks.fork).not.toHaveBeenCalled()
    w.rows[0] = row(NODE, 'ask')
    w.off.settle()
    expect(w.resumed).toHaveBeenCalledTimes(1)
  })

  it('does not ask for a start for an integration that was removed while off', async () => {
    const w = await readyWorld()
    w.rows[0] = row(NODE, 'off')
    w.off.settle()
    await later()
    w.off.forget(NODE)
    w.rows[0] = row(NODE, 'on')
    w.off.settle()
    expect(w.resumed).not.toHaveBeenCalled()
  })
})

describe('the channel of a node an install is testing', () => {
  it('may use the browser while the install expects it, though no row of it is on, and not once the install withdraws', async () => {
    const r = rig()
    const forks = forkRig()
    const hub = createChannelHub({
      start: async () => ({ ok: false, reason: 'unknown' }),
      principalOfPort: () => undefined,
      routeOfPort: () => undefined,
      broker: () => r.use,
      router: () => r.router.forBroker,
      declared: () => undefined,
      registry: { functionsFor: () => [], groupsFor: () => [], lookup: () => null },
      strike: () => {},
      mayRun: () => false
    })
    const withdraw = hub.expecting(NODE, { provides: [NET], uses: [NET] })
    const adapter = hub.attach(NODE, forks.fork(specOf(NODE)), undefined, 'install-check')
    await adapter.opened
    forks.ports[0]?.arrive({ type: 'use', id: 1, codes: [NET] })
    expect(answerTo(forks, 1)).toMatchObject({ id: 1, ok: true })
    withdraw()
    forks.ports[0]?.arrive({ type: 'use', id: 2, codes: [NET] })
    expect(answerTo(forks, 2)).toMatchObject({ id: 2, ok: false, code: 'denied' })
  })
})

describe('the channel of the host that tests an update', () => {
  /** A hub over the real use capability, which knows `NODE`'s declaration only: the host of a test has none of its own. */
  const hubOver = (r: ReturnType<typeof rig>): ChannelHub => createChannelHub({
    start: async () => ({ ok: false, reason: 'unknown' }),
    principalOfPort: () => undefined,
    routeOfPort: () => undefined,
    broker: () => r.use,
    router: () => r.router.forBroker,
    declared: (principal) => principal === NODE ? { provides: [NET], uses: [NET] } : undefined,
    registry: { functionsFor: () => [], groupsFor: () => [], lookup: () => null },
    strike: () => {},
    mayRun: (principal) => principal === NODE
  })

  it('is answered as a principal with nothing granted, and the broker is asked nothing of it, while the installed integration of the same id is asked as ever', async () => {
    const r = rig()
    const forks = forkRig()
    const handles = vi.spyOn(r.use, 'handleForPrincipal')
    const authorizes = vi.spyOn(r.use, 'authorizePrincipal')
    const hub = hubOver(r)
    const tested = testPrincipal(ORIGIN, 'node') ?? ''
    expect(tested).not.toBe('')
    hub.expecting(tested, { provides: [NET], uses: [NET] })
    await hub.attach(tested, forks.fork(specOf(tested, { kind: 'install-check' })), undefined, 'install-check').opened
    forks.ports[0]?.arrive({ type: 'use', id: 1, codes: [NET] })
    expect(answerTo(forks, 1)).toMatchObject({ id: 1, ok: true, value: [null] })
    forks.ports[0]?.arrive({ type: 'call-code', id: 2, code: NET, fn: 'getBlockHeight', args: [] })
    await later()
    await later()
    expect(answerTo(forks, 2)).toMatchObject({ id: 2, ok: false, code: 'denied' })
    expect(handles).not.toHaveBeenCalled()
    expect(authorizes).not.toHaveBeenCalled()

    await hub.attach(NODE, forks.fork(specOf(NODE)), undefined, 'installed').opened
    forks.ports[1]?.arrive({ type: 'use', id: 3, codes: [NET] })
    expect(answerTo(forks, 3, 1)).toMatchObject({ id: 3, ok: true, value: [{ code: NET }] })
    expect(handles).toHaveBeenCalledTimes(1)
    expect(handles.mock.calls[0]?.[0]).toBe(NODE)
  })

  it('is still answered by the networks its test brought for the codes it uses, and the broker is asked nothing for them either', async () => {
    const r = rig()
    const forks = forkRig()
    const handles = vi.spyOn(r.use, 'handleForPrincipal')
    const authorizes = vi.spyOn(r.use, 'authorizePrincipal')
    const hub = hubOver(r)
    const tested = testPrincipal(ORIGIN, 'node') ?? ''
    hub.expecting(tested, { provides: [NET], uses: [NET] }, (code) => code === NET ? ['getBlockHeight'] : [], { [NET]: async () => 7 })
    await hub.attach(tested, forks.fork(specOf(tested, { kind: 'install-check' })), undefined, 'install-check').opened
    forks.ports[0]?.arrive({ type: 'use', id: 1, codes: [NET] })
    expect(answerTo(forks, 1)).toMatchObject({ id: 1, ok: true, value: [{ code: NET }] })
    forks.ports[0]?.arrive({ type: 'call-code', id: 2, code: NET, fn: 'getBlockHeight', args: [] })
    await later()
    await later()
    expect(answerTo(forks, 2)).toMatchObject({ id: 2, ok: true, value: 7 })
    expect(handles).not.toHaveBeenCalled()
    expect(authorizes).not.toHaveBeenCalled()
  })
})

describe('an integration with no row at all, such as the one a site runs for itself', () => {
  it('keeps its host through every change of the registry and of the grants, and answers its use and its code calls', async () => {
    const w = world((rows) => { rows.length = 0 })
    expect((await w.start()).ok).toBe(true)
    w.forks.ports[0]?.arrive({ type: 'ready', provides: [NET] })
    expect(await callCode(w, 1)).toMatchObject({ id: 1, ok: true })

    // Rows of other integrations come, are switched off and go, and the grants change: each of those settles the switch.
    w.rows.push(row(OTHER_NODE, 'on'))
    w.off.settle()
    w.rows[0] = row(OTHER_NODE, 'off')
    w.off.settle()
    w.rows.length = 0
    w.off.settle()
    await later()
    expect(w.pool.live()).toEqual([NODE])
    expect(w.forks.hosts[0]?.closes.count).toBe(0)
    expect(w.forks.fork).toHaveBeenCalledTimes(1)
    expect(w.resumed).not.toHaveBeenCalledWith(NODE)
    expect(await callCode(w, 2)).toMatchObject({ id: 2, ok: true })
    w.forks.ports[0]?.arrive({ type: 'use', id: 3, codes: [NET] })
    await later()
    expect(answerTo(w.forks, 3)).toMatchObject({ id: 3, ok: true })
  })
})

async function readyWorld (): Promise<World> {
  const w = world()
  await w.start()
  w.forks.ports[0]?.arrive({ type: 'ready', provides: [NET] })
  return w
}

describe('the door of an AI agent\'s host', () => {
  it('reaches the channel whole: a call is noted once it goes on, and its answer is noted as given', async () => {
    const r = rig()
    const forks = forkRig()
    const seen = { admitted: vi.fn(), asked: vi.fn(), heard: vi.fn() }
    const door: ChannelAgentDoor = {
      mode: () => 'manual',
      declare: async () => {},
      admit: async (call) => { seen.admitted(call) },
      asked: (call) => { seen.asked(call) },
      heard: (call, value) => { seen.heard(call); return value }
    }
    const hub = createChannelHub({
      start: async () => ({ ok: false, reason: 'unknown' }),
      principalOfPort: () => undefined,
      routeOfPort: () => undefined,
      broker: () => r.use,
      router: () => r.router.forBroker,
      declared: () => ({ provides: [NET], uses: [NET] }),
      registry: { functionsFor: () => [], groupsFor: () => [], lookup: () => null },
      strike: () => {},
      mayRun: () => true,
      agent: () => door
    })
    const adapter = hub.attach(NODE, forks.fork(specOf(NODE)), undefined, 'installed')
    await adapter.opened
    forks.ports[0]?.arrive({ type: 'call-code', id: 1, code: NET, fn: 'getBlockHeight', args: [] })
    await later()
    await later()
    expect(answerTo(forks, 1)).toMatchObject({ id: 1, ok: true })
    expect(seen.admitted).toHaveBeenCalledTimes(1)
    expect(seen.asked).toHaveBeenCalledWith({ code: NET, fn: 'getBlockHeight', args: [] })
    expect(seen.heard).toHaveBeenCalledWith(expect.objectContaining({ code: NET, fn: 'getBlockHeight' }))
  })

  it('answers agent.mode with the mode the door reads at the request, and refuses it once the agent is turned off', async () => {
    const r = rig()
    const forks = forkRig()
    let chosen: 'manual' | 'plan' = 'plan'
    let on = true
    const door: ChannelAgentDoor = { mode: () => chosen, declare: async () => {}, admit: async () => {} }
    const hub = createChannelHub({
      start: async () => ({ ok: false, reason: 'unknown' }),
      principalOfPort: () => undefined,
      routeOfPort: () => undefined,
      broker: () => r.use,
      router: () => r.router.forBroker,
      declared: () => ({ provides: [NET], uses: [NET] }),
      registry: { functionsFor: () => [], groupsFor: () => [], lookup: () => null },
      strike: () => {},
      mayRun: () => on,
      agent: () => door
    })
    const adapter = hub.attach(NODE, forks.fork(specOf(NODE)), undefined, 'installed')
    await adapter.opened
    forks.ports[0]?.arrive({ type: 'mode', id: 1 })
    chosen = 'manual'
    forks.ports[0]?.arrive({ type: 'mode', id: 2 })
    await later()
    expect(answerTo(forks, 1)).toMatchObject({ id: 1, ok: true, value: 'plan' })
    expect(answerTo(forks, 2)).toMatchObject({ id: 2, ok: true, value: 'manual' })
    on = false
    forks.ports[0]?.arrive({ type: 'mode', id: 3 })
    await later()
    expect(answerTo(forks, 3)).toMatchObject({ id: 3, ok: false, code: 'denied' })
  })
})

describe('the Account\'s door of a site\'s own integration, through the hub', () => {
  it('reads the person\'s switch on the Account\'s standard: no handle and each call refused while it is off, the door answering again when it is on', async () => {
    const off = new Set<string>()
    const reached: string[] = []
    const r = rig({ account: { offers: () => ['accountGetKey'], call: async () => ({}) }, standardSwitch: { isOn: (moduleCode) => !off.has(moduleCode) } })
    const forks = forkRig()
    const key = new Uint8Array(33).fill(2)
    const hub = createChannelHub({
      start: async () => ({ ok: false, reason: 'unknown' }),
      principalOfPort: () => undefined,
      routeOfPort: () => undefined,
      broker: () => r.use,
      router: () => r.router.forBroker,
      declared: () => ({ provides: [NET], uses: [NET, ACCOUNT_CODE] }),
      registry: { functionsFor: () => [], groupsFor: () => [], lookup: () => null },
      strike: () => {},
      mayRun: () => true,
      accountDoor: () => ({ offers: () => ['accountGetKey'], call: async (call) => { reached.push(call.fn); return { ok: true, publicKey: key } } })
    })
    const adapter = hub.attach(NODE, forks.fork(specOf(NODE)), undefined, 'installed')
    await adapter.opened
    const ask = async (id: number, message: Record<string, unknown>): Promise<unknown> => {
      forks.ports[0]?.arrive({ id, ...message })
      await later()
      await later()
      return answerTo(forks, id)
    }

    expect(await ask(1, { type: 'use', codes: [ACCOUNT_CODE] })).toMatchObject({ ok: true, value: [{ code: ACCOUNT_CODE, functions: ['accountGetKey'] }] })
    expect(await ask(2, { type: 'call-code', code: ACCOUNT_CODE, fn: 'accountGetKey', args: ['', { scheme: 'secp256k1', path: "m/44'/9999'/0'/0/0" }] })).toMatchObject({ ok: true })
    expect(reached).toEqual(['accountGetKey'])

    off.add(ACCOUNT_CODE)
    expect(await ask(3, { type: 'use', codes: [ACCOUNT_CODE] })).toMatchObject({ ok: true, value: [null] })
    expect(await ask(4, { type: 'call-code', code: ACCOUNT_CODE, fn: 'accountGetKey', args: ['', { scheme: 'secp256k1', path: "m/44'/9999'/0'/0/0" }] })).toMatchObject({ ok: false, code: 'unavailable' })
    expect(reached).toEqual(['accountGetKey'])

    off.delete(ACCOUNT_CODE)
    expect(await ask(5, { type: 'call-code', code: ACCOUNT_CODE, fn: 'accountGetKey', args: ['', { scheme: 'secp256k1', path: "m/44'/9999'/0'/0/0" }] })).toMatchObject({ ok: true })
  })
})
