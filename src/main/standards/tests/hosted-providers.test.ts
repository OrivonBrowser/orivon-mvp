import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { ORIGIN, OTHER_ORIGIN, builtIn, installed, nodeDeclaration, profile, resolverDeclaration } from '../../integrations/tests/support.js'

/** A node that declares a socket kind, so it opens connections of its own and its answers are checked against the website's tunnel. */
const withNet = (declaration: Integration): Integration => ({ ...declaration, capabilities: { net: { https: { connect: ['node.example:443'] } } } })
/** A node that also declares a port to listen on: it holds a port of its own, so it has one route. */
const withListen = (declaration: Integration): Integration => ({ ...declaration, capabilities: { net: { ...declaration.capabilities?.net, tcp: { listen: { local: ['4001'] } } } } })
import type { AcquireResult } from '../../integration-host/host-pool.js'
import type { HostProcessAdapter } from '../../integration-host/host-process.js'
import type { SubsystemContext } from '../../registry.js'
import { createHostedProviders, hostedChannelsOf, ownRouteOnly } from '../hosted-providers.js'
import { createIntegrationProvider } from '../integration-provider.js'
import type { IntegrationChannel } from '../../integration-host/channel.js'
import type { TunnelKind } from '../../route/route-state.js'
import { setTabTunnelSource } from '../../route/tab-tunnel.js'
import { createStandardsService } from '../standards-service.js'
import { createAgentModeStore } from '../../agent-floor/mode-store.js'
import { modeOf, seatAgentAsks, seatAgentModes } from '../../agent-floor/seat.js'
import type { AgentAsks } from '../../agent-floor/gate.js'
import { agentSwitchChanged, seatAgentSwitch } from '../../integrations/agent-switch.js'

const READ = 'ETH_NET_0_1_READONLY'
const PRINCIPAL = integrationPrincipal(ORIGIN, 'mine') ?? ''
const OTHER = integrationPrincipal(ORIGIN, 'other') ?? ''

interface Document {
  readonly adapter: HostProcessAdapter
  readonly sent: unknown[]
  deliver: (message: unknown) => void
  exit: () => void
}

/** What the pool forks: the few members of an adapter that the channel's hub uses, with a port it can be told apart by. */
function document (): Document {
  const listeners: { message: Array<(message: unknown) => void>, exit: Array<(code: number) => void> } = { message: [], exit: [] }
  const sent: unknown[] = []
  const adapter = {
    port: { name: 'main end' },
    exited: false,
    pid: 4242,
    opened: Promise.resolve({ ok: true }),
    on: (event: 'message' | 'exit', listener: never) => { (listeners[event] as unknown[]).push(listener) },
    postMessage: (message: unknown) => { sent.push(message) },
    kill: () => {}
  } as unknown as HostProcessAdapter
  return { adapter, sent, deliver: (message) => { listeners.message.forEach((listener) => { listener(message) }) }, exit: () => { listeners.exit.forEach((listener) => { listener(0) }) } }
}

/** What the route hub answers for an origin: the apps routed, the profile a website runs in, and the tunnel each origin's traffic goes through. */
interface Routes {
  readonly apps?: readonly string[]
  readonly profiles?: Readonly<Record<string, string>>
  readonly kinds?: Readonly<Record<string, string>>
  /** The tunnel each integration's own host leaves by on the person's setting alone, where a proxy of the system moves it: what `kinds` says when left out. */
  readonly bySetting?: Readonly<Record<string, string>>
}

/** The host a principal is started as, when a test has a document for each: its own host, or its instance on `route`. */
interface HostDocument { readonly principal: Principal, readonly adapter: HostProcessAdapter, readonly route?: TunnelKind }

function setup (options: { ownerOfPort?: Principal | undefined, routes?: Routes, listens?: boolean, authorized?: true, hosts?: readonly HostDocument[] } = {}) {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  service.seedBuiltIns([builtIn('helios', 'network-node', READ, { provides: [READ] })])
  service.install(installed(options.listens === true ? withListen(withNet(nodeDeclaration('mine', [READ]))) : withNet(nodeDeclaration('mine', [READ])), READ))
  const standards = createStandardsService({ now: Date.now })
  const doc = document()
  const observers: Array<(principal: Principal, adapter: HostProcessAdapter, route?: TunnelKind) => unknown> = []
  const started: Principal[] = []
  const startedRoutes: Array<'nym' | 'socks5' | 'integration' | undefined> = []
  let routeStarted: 'nym' | 'socks5' | 'integration' | undefined
  const lacks: Array<{ principal: Principal, code: string, missing: readonly string[] }> = []
  const log: string[] = []
  const levels: string[] = []
  const ctx = {
    integrations: service,
    broker: { use: { handleForPrincipal: () => null, authorizePrincipal: (caller: Principal, code: string, fn: string) => { if (options.authorized !== true) throw new Error('not reached'); return { caller, code, fn, deadlineAt: Infinity, stillGranted: () => true, signal: new AbortController().signal, release: () => {} } }, checkResult: () => true, standardOff: () => false, requireStandardOn: () => {} } },
    ...(options.routes === undefined ? {} : {
      routes: {
        hub: {
          isApp: (origin: string) => options.routes?.apps?.includes(origin) === true,
          isRouted: (origin: string) => options.routes?.apps?.includes(origin) === true || options.routes?.kinds?.[origin] !== undefined,
          profileFor: (origin: string) => options.routes?.profiles?.[origin],
          kindOf: (origin: string) => options.routes?.kinds?.[origin],
          // An integration's own host leaves where its offering origin does; the test's integrations are all offered from `ORIGIN`.
          hostKindOf: (principal: string) => options.routes?.kinds?.[principal.slice('integration:'.length, principal.indexOf('#'))],
          hostKindBySetting: (principal: string) => (options.routes?.bySetting ?? options.routes?.kinds)?.[principal.slice('integration:'.length, principal.indexOf('#'))]
        }
      }
    }),
    integrationHost: {
      onFork: (observer: (principal: Principal, adapter: HostProcessAdapter, route?: TunnelKind) => unknown) => { observers.push(observer) },
      functionsFrom: () => {},
      lifetime: {
        noteLack: (principal: Principal, code: string, missing: readonly string[]) => { lacks.push({ principal, code, missing }) },
        backgroundEnded: () => {},
        strike: (principal: Principal, _kind: string, reason: string) => { log.push(`[integration-host] ${principal}: ${reason}`) }
      },
      start: async (principal: Principal, route?: 'nym' | 'socks5' | 'integration'): Promise<AcquireResult> => { started.push(principal); startedRoutes.push(route); routeStarted = route; return { ok: true, adapter: options.hosts?.find((host) => host.principal === principal && host.route === route)?.adapter ?? doc.adapter } },
      principalOfPort: (port: unknown) => options.hosts?.find((host) => host.adapter.port === port)?.principal ?? ('ownerOfPort' in options ? options.ownerOfPort : PRINCIPAL),
      routeOfPort: (port: unknown) => { const held = options.hosts?.find((host) => host.adapter.port === port); return held === undefined ? routeStarted : held.route }
    }
  } as unknown as SubsystemContext
  const hosted = createHostedProviders(ctx, standards, (message, level) => { log.push(message); levels.push(level ?? 'warn') })
  const row = (id: string) => service.entries().find((entry) => entry.id === `${ORIGIN}#${id}`)
  return { hosted, standards, doc, observers, started, startedRoutes, lacks, log, levels, row, service }
}

