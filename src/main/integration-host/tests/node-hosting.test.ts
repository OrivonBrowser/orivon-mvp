import { describe, expect, it } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { integrationPrincipal, testPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import type { DataGatheringIntegration, NetworkNodeIntegration } from '../../../contracts/index.js'
import type { LoaderStorage } from '../../../loader/index.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { StandardModule } from '../../../standards/module-format.js'
import type { CheckNetworks, NodeRegistry } from '../../integrations/node-hosting.js'
import { ORIGIN } from '../../integrations/tests/support.js'
import type { ChannelHub } from '../channel-hub.js'
import type { InboundCall, IntegrationChannel } from '../channel.js'
import type { AcquireResult, HostSpec } from '../host-pool.js'
import type { HostProcessAdapter } from '../host-process.js'
import { createNodeHosting } from '../node-hosting.js'

const HASH = 'sha256:' + 'b'.repeat(64)
const STORAGE = {} as unknown as LoaderStorage
const declaration: NetworkNodeIntegration = { type: 'network-node', id: 'node', name: 'Node', codes: ['ETH_NET_0_1_READONLY'], entry: 'node.html', uses: [{ code: 'WEB3_SCORE_0_1', optional: true, why: 'to rate the sites a name points at' }] }
/** The installed node's principal, which no check starts, clears or ends. */
const installed = integrationPrincipal(ORIGIN, 'node') as Principal
/** What every check of the node runs under. */
const principal = testPrincipal(ORIGIN, 'node') as Principal
const registry = createStandardRegistry(OFFICIAL_MODULES as readonly StandardModule[])

interface Rig {
  readonly hosting: ReturnType<typeof createNodeHosting>
  readonly events: string[]
  readonly calls: InboundCall[]
  readonly functionsRead: Array<readonly string[]>
  /** The networks each expected host was told its test brought. */
  readonly networksGiven: Array<CheckNetworks | undefined>
}

function rig (over: { start?: AcquireResult, channel?: () => Promise<IntegrationChannel>, end?: () => Promise<void>, answer?: (call: InboundCall) => Promise<unknown>, left?: readonly string[] } = {}): Rig {
  const events: string[] = []
  const calls: InboundCall[] = []
  const functionsRead: Array<readonly string[]> = []
  const networksGiven: Array<CheckNetworks | undefined> = []
  const channel: IntegrationChannel = {
    call: async (call) => { calls.push(call); return await (over.answer ?? (async () => 'answer'))(call) },
    receive: () => {},
    close: () => {},
    forget: () => true, provided: () => [],
    leftOut: async () => new Set(over.left ?? [])
  }
  const hub: Pick<ChannelHub, 'channelFor' | 'expecting'> = {
    expecting: (who, declared, functionsOf, networks) => { networksGiven.push(networks); events.push(`expect ${who} ${declared.provides.join()} | ${declared.uses.join()}`); functionsRead.push(...declared.provides.map((code) => functionsOf?.(code) ?? [])); return () => { events.push('withdraw') } },
    channelFor: async (who) => { events.push(`channel ${who}`); return await (over.channel ?? (async () => channel))() }
  }
  const hosting = createNodeHosting({
    host: () => ({
      startUnderTest: async (spec: HostSpec) => { events.push(`start ${spec.kind} ${spec.entryUrl} egress=${String(spec.egress)}`); return over.start ?? { ok: true, adapter: {} as HostProcessAdapter } },
      end: async (who) => { events.push(`end ${who}`); await over.end?.() }
    }),
    hub: () => hub,
    storage: () => STORAGE,
    registry,
    now: () => 1_000
  })
  return { hosting, events, calls, functionsRead, networksGiven }
}

const CALC = 'CALC_0_1@site.example'
const calcModule = {
  code: CALC,
  groups: { compute: { words: 'x', risk: 1, section: 'read', learns: 'x', privacy: 'x' } },
  functions: { add: { group: 'compute', args: [], result: { kind: 'integer', min: 0, max: 9 }, deadlineMs: 1_234, effect: 'none' } }
}
const componentNode: NetworkNodeIntegration = { type: 'network-node', id: 'wasm', name: 'Wasm', codes: [CALC], hosting: 'component', module: 'node/calc.wasm', hash: 'b'.repeat(64) }

describe('a component node started for the tests of an install', () => {
  /** What the browser reads the code from when the site defines it in the same step: not the registry the node hosting was made with. */
  const siteRegistry = { lookup: () => calcModule, groupsFor: () => ['compute'], functionsFor: () => ['add'], isCoreAnswered: () => false } as unknown as NodeRegistry

  it('is started from the host\'s own document with no network, and is not started for a code the browser knows no function of', async () => {
    const { hosting, events } = rig()
    expect(await hosting.start({ origin: ORIGIN, declaration: componentNode, bundleHash: HASH })).toEqual({ ok: false, reason: 'its declaration gives no page or component to start' })
    expect(events).toEqual([])
    const started = await hosting.start({ origin: ORIGIN, declaration: componentNode, bundleHash: HASH, registry: siteRegistry })
    expect(started.ok).toBe(true)
    expect(events).toEqual([
      `expect ${testPrincipal(ORIGIN, 'wasm')} ${CALC} | `,
      `end ${testPrincipal(ORIGIN, 'wasm')}`,
      `start install-check ${ORIGIN}/.orivon-integration/component.html egress=false`,
      `channel ${testPrincipal(ORIGIN, 'wasm')}`
    ])
  })

  it('gives the channel the functions the site\'s own registry names, not the browser\'s', async () => {
    const { hosting, functionsRead } = rig()
    await hosting.start({ origin: ORIGIN, declaration: componentNode, bundleHash: HASH, registry: siteRegistry })
    expect(functionsRead).toEqual([['add']])
  })

  it('reads the deadline of a function from the registry it was started with', async () => {
    const { hosting, calls } = rig()
    const started = await hosting.start({ origin: ORIGIN, declaration: componentNode, bundleHash: HASH, registry: siteRegistry })
    if (!started.ok) throw new Error('not started')
    await started.invokeFor(CALC)('add', [])
    expect(calls[0]).toMatchObject({ code: CALC, fn: 'add', deadlineAt: 1_000 + 1_234 })
  })
})

describe('the groups a node started for the tests of an install is held to', () => {
  const groups = ['read', 'broadcast']

  it('are the groups its declaration covers, less the ones the node left out whole', async () => {
    const whole = await rig().hosting.start({ origin: ORIGIN, declaration, bundleHash: HASH })
    const partial = await rig({ left: ['sendRawTransaction'] }).hosting.start({ origin: ORIGIN, declaration, bundleHash: HASH })
    if (!whole.ok || !partial.ok) throw new Error('not started')
    expect(await whole.answeredGroups?.('ETH_NET_0_1', groups)).toEqual(groups)
    expect(await partial.answeredGroups?.('ETH_NET_0_1', groups)).toEqual(['read'])
  })

  it('keep a group of which the node gave any function, and every group of a code the registry does not hold', async () => {
    const started = await rig({ left: ['getBalance', 'sendRawTransaction'] }).hosting.start({ origin: ORIGIN, declaration, bundleHash: HASH })
    if (!started.ok) throw new Error('not started')
    expect(await started.answeredGroups?.('ETH_NET_0_1', groups)).toEqual(['read'])
    expect(await started.answeredGroups?.('NOTHING_0_1@site.example', ['a'])).toEqual(['a'])
  })
})

describe('a page node started for the tests of an install', () => {
  it('is expected before its host is forked, started from the declared entry with no network, and reached through its channel', async () => {
    const { hosting, events } = rig()
    const started = await hosting.start({ origin: ORIGIN, declaration, bundleHash: HASH })
    expect(started.ok).toBe(true)
    expect(events).toEqual([
      `expect ${principal} ETH_NET_0_1_READONLY | WEB3_SCORE_0_1`,
      `end ${principal}`,
      `start install-check ${ORIGIN}/node.html egress=false`,
      `channel ${principal}`
    ])
  })

  it('tells the hub the networks its test brought before the host is forked, and none when the test brought none', async () => {
    const chain: CheckNetworks = { ETH_NET_0_1_READONLY: async () => 1 }
    const brought = rig()
    await brought.hosting.start({ origin: ORIGIN, declaration, bundleHash: HASH, networks: chain })
    expect(brought.networksGiven).toEqual([chain])
    const none = rig()
    await none.hosting.start({ origin: ORIGIN, declaration, bundleHash: HASH })
    expect(none.networksGiven).toEqual([undefined])
  })

  it('is started with the network its declaration declares, so a page that holds the network to run starts', async () => {
    const { hosting, events } = rig()
    const reaching: NetworkNodeIntegration = { ...declaration, capabilities: { net: { tcp: { listen: { local: ['4001'] } }, https: { connect: ['node.example:443'] } } } }
    const started = await hosting.start({ origin: ORIGIN, declaration: reaching, bundleHash: HASH })
    expect(started.ok).toBe(true)
    expect(events).toContain(`start install-check ${ORIGIN}/node.html egress=true`)
  })

  it('calls the module code with the deadline of the function, as a call the node itself has no part in', async () => {
    const { hosting, calls } = rig()
    const started = await hosting.start({ origin: ORIGIN, declaration, bundleHash: HASH })
    if (!started.ok) throw new Error('not started')
    await expect(started.invokeFor('ETH_NET_0_1_READONLY')('getBalance', ['not an address'])).resolves.toBe('answer')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ code: 'ETH_NET_0_1', fn: 'getBalance', args: ['not an address'], depth: 1, deadlineAt: 1_000 + 15_000, serves: { caller: principal, depth: 1 } })
  })

  it('hands the vectors the code the node reported, not a collapse of it', async () => {
    const { hosting } = rig({ answer: async () => { throw fail('limit', 'the node says so') } })
    const started = await hosting.start({ origin: ORIGIN, declaration, bundleHash: HASH })
    if (!started.ok) throw new Error('not started')
    await expect(started.invokeFor('ETH_NET_0_1_READONLY')('getLogs', [{}])).rejects.toMatchObject({ code: 'limit' })
  })

  it('ends its host, withdraws what was expected and withdraws the calls in flight when the install is done with it', async () => {
    const { hosting, events, calls } = rig({ answer: async (call) => await new Promise((_resolve, reject) => { call.signal.addEventListener('abort', () => { reject(fail('closed', 'withdrawn')) }) }) })
    const started = await hosting.start({ origin: ORIGIN, declaration, bundleHash: HASH })
    if (!started.ok) throw new Error('not started')
    const hanging = started.invokeFor('ETH_NET_0_1_READONLY')('getBalance', ['x'])
    hanging.catch(() => {})
    await started.end()
    await expect(hanging).rejects.toMatchObject({ code: 'closed' })
    expect(calls[0]?.signal.aborted).toBe(true)
    expect(events.slice(-2)).toEqual([`end ${principal}`, 'withdraw'])
  })

  it('withdraws what was expected even when the host does not leave, and says it did not', async () => {
    // The first end is the clearing before the host starts: it is the check's own end, after the vectors, that does not finish.
    let ends = 0
    const { hosting, events } = rig({ end: async () => { ends += 1; if (ends > 1) throw new Error('did not exit') } })
    const started = await hosting.start({ origin: ORIGIN, declaration, bundleHash: HASH })
    if (!started.ok) throw new Error('not started')
    await expect(started.end()).rejects.toThrow('did not exit')
    expect(events.at(-1)).toBe('withdraw')
  })

  it('is not started when the pool refuses it, and nothing is left running or expected', async () => {
    const { hosting, events } = rig({ start: { ok: false, reason: 'closed' } })
    expect(await hosting.start({ origin: ORIGIN, declaration, bundleHash: HASH })).toEqual({ ok: false, reason: 'closed' })
    expect(events.slice(-2)).toEqual([`end ${principal}`, 'withdraw'])
  })

  it('is ended again when its channel cannot be had', async () => {
    const { hosting, events } = rig({ channel: async () => { throw fail('unavailable', 'no channel') } })
    expect(await hosting.start({ origin: ORIGIN, declaration, bundleHash: HASH })).toMatchObject({ ok: false })
    expect(events.slice(-2)).toEqual([`end ${principal}`, 'withdraw'])
  })

  it('is not started for a node that names no page, or when the browser has no host to start it in', async () => {
    const { hosting } = rig()
    const { entry: _entry, ...bare } = declaration
    expect(await hosting.start({ origin: ORIGIN, declaration: bare, bundleHash: HASH })).toEqual({ ok: false, reason: 'its declaration gives no page or component to start' })
    const none = createNodeHosting({ host: () => undefined, hub: () => undefined, storage: () => STORAGE, registry })
    expect(await none.start({ origin: ORIGIN, declaration, bundleHash: HASH })).toEqual({ ok: false, reason: 'the pool of hosts is not published yet' })
    const noHub = createNodeHosting({ host: () => ({ startUnderTest: async () => ({ ok: true }) as never, end: async () => undefined }), hub: () => undefined, storage: () => STORAGE, registry })
    expect(await noHub.start({ origin: ORIGIN, declaration, bundleHash: HASH })).toEqual({ ok: false, reason: 'the channels of the hosted integrations are not published yet' })
  })

  it('makes no hub before the pool of hosts exists, so the hub is first made with the pool up', async () => {
    let made = 0
    const none = createNodeHosting({ host: () => undefined, hub: () => { made += 1; return undefined }, storage: () => STORAGE, registry })
    expect(await none.start({ origin: ORIGIN, declaration, bundleHash: HASH })).toEqual({ ok: false, reason: 'the pool of hosts is not published yet' })
    expect(made).toBe(0)
  })
})