describe('the providers of integrations that run in a host of their own', () => {
  it('make one for an installed page declaration, named by its principal and answering the module codes it provides', () => {
    const { hosted, row } = setup()
    const provider = hosted.providerFor(row('mine') ?? (() => { throw new Error('no row') })())
    expect(provider).toMatchObject({ id: PRINCIPAL, name: 'MINE', codes: ['ETH_NET_0_1'] })
    expect(provider?.where).toBe('a hidden page of site.example')
  })

  it('answer the groups of a code that the declaration provides, so a node declared for the read profile is never asked to send', () => {
    const { hosted, service } = setup()
    expect(service.install(installed(nodeDeclaration('wide', [READ, 'ETH_NET_0_1']), READ)).ok).toBe(true)
    expect(service.install(installed(nodeDeclaration('both', [READ, 'BTC_NET_0_1']), READ)).ok).toBe(true)
    const providerOf = (id: string) => hosted.providerFor(service.entries().find((entry) => entry.id === `${ORIGIN}#${id}`)!)
    expect(providerOf('mine')?.groups).toEqual({ ETH_NET_0_1: ['read'] })
    expect(providerOf('wide')?.groups).toEqual({ ETH_NET_0_1: ['read', 'broadcast'] })
    expect(providerOf('both')?.groups).toEqual({ ETH_NET_0_1: ['read'], BTC_NET_0_1: ['read', 'broadcast'] })
  })

  it('make none for a built-in, and none for a declaration that provides no code', () => {
    const { hosted, service } = setup()
    const builtin = service.entries().find((entry) => entry.builtIn)
    expect(builtin === undefined ? 'no built-in' : hosted.providerFor(builtin)).toBeUndefined()
    const tunnel = { type: 'tunnel', id: 'tun', name: 'TUN', kinds: ['tcp'] } as const
    expect(service.install(installed(tunnel, 'browser')).ok).toBe(true)
    const row = service.entries().find((entry) => entry.id === `${ORIGIN}#tun`)
    expect(row).toBeDefined()
    expect(hosted.providerFor(row!)).toBeUndefined()
  })

  it('make one for an installed component declaration, answering the codes it provides with a definer as they are spelt', () => {
    const { hosted, service } = setup()
    const component = { ...nodeDeclaration('wasm', ['CALC_0_1@site.eth']), hosting: 'component' } as const
    expect(service.install(installed(component, 'CALC_0_1@site.eth')).ok).toBe(true)
    const row = service.entries().find((entry) => entry.id === `${ORIGIN}#wasm`)
    expect(row).toBeDefined()
    expect(hosted.providerFor(row!)).toMatchObject({ id: integrationPrincipal(ORIGIN, 'wasm'), name: 'WASM', codes: ['CALC_0_1@site.eth'], where: 'a hidden program of site.example' })
  })
})