describe('a data source that runs as a page, started for the tests of an install', () => {
  const source: DataGatheringIntegration = { type: 'data-gathering', id: 'source', name: 'Source', records: ['arw'], entry: 'source.html' }
  const sourcePrincipal = testPrincipal(ORIGIN, 'source') as Principal

  it('is started the same way: expected before the fork, from the declared entry, with no network', async () => {
    const { hosting, events } = rig()
    expect((await hosting.start({ origin: ORIGIN, declaration: source, bundleHash: HASH })).ok).toBe(true)
    expect(events).toEqual([
      `expect ${sourcePrincipal} DATA_GATHERING_0_1 | `,
      `end ${sourcePrincipal}`,
      `start install-check ${ORIGIN}/source.html egress=false`,
      `channel ${sourcePrincipal}`
    ])
  })

  it('reaches mount through the channel with the deadline the module gives it, and hands the vector the code the page reported', async () => {
    const { hosting, calls } = rig({ answer: async () => { throw fail('invalid', 'not a transaction id') } })
    const started = await hosting.start({ origin: ORIGIN, declaration: source, bundleHash: HASH })
    if (!started.ok) throw new Error('not started')
    await expect(started.invokeFor('DATA_GATHERING_0_1')('mount', ['arw', 'not a transaction id', 'k'])).rejects.toMatchObject({ code: 'invalid' })
    expect(calls[0]).toMatchObject({ code: 'DATA_GATHERING_0_1', fn: 'mount', depth: 1, deadlineAt: 1_000 + 30_000 })
  })
})

describe('a node started for the tests of an install or an update', () => {
  it('runs and ends under an identity of its own, so the installed node\'s principal is never ended', async () => {
    const { hosting, events } = rig()
    const started = await hosting.start({ origin: ORIGIN, declaration, bundleHash: HASH })
    expect(started.ok).toBe(true)
    if (started.ok) await started.end()
    const own = testPrincipal(ORIGIN, 'node')
    expect(own).not.toBeNull()
    expect(own).not.toBe(installed)
    expect(events).toContain(`end ${String(own)}`)
    expect(events).not.toContain(`end ${installed}`)
  })
})

describe('a node started for the tests of an install, after a crash left its test session behind', () => {
  const tested = testPrincipal(ORIGIN, 'node') ?? ''

  it('finds the session of the test principal empty when its host starts, and leaves the installed integration\'s session alone', async () => {
    // What each session holds: the installed integration's own, and what a check that crashed left in the test's.
    const sessions = new Map<string, string>([[installed, 'the person\'s data'], [tested, 'left by a crash']])
    const seen: Array<string | undefined> = []
    const hosting = createNodeHosting({
      host: () => ({
        startUnderTest: async (spec: HostSpec) => { seen.push(sessions.get(spec.principal)); sessions.set(spec.principal, 'written by the check'); return { ok: true as const, adapter: {} as HostProcessAdapter } },
        end: async (who) => { sessions.delete(who) }
      }),
      hub: () => ({ expecting: () => () => {}, channelFor: async () => ({}) as IntegrationChannel }),
      storage: () => STORAGE,
      registry,
      now: () => 1_000
    })
    const started = await hosting.start({ origin: ORIGIN, declaration, bundleHash: HASH })
    expect(started.ok).toBe(true)
    expect(seen).toEqual([undefined])
    expect(sessions.get(installed)).toBe('the person\'s data')
    if (started.ok) await started.end()
    expect(sessions.has(tested)).toBe(false)
    expect(sessions.get(installed)).toBe('the person\'s data')
  })

  it('ends the test principal before its host starts', async () => {
    const test = rig()
    await test.hosting.start({ origin: ORIGIN, declaration, bundleHash: HASH })
    expect(test.events.filter((event) => event.startsWith('end ') || event.startsWith('start '))).toEqual([`end ${tested}`, `start install-check ${ORIGIN}/node.html egress=false`])
  })

  it('refuses the check, starts no host and withdraws what was expected when the session cannot be cleared', async () => {
    const { hosting, events } = rig({ end: async () => { throw new Error('did not exit') } })
    expect(await hosting.start({ origin: ORIGIN, declaration, bundleHash: HASH })).toEqual({ ok: false, reason: 'did not exit' })
    expect(events.some((event) => event.startsWith('start '))).toBe(false)
    expect(events.at(-1)).toBe('withdraw')
  })
})

describe('a node started for the tests of an install while a part of the host is not published yet', () => {
  const pool = { startUnderTest: async () => ({ ok: true as const, adapter: {} as HostProcessAdapter }), end: async () => {} }
  const channels: Pick<ChannelHub, 'channelFor' | 'expecting'> = { expecting: () => () => {}, channelFor: async () => ({}) as IntegrationChannel }
  const start = async (host: typeof pool | undefined, hub: typeof channels | undefined) =>
    await createNodeHosting({ host: () => host, hub: () => hub, storage: () => STORAGE, registry, now: () => 1_000 }).start({ origin: ORIGIN, declaration, bundleHash: HASH })

  it('says which part it is, so a refusal of the first start of a profile names it', async () => {
    expect(await start(undefined, channels)).toEqual({ ok: false, reason: 'the pool of hosts is not published yet' })
    expect(await start(pool, undefined)).toEqual({ ok: false, reason: 'the channels of the hosted integrations are not published yet' })
  })
})