describe('the channel of a host', () => {
  it('is made when the pool forks the host, reads what the document says first, and is found for the integration whose port it is', async () => {
    const { hosted, doc, observers, started, standards } = setup()
    expect(observers).toHaveLength(1)
    observers[0]?.(PRINCIPAL, doc.adapter)
    doc.deliver({ type: 'ready', provides: [READ] })
    const channel = await hosted.hub.channelFor(PRINCIPAL)
    expect(started).toEqual([PRINCIPAL])
    expect(channel.provided()).toEqual([READ])
    expect(hostedChannelsOf(standards)).toBe(hosted.hub)
  })

  it('tells the integration\'s lifetime what its document lacks of a group it gave in part, and takes the note back once a document provides the code whole', () => {
    const { doc, observers, lacks } = setup()
    observers[0]?.(PRINCIPAL, doc.adapter)
    doc.deliver({ type: 'lacks', code: READ, missing: ['getProof'] })
    doc.deliver({ type: 'ready', provides: [READ] })
    expect(lacks).toEqual([{ principal: PRINCIPAL, code: READ, missing: ['getProof'] }])
    const again = setup()
    again.observers[0]?.(PRINCIPAL, again.doc.adapter)
    again.doc.deliver({ type: 'ready', provides: [READ] })
    expect(again.lacks).toEqual([{ principal: PRINCIPAL, code: READ, missing: [] }])
  })

  it('is closed when the host exits, so a call to it ends', async () => {
    const { hosted, doc, observers } = setup()
    observers[0]?.(PRINCIPAL, doc.adapter)
    doc.deliver({ type: 'ready', provides: [READ] })
    const channel = await hosted.hub.channelFor(PRINCIPAL)
    const asked = channel.call({ code: 'ETH_NET_0_1', fn: 'chainId', args: [], depth: 1, deadlineAt: Date.now() + 10_000, signal: new AbortController().signal, serves: { caller: 'https://asker.test', depth: 1, deadlineAt: Date.now() + 10_000 } })
    asked.catch(() => {})
    doc.exit()
    await expect(asked).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('is not handed out for a port the pool did not bind to the integration asked for', async () => {
    const { hosted, doc, observers } = setup({ ownerOfPort: OTHER })
    observers[0]?.(PRINCIPAL, doc.adapter)
    await expect(hosted.hub.channelFor(PRINCIPAL)).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('is not made for a host whose integration is not installed, and says so', async () => {
    const { hosted, doc, observers, log } = setup()
    observers[0]?.(integrationPrincipal(ORIGIN, 'gone') ?? '', doc.adapter)
    expect(log.join()).toContain('has no channel')
    await expect(hosted.hub.channelFor(PRINCIPAL)).rejects.toMatchObject({ code: 'unavailable' })
  })
})

describe('the channel of a node an install is testing', () => {
  const TESTED = integrationPrincipal(ORIGIN, 'tested') ?? ''

  it('is made from what the install expects of it, before any row of it exists, and not once the expectation is withdrawn', () => {
    const { hosted, doc, observers, log } = setup()
    const withdraw = hosted.hub.expecting(TESTED, { provides: [READ], uses: [] })
    observers[0]?.(TESTED, doc.adapter)
    expect(log.join()).not.toContain('has no channel')
    withdraw()
    observers[0]?.(TESTED, document().adapter)
    expect(log.join()).toContain('has no channel')
  })

  it('answers a call by the functions the install names for a code, where the browser\'s own standards do not hold it yet', async () => {
    const call = (hosted: ReturnType<typeof setup>['hosted']) => hosted.hub.channelFor(TESTED).then((channel) => channel.call({ code: 'ETH_NET_0_1', fn: 'definedByTheSite', args: [], depth: 1, deadlineAt: Date.now() + 50, signal: new AbortController().signal, serves: { caller: 'https://asker.test', depth: 1, deadlineAt: Date.now() + 50 } }))
    const named = setup({ ownerOfPort: TESTED })
    named.hosted.hub.expecting(TESTED, { provides: [READ], uses: [] }, (code) => code === READ ? ['definedByTheSite'] : [])
    named.observers[0]?.(TESTED, named.doc.adapter)
    named.doc.deliver({ type: 'ready', provides: [READ] })
    void call(named.hosted).catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(named.doc.sent).toContainEqual(expect.objectContaining({ type: 'call', code: READ, fn: 'definedByTheSite' }))
    const unnamed = setup({ ownerOfPort: TESTED })
    unnamed.hosted.hub.expecting(TESTED, { provides: [READ], uses: [] })
    unnamed.observers[0]?.(TESTED, unnamed.doc.adapter)
    unnamed.doc.deliver({ type: 'ready', provides: [READ] })
    await expect(call(unnamed.hosted)).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('writes what its functions refuse as the install\'s check, and the refusals of the installed integration as failures', async () => {
    const refuse = async (principal: Principal, expected: boolean) => {
      const { hosted, doc, observers, log, levels } = setup({ ownerOfPort: principal })
      const fn = 'chainId'
      if (expected) hosted.hub.expecting(principal, { provides: [READ], uses: [] })
      observers[0]?.(principal, doc.adapter)
      doc.deliver({ type: 'ready', provides: [READ] })
      const asked = hosted.hub.channelFor(principal).then(async (channel) => await channel.call({ code: 'ETH_NET_0_1', fn, args: [], depth: 1, deadlineAt: Date.now() + 1_000, signal: new AbortController().signal, serves: { caller: 'https://asker.test', depth: 1, deadlineAt: Date.now() + 1_000 } }))
      asked.catch(() => {})
      await new Promise((resolve) => setTimeout(resolve, 10))
      const call = doc.sent.find((message) => (message as { type?: unknown }).type === 'call') as { id: number } | undefined
      doc.deliver({ type: 'reply', id: call?.id ?? 0, ok: false, code: 'invalid' })
      await expect(asked).rejects.toMatchObject({ code: 'invalid' })
      return { log, levels, fn }
    }
    const checked = await refuse(TESTED, true)
    expect(checked.log.filter((line) => line.includes('refused'))).toEqual([`[integration-host] ${TESTED} (install check) ${READ}.${checked.fn} refused (invalid)`])
    expect(checked.levels.at(-1)).toBe('log')
    const installedOne = await refuse(PRINCIPAL, false)
    expect(installedOne.log.filter((line) => line.includes('failed'))).toEqual([`[integration-host] ${PRINCIPAL} ${READ}.${installedOne.fn} failed (invalid)`])
    expect(installedOne.levels.at(-1)).toBe('warn')
  })

  it('leaves the declaration of an installed integration to the registry, and a later expectation of the same principal alone', () => {
    const { hosted, doc, observers, log } = setup()
    const first = hosted.hub.expecting(TESTED, { provides: [READ], uses: [] })
    const second = hosted.hub.expecting(TESTED, { provides: [READ], uses: [] })
    first()
    observers[0]?.(TESTED, doc.adapter)
    expect(log.join()).not.toContain('has no channel')
    second()
    observers[0]?.(PRINCIPAL, document().adapter)
    expect(log.join()).not.toContain('has no channel')
  })
})

describe('a call the tunnel of its party cannot carry', () => {
  const SHOP = 'https://shop.example'
  const APP = 'https://app.example'
  const OPEN = 'https://open.example'
  const never = new AbortController().signal
  /** The route of the host the last call was sent to: the tunnel of an instance, none for the integration's own host. */
  let routeAsked: 'nym' | 'socks5' | 'integration' | undefined

  /** The router's walk over the one hosted provider, with the host ready: whether the host was asked, and what the page is told. */
  async function asked (routes: Routes | undefined, who: { readonly caller: string, readonly onBehalfOf?: string, readonly sender?: number, readonly tunnel?: 'nym' | 'socks5' | 'integration' }, declaration: 'node' | 'listening-node' | 'resolver' | 'plain-resolver' = 'node') {
    const isNode = declaration === 'node' || declaration === 'listening-node'
    const made = setup({ ...(routes === undefined ? {} : { routes }), ownerOfPort: integrationPrincipal(ORIGIN, isNode ? 'mine' : 'res') ?? '', ...(declaration === 'listening-node' ? { listens: true } : {}) })
    if (!isNode) {
      const resolver = declaration === 'resolver' ? { ...resolverDeclaration('res', ['.sol']), uses: [{ code: 'ETH_NET_0_1', why: 'reads the chain' }] } as const : resolverDeclaration('res', ['.sol'])
      expect(made.service.install(installed(resolver, '.sol')).ok).toBe(true)
    }
    const id = isNode ? 'mine' : 'res'
    const entry = made.row(id)
    const provider = entry === undefined ? undefined : made.hosted.providerFor(entry)
    if (provider === undefined) throw new Error('no provider')
    made.standards.providers.add(provider)
    made.observers[0]?.(provider.id, made.doc.adapter)
    made.doc.deliver({ type: 'ready', provides: provider.codes.includes('NAMES_0_1') ? ['NAMES_0_1'] : [READ] })
    const code = isNode ? 'ETH_NET_0_1' : 'NAMES_0_1'
    const walk = who.onBehalfOf === undefined
      ? made.standards.router.forBroker.call({ caller: who.caller, depth: 1, deadlineAt: Date.now() + 5_000, code, fn: isNode ? 'chainId' : 'resolve', args: isNode ? [] : ['shop.sol'] }, never)
      : made.standards.router.callInternal(who.caller, code, isNode ? 'chainId' : 'resolve', isNode ? [] : ['shop.sol'], { onBehalfOf: who.onBehalfOf, ...(who.sender === undefined ? {} : { sender: who.sender }), ...(who.tunnel === undefined ? {} : { tunnel: who.tunnel }) })
    const outcome = walk.then(() => 'answered', (error: { code?: string }) => error.code ?? 'failed')
    await new Promise((resolve) => setTimeout(resolve, 20))
    const sent = made.doc.sent.filter((message) => (message as { type?: string }).type === 'call')
    if (sent.length > 0) made.doc.deliver({ type: 'reply', id: (sent[0] as { id: number }).id, ok: true, value: isNode ? 1 : { ownerDefault: null, records: [{ type: 'https', value: 'https://shop.example' }], provenance: { by: 'x', proven: false } } })
    routeAsked = made.startedRoutes.at(-1)
    return { reached: sent.length > 0, outcome: await outcome }
  }

  it('answers what an instance asks on its own behalf on the instance\'s route: the provider of the code it reads through is its instance on that tunnel, never its own host, which may be direct', async () => {
    const made = setup({ routes: {}, authorized: true, ownerOfPort: integrationPrincipal(ORIGIN, 'mine') ?? '' })
    const resolver = { ...resolverDeclaration('res', ['.sol']), uses: [{ code: 'ETH_NET_0_1', why: 'reads the chain' }] } as const
    expect(made.service.install(installed(resolver, '.sol')).ok).toBe(true)
    const nodeEntry = made.row('mine')
    const resolverEntry = made.row('res')
    const nodeProvider = nodeEntry === undefined ? undefined : made.hosted.providerFor(nodeEntry)
    if (nodeProvider === undefined || resolverEntry === undefined) throw new Error('no provider')
    made.standards.providers.add(nodeProvider)
    made.observers[0]?.(nodeProvider.id, made.doc.adapter)
    made.doc.deliver({ type: 'ready', provides: [READ] })
    // The resolver's host is an instance on a SOCKS5 route: the pool tells the hub so when it forks it.
    const instance = document()
    made.observers[0]?.(integrationPrincipal(ORIGIN, 'res') ?? '', instance.adapter, 'socks5')
    instance.deliver({ type: 'ready', provides: [] })
    instance.deliver({ type: 'call-code', id: 5, code: 'ETH_NET_0_1', fn: 'chainId', args: [] })
    await new Promise((resolve) => setTimeout(resolve, 20))
    const sent = made.doc.sent.filter((message) => (message as { type?: string }).type === 'call')
    expect(sent).toHaveLength(1)
    expect(made.startedRoutes).toEqual(['socks5'])
    made.doc.deliver({ type: 'reply', id: (sent[0] as { id: number }).id, ok: true, value: 1 })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(instance.sent.filter((message) => (message as { type?: string }).type === 'answer')).toEqual([{ type: 'answer', id: 5, ok: true, value: 1 }])
  })

  it('answers what the own host asks on its own behalf by the own host: no route is put on it', async () => {
    const made = setup({ routes: {}, authorized: true, ownerOfPort: integrationPrincipal(ORIGIN, 'mine') ?? '' })
    const resolver = { ...resolverDeclaration('res', ['.sol']), uses: [{ code: 'ETH_NET_0_1', why: 'reads the chain' }] } as const
    expect(made.service.install(installed(resolver, '.sol')).ok).toBe(true)
    const nodeEntry = made.row('mine')
    const nodeProvider = nodeEntry === undefined ? undefined : made.hosted.providerFor(nodeEntry)
    if (nodeProvider === undefined) throw new Error('no provider')
    made.standards.providers.add(nodeProvider)
    made.observers[0]?.(nodeProvider.id, made.doc.adapter)
    made.doc.deliver({ type: 'ready', provides: [READ] })
    const own = document()
    made.observers[0]?.(integrationPrincipal(ORIGIN, 'res') ?? '', own.adapter)
    own.deliver({ type: 'ready', provides: [] })
    own.deliver({ type: 'call-code', id: 5, code: 'ETH_NET_0_1', fn: 'chainId', args: [] })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(made.doc.sent.filter((message) => (message as { type?: string }).type === 'call')).toHaveLength(1)
    expect(made.startedRoutes).toEqual([undefined])
  })

  /** A node answering ETH_NET and a resolver that reads through it, each with a document for its own host and for its instance on the tunnels asked for. */
  function resolverRig (tunnels: readonly TunnelKind[], options: { routes?: Routes, resolver?: (declaration: Integration) => Integration, resolverOrigin?: string } = {}) {
    const resolverOrigin = options.resolverOrigin ?? ORIGIN
    const nodeP = integrationPrincipal(ORIGIN, 'mine') ?? ''
    const resolverP = integrationPrincipal(resolverOrigin, 'res') ?? ''
    const nodes = { own: document(), on: Object.fromEntries(tunnels.map((tunnel) => [tunnel, document()])) as Record<string, Document> }
    const resolvers = { own: document(), on: Object.fromEntries(tunnels.map((tunnel) => [tunnel, document()])) as Record<string, Document> }
    const hosts: HostDocument[] = [
      { principal: nodeP, adapter: nodes.own.adapter },
      { principal: resolverP, adapter: resolvers.own.adapter },
      ...tunnels.flatMap((tunnel): HostDocument[] => [{ principal: nodeP, adapter: nodes.on[tunnel]?.adapter as HostProcessAdapter, route: tunnel }, { principal: resolverP, adapter: resolvers.on[tunnel]?.adapter as HostProcessAdapter, route: tunnel }])
    ]
    const made = setup({ routes: options.routes ?? {}, authorized: true, ownerOfPort: nodeP, hosts })
    const resolver = (options.resolver ?? ((declaration) => declaration))({ ...resolverDeclaration('res', ['.sol']), uses: [{ code: 'ETH_NET_0_1', why: 'reads the chain' }] } as Integration)
    expect(made.service.install(installed(resolver, '.sol', resolverOrigin)).ok).toBe(true)
    const nodeEntry = made.row('mine')
    const resolverEntry = made.service.entries().find((entry) => entry.id === `${resolverOrigin}#res`)
    const nodeProvider = nodeEntry === undefined ? undefined : made.hosted.providerFor(nodeEntry)
    const resolverProvider = resolverEntry === undefined ? undefined : made.hosted.providerFor(resolverEntry)
    if (nodeProvider === undefined || resolverProvider === undefined) throw new Error('no provider')
    made.standards.providers.add(nodeProvider)
    made.standards.providers.add(resolverProvider)
    const up = (host: Document, principal: Principal, provides: string[], route?: TunnelKind): void => {
      made.observers[0]?.(principal, host.adapter, route)
      host.deliver({ type: 'ready', provides })
    }
    up(nodes.own, nodeP, [READ])
    up(resolvers.own, resolverP, ['NAMES_0_1'])
    for (const tunnel of tunnels) {
      up(nodes.on[tunnel] as Document, nodeP, [READ], tunnel)
      up(resolvers.on[tunnel] as Document, resolverP, ['NAMES_0_1'], tunnel)
    }
    const calls = (host: Document): Array<{ id: number }> => host.sent.filter((message) => (message as { type?: string }).type === 'call') as Array<{ id: number }>
    const answers = (host: Document): unknown[] => host.sent.filter((message) => (message as { type?: string }).type === 'answer')
    const settle = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 20)) }
    /** The name `shop.sol` asked for a website: in `tunnel`'s profile, or in none. */
    const walk = async (tunnel?: TunnelKind): Promise<void> => {
      const done = made.standards.router.callInternal('internal:verifier', 'NAMES_0_1', 'resolve', ['shop.sol'], { onBehalfOf: 'load of shop.sol', ...(tunnel === undefined ? {} : { tunnel }) })
      done.catch(() => {})
      await settle()
    }
    const routesOf = (principal: Principal): Array<TunnelKind | undefined> => made.started.flatMap((started, index) => started === principal ? [made.startedRoutes[index]] : [])
    return { made, nodeP, resolverP, nodes, resolvers, calls, answers, settle, walk, routesOf }
  }

  it('answers the name of a tunnelled website by the resolver\'s instance on that tunnel, and what the instance asks, with or without naming the call, is asked of the node\'s instance on it: nothing is read on the direct route', async () => {
    const r = resolverRig(['nym'])
    await r.walk('nym')
    expect(r.calls(r.resolvers.own), 'the resolver\'s own host, which may leave directly, is not asked').toHaveLength(0)
    const answering = r.calls(r.resolvers.on.nym as Document)
    expect(answering).toHaveLength(1)
    const instance = r.resolvers.on.nym as Document
    instance.deliver({ type: 'call-code', id: 5, code: 'ETH_NET_0_1', fn: 'chainId', args: [] })
    instance.deliver({ type: 'call-code', id: 6, code: 'ETH_NET_0_1', fn: 'chainId', args: [], serving: answering[0]?.id })
    await r.settle()
    expect(r.calls(r.nodes.on.nym as Document), 'both requests are asked of the node on the tunnel').toHaveLength(2)
    expect(r.calls(r.nodes.own)).toHaveLength(0)
    expect(r.routesOf(r.resolverP)).toEqual(['nym'])
    expect(r.routesOf(r.nodeP)).toEqual(['nym', 'nym'])
  })

  it('answers the name of an untunnelled website by the resolver\'s own host, as before', async () => {
    const r = resolverRig(['nym'])
    await r.walk()
    expect(r.calls(r.resolvers.own)).toHaveLength(1)
    expect(r.calls(r.resolvers.on.nym as Document)).toHaveLength(0)
    expect(r.routesOf(r.resolverP)).toEqual([undefined])
  })

  it('starts an instance for each tunnel and shares none: two tunnels\' websites are answered by two hosts, and neither by the own host', async () => {
    const r = resolverRig(['nym', 'socks5'])
    await r.walk('nym')
    await r.walk('socks5')
    expect(r.calls(r.resolvers.on.nym as Document)).toHaveLength(1)
    expect(r.calls(r.resolvers.on.socks5 as Document)).toHaveLength(1)
    expect(r.calls(r.resolvers.own)).toHaveLength(0)
    expect(r.routesOf(r.resolverP)).toEqual(['nym', 'socks5'])
    const nym = r.resolvers.on.nym as Document
    nym.deliver({ type: 'call-code', id: 5, code: 'ETH_NET_0_1', fn: 'chainId', args: [] })
    await r.settle()
    expect(r.calls(r.nodes.on.nym as Document), 'the nym instance asks the nym node').toHaveLength(1)
    expect(r.calls(r.nodes.on.socks5 as Document), 'and not the other tunnel\'s').toHaveLength(0)
  })

  it('is answered by the resolver\'s instance even when the resolver\'s own route leaves by the tunnel of the call, and what the instance asks stays on that tunnel once the own route moves while it answers', async () => {
    const kinds: Record<string, string> = { [ORIGIN]: 'nym' }
    const r = resolverRig(['nym'], { routes: { kinds } })
    await r.walk('nym')
    expect(r.calls(r.resolvers.own), 'the own host leaves by the tunnel too, and still answers no call in it: its request on its own behalf carries no tunnel').toHaveLength(0)
    expect(r.calls(r.resolvers.on.nym as Document)).toHaveLength(1)
    const instance = r.resolvers.on.nym as Document
    instance.deliver({ type: 'call-code', id: 5, code: 'ETH_NET_0_1', fn: 'chainId', args: [] })
    await r.settle()
    expect(r.calls(r.nodes.own), 'the node is offered from the same site, so its own host leaves by the tunnel and answers').toHaveLength(1)
    delete kinds[ORIGIN]
    instance.deliver({ type: 'call-code', id: 6, code: 'ETH_NET_0_1', fn: 'chainId', args: [] })
    await r.settle()
    expect(r.answers(instance), 'the instance\'s route does not move with the own host\'s: nothing it asks is refused').toEqual([])
    expect(r.calls(r.nodes.own), 'the node\'s own host now leaves directly, and is asked no more').toHaveLength(1)
    expect(r.calls(r.nodes.on.nym as Document), 'what the instance asks after the move is asked of the node on the tunnel').toHaveLength(1)
  })

  it('never lets a resolver\'s own host answer a tunnelled name when it is on the whole browser\'s tunnel and the node is offered from another site: the node does not take the resolver\'s own route for the tunnel\'s', async () => {
    const r = resolverRig(['nym'], { resolverOrigin: OTHER_ORIGIN, routes: { kinds: { [OTHER_ORIGIN]: 'nym' } } })
    await r.walk('nym')
    const answering = [r.resolvers.own, r.resolvers.on.nym as Document].find((host) => r.calls(host).length > 0)
    expect(answering, 'a host answered').toBeDefined()
    answering?.deliver({ type: 'call-code', id: 5, code: 'ETH_NET_0_1', fn: 'chainId', args: [] })
    await r.settle()
    expect(r.calls(r.nodes.own), 'a request made on the resolver\'s own behalf while it answers a tunnelled name reaches no node that leaves directly').toHaveLength(0)
    expect(r.calls(r.resolvers.own)).toHaveLength(0)
    expect(r.calls(r.resolvers.on.nym as Document)).toHaveLength(1)
    expect(r.calls(r.nodes.on.nym as Document)).toHaveLength(1)
  })

  it('keeps the own host to the calls that serve no tunnel: a request inside one is made on no tunnel and one inside a tunnelled name is made on its instance\'s, whichever host leaves by the tunnel', async () => {
    const r = resolverRig(['nym'], { resolverOrigin: OTHER_ORIGIN, routes: { kinds: { [OTHER_ORIGIN]: 'nym' } } })
    await r.walk()
    await r.walk('nym')
    const plain = r.calls(r.resolvers.own)
    const tunnelled = r.calls(r.resolvers.on.nym as Document)
    expect(plain, 'the own host answers the name that serves no tunnel, and only it').toHaveLength(1)
    expect(tunnelled, 'the instance answers the tunnelled one').toHaveLength(1)
    r.resolvers.own.deliver({ type: 'call-code', id: 5, code: 'ETH_NET_0_1', fn: 'chainId', args: [], serving: plain[0]?.id })
    ;(r.resolvers.on.nym as Document).deliver({ type: 'call-code', id: 6, code: 'ETH_NET_0_1', fn: 'chainId', args: [], serving: tunnelled[0]?.id })
    ;(r.resolvers.on.nym as Document).deliver({ type: 'call-code', id: 7, code: 'ETH_NET_0_1', fn: 'chainId', args: [] })
    await r.settle()
    expect(r.calls(r.nodes.own), 'the request inside the untunnelled name goes to the node as it did').toHaveLength(1)
    expect(r.calls(r.nodes.on.nym as Document), 'both of the instance\'s go to the node on the tunnel').toHaveLength(2)
  })

  it('refuses a name a tunnelled website asked of a resolver that holds a port of its own, which has one route and no instance on a tunnel, and says why', async () => {
    const r = resolverRig(['nym'], { resolver: (declaration) => withListen(declaration) })
    await r.walk('nym')
    expect(r.calls(r.resolvers.own)).toHaveLength(0)
    expect(r.calls(r.resolvers.on.nym as Document)).toHaveLength(0)
    expect(r.routesOf(r.resolverP)).toEqual([])
    expect(r.made.log.join('\n')).toContain('declares a port to listen on, so it has one route')
  })

  it('answers the name of a tunnelled website by the instance of a resolver that declares a socket and calls no code, whose sockets would otherwise leave from this computer', async () => {
    const r = resolverRig(['nym'], { resolver: (declaration) => ({ ...withNet(declaration), uses: [] }) })
    await r.walk('nym')
    expect(r.calls(r.resolvers.own)).toHaveLength(0)
    expect(r.calls(r.resolvers.on.nym as Document)).toHaveLength(1)
    expect(r.routesOf(r.resolverP)).toEqual(['nym'])
  })

  it('says once in the log that a name was answered on a tunnel\'s instance, and why the own host did not answer', async () => {
    const r = resolverRig(['nym'])
    await r.walk('nym')
    await r.walk('nym')
    const said = r.made.log.filter((line) => line.includes('from its instance on that tunnel'))
    expect(said).toHaveLength(1)
    expect(said[0]).toContain('answers a call in the nym tunnel from its instance on that tunnel: its own host answers no call in a tunnel')
    expect(r.made.levels.at(r.made.log.indexOf(said[0] ?? ''))).toBe('log')
  })

  it('is refused for a node that declares a port to listen on, "the node has one route": no instance is made, the node is not asked, and the router walks on', async () => {
    const routes: Routes = { profiles: { [SHOP]: 'nym' } }
    expect(await asked(routes, { caller: SHOP }, 'listening-node')).toEqual({ reached: false, outcome: 'unavailable' })
    expect(routeAsked).toBeUndefined()
    expect(await asked(routes, { caller: 'internal:verifier', onBehalfOf: SHOP }, 'listening-node')).toEqual({ reached: false, outcome: 'unavailable' })
    expect(await asked({ profiles: { [SHOP]: 'nym' }, kinds: { [ORIGIN]: 'socks5' } }, { caller: SHOP }, 'listening-node')).toEqual({ reached: false, outcome: 'unavailable' })
    expect(await asked({}, { caller: 'internal:verifier', onBehalfOf: 'load of shop.sol', tunnel: 'nym' }, 'listening-node')).toEqual({ reached: false, outcome: 'unavailable' })
  })

  it('answers a node that declares a port to listen on by its own host, for a website on no tunnel and for one on the tunnel the node leaves by', async () => {
    expect(await asked({}, { caller: SHOP }, 'listening-node')).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBeUndefined()
    expect(await asked({ profiles: { [SHOP]: 'nym' }, kinds: { [ORIGIN]: 'nym' } }, { caller: SHOP }, 'listening-node')).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBeUndefined()
  })

  it('is answered by an instance of the node on that tunnel\'s route for a website on a tunnel the node does not leave by, never by the node\'s own host', async () => {
    const routes: Routes = { profiles: { [SHOP]: 'nym' } }
    expect(await asked(routes, { caller: SHOP })).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBe('nym')
    expect(await asked(routes, { caller: 'internal:verifier', onBehalfOf: SHOP })).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBe('nym')
    expect(await asked({ profiles: { [SHOP]: 'nym' }, kinds: { [ORIGIN]: 'socks5' } }, { caller: SHOP })).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBe('nym')
  })

  it('is answered by the node\'s own host when its site leaves by that same tunnel, and for a website that is on no tunnel', async () => {
    expect(await asked({ profiles: { [SHOP]: 'nym' }, kinds: { [ORIGIN]: 'nym' } }, { caller: SHOP })).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBeUndefined()
    expect(await asked({ profiles: { [OPEN]: 'direct' } }, { caller: OPEN })).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBeUndefined()
    expect(await asked({}, { caller: OPEN })).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBeUndefined()
  })

  it('is answered by an instance on the website\'s tunnel while the own host is on that tunnel only because a proxy of the system applies, since the proxy may go before the call ends', async () => {
    const routes: Routes = { profiles: { [SHOP]: 'nym' }, kinds: { [ORIGIN]: 'nym' }, bySetting: {} }
    expect(await asked(routes, { caller: SHOP })).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBe('nym')
    expect(await asked({ ...routes, bySetting: { [ORIGIN]: 'nym' } }, { caller: SHOP })).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked, 'the setting itself puts the own host on that tunnel').toBeUndefined()
  })

  it('is answered by an instance on the tunnel of a tab\'s choice for a website that has no tunnel of its own, and by the own host for a tab with no choice', async () => {
    setTabTunnelSource({ choiceOfContents: (id) => id === 7 ? 'nym' : undefined, kindShowing: () => undefined, choiceShowing: () => undefined })
    try {
      expect(await asked({}, { caller: 'internal:verifier', onBehalfOf: SHOP, sender: 7 })).toEqual({ reached: true, outcome: 'answered' })
      expect(routeAsked).toBe('nym')
      expect(await asked({ kinds: { [ORIGIN]: 'nym' } }, { caller: 'internal:verifier', onBehalfOf: SHOP, sender: 7 })).toEqual({ reached: true, outcome: 'answered' })
      expect(routeAsked).toBeUndefined()
      expect(await asked({}, { caller: 'internal:verifier', onBehalfOf: SHOP, sender: 8 })).toEqual({ reached: true, outcome: 'answered' })
      expect(routeAsked).toBeUndefined()
    } finally {
      setTabTunnelSource(undefined)
    }
  })

  it('is asked of no host when its two parties are on two tunnels, which no one instance serves', async () => {
    const routes: Routes = { profiles: { [SHOP]: 'nym' } }
    expect(await asked(routes, { caller: 'internal:verifier', onBehalfOf: SHOP, tunnel: 'socks5' })).toEqual({ reached: false, outcome: 'unavailable' })
  })

  it('is not sent to a node for an app the person routed, whatever route the node has', async () => {
    const routes: Routes = { apps: [APP], kinds: { [APP]: 'nym', [ORIGIN]: 'nym' } }
    expect(await asked(routes, { caller: APP })).toEqual({ reached: false, outcome: 'unavailable' })
    expect(await asked(routes, { caller: 'internal:verifier', onBehalfOf: APP })).toEqual({ reached: false, outcome: 'unavailable' })
  })

  it('is looked at for a node and for a name resolver that opens a connection or calls a code, and not for a resolver that sends nothing out and calls no code: a resolver\'s request on its own behalf leaves by its host\'s route, so a tunnelled website\'s name is answered by its instance on that tunnel', async () => {
    const routes: Routes = { profiles: { [SHOP]: 'nym' } }
    expect(await asked(routes, { caller: SHOP }, 'node')).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBe('nym')
    expect(await asked(routes, { caller: SHOP }, 'resolver')).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBe('nym')
    expect(await asked(routes, { caller: SHOP }, 'plain-resolver')).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBeUndefined()
    expect(await asked({ profiles: { [SHOP]: 'nym' }, kinds: { [ORIGIN]: 'nym' } }, { caller: SHOP }, 'resolver'), 'a resolver\'s own route on the tunnel does not make its own host answer: its request on its own behalf carries no tunnel').toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBe('nym')
  })

  it('serves the walk of a tunnelled site to a resolver that calls a code by its instance on the walk\'s tunnel, whichever route its own host leaves by, and to a resolver that sends nothing by its own host', async () => {
    const walk = { caller: 'internal:verifier', onBehalfOf: 'load of shop.sol', tunnel: 'nym' } as const
    expect(await asked({}, walk, 'resolver')).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBe('nym')
    expect(await asked({ kinds: { [ORIGIN]: 'socks5' } }, walk, 'resolver')).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBe('nym')
    expect(await asked({ kinds: { [ORIGIN]: 'nym' } }, walk, 'resolver'), 'its own route leaves by the tunnel, and its instance still answers').toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBe('nym')
    expect(await asked({}, walk, 'plain-resolver')).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBeUndefined()
  })

  /** A hosted row of a type that is no node and no resolver, asked one call that serves the load of a website: the route of the host it went to, and whether any host was asked. */
  async function askedRow (declaration: Integration, call: { readonly code: string, readonly fn: string, readonly args: readonly unknown[] }, tunnel: TunnelKind | undefined): Promise<{ readonly route: TunnelKind | undefined, readonly reached: boolean }> {
    const made = setup({ routes: {}, ownerOfPort: integrationPrincipal(ORIGIN, declaration.id) ?? '' })
    const installedRow = made.service.install(installed(declaration, declaration.type === 'protocol' ? 'x' : declaration.type))
    expect(installedRow.ok, JSON.stringify(installedRow)).toBe(true)
    const entry = made.service.entries().find((each) => each.id === `${ORIGIN}#${declaration.id}`)
    const provider = entry === undefined ? undefined : made.hosted.providerFor(entry)
    if (provider === undefined) throw new Error('no provider')
    made.standards.providers.add(provider)
    made.observers[0]?.(provider.id, made.doc.adapter)
    made.doc.deliver({ type: 'ready', provides: [call.code] })
    const walk = made.standards.router.callInternal('internal:verifier', call.code, call.fn, [...call.args], { onBehalfOf: 'load of shop.sol', ...(tunnel === undefined ? {} : { tunnel }) })
    walk.catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, 20))
    return { route: made.startedRoutes.at(-1), reached: made.doc.sent.some((message) => (message as { type?: string }).type === 'call') }
  }
  const SCORE = { code: 'WEB3_SCORE_0_1', fn: 'websiteScore', args: ['shop.sol'] } as const
  const FACILITATE = { code: 'FACILITATOR_0_1', fn: 'status', args: ['0x1'] } as const
  const PROTOCOL = { code: 'PROTOCOL_0_1', fn: 'canonical', args: ['x', 'shop'] } as const
  const scorer = { type: 'web3-score', id: 'rows', name: 'ROWS', hosting: 'page', entry: 'score.html' } as unknown as Integration
  const payer = { type: 'payment', id: 'rows', name: 'ROWS', hosting: 'page', entry: 'pay.html', legs: ['atomic-swap:BTC>XMR'] } as unknown as Integration
  const scheme = { type: 'protocol', id: 'rows', name: 'ROWS', hosting: 'page', entry: 'scheme.html', schemes: ['x'] } as unknown as Integration

  it('checks a row of any type that opens a socket of its own, not only the types that reach a network: a payment and a score that serve a tunnelled website are answered by their instance on that tunnel', async () => {
    expect(await askedRow(withNet(payer), FACILITATE, 'nym')).toEqual({ route: 'nym', reached: true })
    expect(await askedRow(payer, FACILITATE, 'nym'), 'a payment that declares no socket sends nothing out and is asked as before').toEqual({ route: undefined, reached: true })
    expect(await askedRow(scorer, SCORE, 'nym'), 'a score is a type that acts as a site does: it opens connections whatever it declares').toEqual({ route: 'nym', reached: true })
    expect(await askedRow(scorer, SCORE, undefined), 'and a website on no tunnel is answered by its own host').toEqual({ route: undefined, reached: true })
  })

  it('checks a row of a protocol that calls a code and declares no socket, since the address a tunnelled website opened reaches it: it is answered by its instance on that tunnel', async () => {
    const uses = { ...scheme, uses: [{ code: 'ETH_NET_0_1', why: 'reads the chain' }] } as unknown as Integration
    expect(await askedRow(uses, PROTOCOL, 'nym')).toEqual({ route: 'nym', reached: true })
    expect(await askedRow(scheme, PROTOCOL, 'nym'), 'one that calls no code and declares no socket sends nothing out').toEqual({ route: undefined, reached: true })
    expect(await askedRow(withNet(scheme), PROTOCOL, 'nym')).toEqual({ route: 'nym', reached: true })
  })

  /** A site's own resolver (`onTheFly`) asked the name `shop.sol` by a call of a page: whether its host was asked, on which route, and what the router heard. */
  async function askedSiteOwn (hostLeavesBy: TunnelKind | undefined, routes: Routes, who: { readonly sender?: number }) {
    const made = setup({ routes })
    const principal = integrationPrincipal(SHOP, 'own') ?? ''
    const ctx = { routes: { hub: { isApp: () => false, isRouted: () => false, profileFor: (origin: string) => routes.profiles?.[origin], hostKindBySetting: () => hostLeavesBy } } } as unknown as SubsystemContext
    const reached: Array<TunnelKind | undefined> = []
    const channel = { call: async () => ({ ownerDefault: null, records: [{ type: 'https', value: SHOP }], provenance: { by: 'x', proven: false } }) } as unknown as IntegrationChannel
    const provider = createIntegrationProvider({
      principal, name: 'OWN', where: 'a hidden page of shop.example', codes: ['NAMES_0_1'], keys: ['.sol'],
      channelFor: async (_principal, route) => { reached.push(route); return channel },
      partiesOf: (context) => made.standards.router.partiesOf(context), registry: made.standards.view, strike: () => {},
      serves: ownRouteOnly(ctx, principal, (line) => { made.log.push(line) })
    })
    made.standards.providers.add(provider)
    const outcome = await made.standards.router.callInternal('internal:verifier', 'NAMES_0_1', 'resolve', ['shop.sol'], { onBehalfOf: SHOP, ...(who.sender === undefined ? {} : { sender: who.sender }) }).then(() => 'answered', (error: { code?: string }) => error.code ?? 'failed')
    return { reached, outcome, log: made.log.join('\n') }
  }

  it('is refused by a site\'s own resolver, before its host is asked, for a call in a tab the person tunnelled when its host leaves by another route, so the walk goes on to a provider that has an instance: nothing it opens leaves directly', async () => {
    setTabTunnelSource({ choiceOfContents: (id) => id === 7 ? 'nym' : undefined, kindShowing: () => undefined, choiceShowing: () => undefined })
    try {
      const refused = await askedSiteOwn(undefined, {}, { sender: 7 })
      expect(refused.outcome).toBe('unavailable')
      expect(refused.reached, 'its host is not started for a call it may not answer').toEqual([])
      expect(refused.log).toContain('it runs for its site alone, so it has no instance on that tunnel')
      expect(await askedSiteOwn('socks5', {}, { sender: 7 }), 'a host on another tunnel is no better').toMatchObject({ outcome: 'unavailable', reached: [] })
      expect(await askedSiteOwn('nym', {}, { sender: 7 }), 'its host leaves by the tab\'s tunnel: it answers').toMatchObject({ outcome: 'answered', reached: [undefined] })
      expect(await askedSiteOwn(undefined, {}, { sender: 8 }), 'a tab with no choice').toMatchObject({ outcome: 'answered', reached: [undefined] })
      expect(await askedSiteOwn(undefined, {}, {}), 'a call no tab made').toMatchObject({ outcome: 'answered', reached: [undefined] })
    } finally {
      setTabTunnelSource(undefined)
    }
  })

  it('keeps a node with servers of its own to the tunnel of the walk it is asked for: its own host answers a walk in the tunnel it leaves by, an instance on that tunnel answers one in any other, and its own host serves a walk that is in no tunnel', async () => {
    const walk = { caller: 'internal:verifier', onBehalfOf: 'load of shop.sol', tunnel: 'nym' } as const
    expect(await asked({}, walk)).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBe('nym')
    expect(await asked({ kinds: { [ORIGIN]: 'socks5' } }, walk)).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBe('nym')
    expect(await asked({ kinds: { [ORIGIN]: 'nym' } }, walk)).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBeUndefined()
    expect(await asked({}, { caller: 'internal:verifier', onBehalfOf: 'load of shop.sol' })).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBeUndefined()
  })
})

describe('the channel of an AI agent\'s host', () => {
  const agent = { type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'agent.html', panel: 'panel.html', uses: [{ code: 'IPFS_0_1', why: 'Keeps a note.' }] } as const
  const AGENT = integrationPrincipal(ORIGIN, 'helper') ?? ''
  const PLAN = [{ code: 'IPFS_0_1', fn: 'add', why: 'Keep the note' }]
  const answersOf = (sent: readonly unknown[]): unknown[] => sent.filter((message) => (message as { type?: unknown }).type === 'answer')

  afterEach(() => {
    seatAgentAsks(undefined)
    seatAgentSwitch({ get: () => false, set: () => {} })
    agentSwitchChanged()
  })

  function agentRig (answer: 'go' | 'not-now') {
    const cards: unknown[] = []
    const asks: AgentAsks = { planCard: async (card) => { cards.push(card); return answer }, confirm: async () => 'confirm' }
    seatAgentAsks(asks)
    seatAgentSwitch({ get: () => true, set: () => {} })
    const made = setup({ ownerOfPort: AGENT as Principal })
    expect(made.service.install(installed(agent, 'ai-agent')).ok).toBe(true)
    made.observers[0]?.(AGENT as Principal, made.doc.adapter)
    return { ...made, cards }
  }

  it('draws the plan card for a plan the agent declares, from the registry\'s record of what it is, and answers when the person goes ahead', async () => {
    const { doc, cards } = agentRig('go')
    doc.deliver({ type: 'plan', id: 1, steps: PLAN })
    await vi.waitFor(() => { expect(answersOf(doc.sent)).toHaveLength(1) })
    expect(answersOf(doc.sent)).toEqual([{ type: 'answer', id: 1, ok: true, value: undefined }])
    expect(cards).toHaveLength(1)
    expect(cards[0]).toMatchObject({ agent: 'Helper', changed: false })
  })

  it('answers denied to a plan the person does not accept', async () => {
    const { doc } = agentRig('not-now')
    doc.deliver({ type: 'plan', id: 1, steps: PLAN })
    await vi.waitFor(() => { expect(answersOf(doc.sent)).toHaveLength(1) })
    expect(answersOf(doc.sent)).toEqual([{ type: 'answer', id: 1, ok: false, code: 'denied' }])
  })

  describe('in the mode the person chose for it', () => {
    afterEach(() => { seatAgentModes(undefined) })

    const seated = (mode: 'plan' | 'auto'): void => {
      const store = createAgentModeStore({ path: join(mkdtempSync(join(tmpdir(), 'orivon-hosted-modes-')), 'agent-modes.json'), isAgent: (principal) => principal === AGENT })
      seatAgentModes(store)
      expect(store.setMode(AGENT, mode).ok).toBe(true)
    }

    it('reads the mode at the plan: in Plan the card has the three presses, and the third moves the agent to Edit automatically in the seated store', async () => {
      const cards: Array<{ mode?: string }> = []
      seatAgentAsks({ planCard: async (card) => { cards.push(card); return 'go-edits' }, confirm: async () => 'confirm' })
      seatAgentSwitch({ get: () => true, set: () => {} })
      const made = setup({ ownerOfPort: AGENT as Principal })
      expect(made.service.install(installed(agent, 'ai-agent')).ok).toBe(true)
      made.observers[0]?.(AGENT as Principal, made.doc.adapter)
      seated('plan')
      made.doc.deliver({ type: 'plan', id: 1, steps: [{ code: 'IPFS_0_1', fn: 'get', why: 'Read' }] })
      await vi.waitFor(() => { expect(answersOf(made.doc.sent)).toHaveLength(1) })
      expect(answersOf(made.doc.sent)).toEqual([{ type: 'answer', id: 1, ok: true, value: undefined }])
      expect(cards).toHaveLength(1)
      expect(cards[0]?.mode).toBe('plan')
      expect(modeOf(AGENT)).toBe('edits')
    })

    it('answers a plan in Auto with no card, and leaves the mode as it was', async () => {
      const cards: unknown[] = []
      seatAgentAsks({ planCard: async (card) => { cards.push(card); return 'go' }, confirm: async () => 'confirm' })
      seatAgentSwitch({ get: () => true, set: () => {} })
      const made = setup({ ownerOfPort: AGENT as Principal })
      expect(made.service.install(installed(agent, 'ai-agent')).ok).toBe(true)
      made.observers[0]?.(AGENT as Principal, made.doc.adapter)
      seated('auto')
      made.doc.deliver({ type: 'plan', id: 1, steps: PLAN })
      await vi.waitFor(() => { expect(answersOf(made.doc.sent)).toHaveLength(1) })
      expect(answersOf(made.doc.sent)).toEqual([{ type: 'answer', id: 1, ok: true, value: undefined }])
      expect(cards).toEqual([])
      expect(modeOf(AGENT)).toBe('auto')
    })
  })

  describe('agent.mode', () => {
    afterEach(() => { seatAgentModes(undefined) })

    function modeRig () {
      const store = createAgentModeStore({ path: join(mkdtempSync(join(tmpdir(), 'orivon-hosted-modes-')), 'agent-modes.json'), isAgent: (principal) => principal === AGENT })
      seatAgentModes(store)
      seatAgentSwitch({ get: () => true, set: () => {} })
      const made = setup({ ownerOfPort: AGENT as Principal })
      expect(made.service.install(installed(agent, 'ai-agent')).ok).toBe(true)
      made.observers[0]?.(AGENT as Principal, made.doc.adapter)
      return { ...made, store }
    }
    const valuesOf = (sent: readonly unknown[]): unknown[] => answersOf(sent).map((answer) => (answer as { value?: unknown }).value)

    it('answers the mode the seat holds for this agent, read at each request, and sets nothing', async () => {
      const { doc, store } = modeRig()
      doc.deliver({ type: 'mode', id: 1 })
      await vi.waitFor(() => { expect(answersOf(doc.sent)).toHaveLength(1) })
      expect(store.setMode(AGENT, 'plan').ok).toBe(true)
      doc.deliver({ type: 'mode', id: 2 })
      await vi.waitFor(() => { expect(answersOf(doc.sent)).toHaveLength(2) })
      expect(store.setMode(AGENT, 'edits').ok).toBe(true)
      doc.deliver({ type: 'mode', id: 3 })
      await vi.waitFor(() => { expect(answersOf(doc.sent)).toHaveLength(3) })
      expect(valuesOf(doc.sent)).toEqual(['manual', 'plan', 'edits'])
      expect(modeOf(AGENT)).toBe('edits')
    })

    it('answers Manual while the seat holds no store, as the gate treats the agent', async () => {
      const { doc } = modeRig()
      seatAgentModes(undefined)
      doc.deliver({ type: 'mode', id: 1 })
      await vi.waitFor(() => { expect(answersOf(doc.sent)).toHaveLength(1) })
      expect(valuesOf(doc.sent)).toEqual(['manual'])
    })

    it('refuses a host whose row is no agent\'s with denied and a line in the log, and answers it no mode', async () => {
      seatAgentModes(createAgentModeStore({ path: join(mkdtempSync(join(tmpdir(), 'orivon-hosted-modes-')), 'agent-modes.json'), isAgent: () => true }))
      const { doc, observers, log } = setup()
      observers[0]?.(PRINCIPAL, doc.adapter)
      doc.deliver({ type: 'mode', id: 1 })
      await vi.waitFor(() => { expect(answersOf(doc.sent)).toHaveLength(1) })
      expect(answersOf(doc.sent)).toEqual([{ type: 'answer', id: 1, ok: false, code: 'denied' }])
      expect(log.some((line) => line.includes('not an AI agent'))).toBe(true)
    })
  })

  it('refuses a plan from a host whose row is no agent\'s, whatever it says of itself, and asks the person nothing', async () => {
    const cards: unknown[] = []
    seatAgentAsks({ planCard: async (card) => { cards.push(card); return 'go' }, confirm: async () => 'confirm' })
    const { doc, observers, log } = setup()
    observers[0]?.(PRINCIPAL, doc.adapter)
    doc.deliver({ type: 'plan', id: 1, steps: [{ code: READ, fn: 'chainId', why: 'x' }] })
    await vi.waitFor(() => { expect(answersOf(doc.sent)).toHaveLength(1) })
    expect(answersOf(doc.sent)).toEqual([{ type: 'answer', id: 1, ok: false, code: 'denied' }])
    expect(cards).toEqual([])
    expect(log.some((line) => line.includes('not an AI agent'))).toBe(true)
  })
})

describe('a document that leaves a whole group out of a code it provides', () => {
  const WIDE = integrationPrincipal(ORIGIN, 'wide') ?? ''
  const ETH = 'ETH_NET_0_1'
  const never = new AbortController().signal

  /** A node declared for both groups of the code, its host ready, and its page said what it lacks. */
  function readyNode (lacking: readonly string[]) {
    const made = setup({ ownerOfPort: WIDE })
    expect(made.service.install(installed(withNet(nodeDeclaration('wide', [ETH])), ETH)).ok).toBe(true)
    const provider = made.hosted.providerFor(made.row('wide') ?? (() => { throw new Error('no row') })())
    if (provider === undefined) throw new Error('no provider')
    made.standards.providers.add(provider)
    made.observers[0]?.(WIDE, made.doc.adapter)
    if (lacking.length > 0) made.doc.deliver({ type: 'lacks', code: ETH, missing: lacking })
    made.doc.deliver({ type: 'ready', provides: [ETH] })
    return made
  }

  /** The walk over that provider and a second one that answers anything. */
  async function walkOf (lacking: readonly string[], fn: string, args: readonly unknown[]) {
    const made = readyNode(lacking)
    const next: string[] = []
    made.standards.providers.add({ id: 'next', name: 'next', where: 'here', codes: [ETH], servesTunnel: true, call: async (_code, called) => { next.push(called); return called === 'chainId' ? 1 : 'sent' } })
    const walk = made.standards.router.forBroker.call({ caller: 'https://shop.example', depth: 1, deadlineAt: Date.now() + 5_000, code: ETH, fn, args: [...args] }, never)
    const outcome = walk.then((value) => ({ value }), (error: { code?: string }) => ({ code: error.code ?? 'failed' }))
    await new Promise((resolve) => setTimeout(resolve, 20))
    const sent = made.doc.sent.filter((message): message is { type: 'call', id: number } => (message as { type?: string }).type === 'call')
    if (sent.length > 0) made.doc.deliver({ type: 'reply', id: sent[0]?.id ?? 0, ok: true, value: 7 })
    return { reached: sent.length, next, outcome: await outcome, lacks: made.lacks }
  }

  it('is asked for the groups it gave, and leaves a write of the group it left out to the next provider as a read is left', async () => {
    const read = await walkOf(['sendRawTransaction'], 'chainId', [])
    expect(read).toMatchObject({ reached: 1, next: [], outcome: { value: 7 } })
    const write = await walkOf(['sendRawTransaction'], 'sendRawTransaction', [new Uint8Array(4)])
    expect(write).toMatchObject({ reached: 0, next: ['sendRawTransaction'], outcome: { value: 'sent' } })
    expect(write.lacks).toEqual([{ principal: WIDE, code: ETH, missing: [] }])
  })

  it('provides nothing of the code when it gave part of a group, and the lifetime is told', async () => {
    const made = readyNode(['getProof'])
    expect((await made.hosted.hub.channelFor(WIDE)).provided()).toEqual([])
    expect(made.lacks).toEqual([{ principal: WIDE, code: ETH, missing: ['getProof'] }])
  })
})
