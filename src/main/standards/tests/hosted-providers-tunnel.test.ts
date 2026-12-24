// Which host of a hosted integration answers a call that serves a website on a tunnel: the own host, an instance on that tunnel, or none.
import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { ORIGIN, OTHER_ORIGIN, installed, nodeDeclaration, profile, resolverDeclaration } from '../../integrations/tests/support.js'
import type { HostProcessAdapter } from '../../integration-host/host-process.js'
import type { SubsystemContext } from '../../registry.js'
import { createGatherAnswerer } from '../../verifier/gather-answerer.js'
import { createDataFetchProvider } from '../builtin-providers/data-fetch.js'
import { ownRouteOnly } from '../hosted-providers.js'
import { createIntegrationProvider } from '../integration-provider.js'
import type { IntegrationChannel } from '../../integration-host/channel.js'
import type { TunnelKind } from '../../route/route-state.js'
import { setOwnRequests } from '../../route/own-requests.js'
import type { OwnRequests } from '../../route/own-requests.js'
import { setTabTunnelSource } from '../../route/tab-tunnel.js'
import { configureNodeRoute } from '../../verifier/node-route.js'
import { withNet, withListen, READ, document, setup } from './hosted-fakes.js'
import type { Document, HostDocument, Routes } from './hosted-fakes.js'

describe('a call the tunnel of its party cannot carry', () => {
  const THIRD_ORIGIN = 'https://third.example'
  const SHOP = 'https://shop.example'
  const APP = 'https://app.example'
  const OPEN = 'https://open.example'
  /** An Arweave transaction the content read names; the verifier's answer is a stub, so its bytes are never checked. */
  const RECORD = 'A'.repeat(43)
  const never = new AbortController().signal
  /** The route of the host the last call was sent to: the tunnel of an instance, none for the integration's own host. */
  let routeAsked: 'nym' | 'socks5' | 'integration' | undefined

  /** The nodes are asked to follow the whole browser's tunnel, and run through `tunnel` (`nodesMayServeTunnelSites`). Until a test says so they run direct, the setting's default. */
  const nodesRunThrough = (tunnel: 'nym' | 'socks5' | 'integration'): void => {
    setOwnRequests({ everywhere: () => true, isRouted: () => true, tunnel: async () => new Response(), direct: async () => new Response(), directSession: () => ({}) } satisfies OwnRequests)
    configureNodeRoute({ followTunnel: () => true, nodesTunnel: () => tunnel })
  }
  afterEach(() => {
    setOwnRequests(undefined)
    configureNodeRoute({ followTunnel: () => false })
  })

  /** The router's walk over the one hosted provider, with the host ready: whether the host was asked, and what the page is told. */
  async function asked (routes: Routes | undefined, who: { readonly caller: string, readonly onBehalfOf?: string, readonly sender?: number, readonly tunnel?: 'nym' | 'socks5' | 'integration' }, declaration: 'node' | 'listening-node' | 'local-node' | 'program-node' | 'resolver' | 'plain-resolver' = 'node') {
    const isNode = declaration === 'node' || declaration === 'listening-node' || declaration === 'local-node' || declaration === 'program-node'
    const made = setup({ ...(routes === undefined ? {} : { routes }), ownerOfPort: integrationPrincipal(ORIGIN, isNode ? 'mine' : 'res') ?? '', ...(declaration === 'listening-node' ? { listens: true } : {}), ...(declaration === 'local-node' ? { local: true } : {}), ...(declaration === 'program-node' ? { program: true } : {}) })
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

  /** A node answering ETH_NET and a resolver (or a gather source, when `resolver` gives one) that reads through it, each with a document for its own host and for its instance on the tunnels asked for. */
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
    const gathers = resolver.type === 'data-gathering'
    expect(made.service.install(installed(resolver, gathers ? 'arw' : '.sol', resolverOrigin)).ok).toBe(true)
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
    const provided = gathers ? 'DATA_GATHERING_0_1' : 'NAMES_0_1'
    up(resolvers.own, resolverP, [provided])
    for (const tunnel of tunnels) {
      up(nodes.on[tunnel] as Document, nodeP, [READ], tunnel)
      up(resolvers.on[tunnel] as Document, resolverP, [provided], tunnel)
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

  it('answers a gather call of a tunnelled load end to end by the instances on that tunnel: the source, and the node it reads through when asked inside the call, are never asked by their own hosts, which leave directly', async () => {
    const KEY = 'k'.repeat(43)
    const reads = { type: 'data-gathering', id: 'res', name: 'ROWS', records: ['arw'], entry: 'source.html', uses: [{ code: 'ETH_NET_0_1', why: 'reads the chain' }] } as unknown as Integration
    const r = resolverRig(['nym'], { resolver: () => reads })
    const answerer = createGatherAnswerer({
      call: async (principal, code, fn, args, options) => await r.made.standards.router.callInternal(principal, code, fn, args, options),
      sourceOf: () => ({ provider: r.resolverP, record: 'arw', state: 'on' })
    })
    const asking = answerer.answer({ type: 'gather-call', id: 1, row: `${ORIGIN}#res`, onBehalfOf: 'load of bisq.eth', partition: KEY, deadlineMs: 5_000, route: 'nym', call: { fn: 'mount', recordType: 'arw', value: 'A'.repeat(43), partition: KEY } }, 1)
    asking.catch(() => {})
    await r.settle()
    const instance = r.resolvers.on.nym as Document
    expect(r.calls(r.resolvers.own), 'the source\'s own host, which leaves directly, is not asked').toHaveLength(0)
    const answering = r.calls(instance)
    expect(answering).toHaveLength(1)
    instance.deliver({ type: 'call-code', id: 5, code: 'ETH_NET_0_1', fn: 'chainId', args: [], serving: answering[0]?.id })
    await r.settle()
    expect(r.calls(r.nodes.on.nym as Document), 'the node is asked on the tunnel').toHaveLength(1)
    expect(r.calls(r.nodes.own), 'and its own host is not').toHaveLength(0)
    expect(r.routesOf(r.resolverP)).toEqual(['nym'])
    expect(r.routesOf(r.nodeP)).toEqual(['nym'])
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

  it('refuses a node that runs a program every call that serves a tunnel, even the one its own host leaves by and the nodes run through: a program leaves by no route of the browser', async () => {
    nodesRunThrough('nym')
    expect(await asked({ profiles: { [SHOP]: 'nym' } }, { caller: SHOP }, 'program-node')).toEqual({ reached: false, outcome: 'unavailable' })
    expect(await asked({ profiles: { [SHOP]: 'nym' }, kinds: { [ORIGIN]: 'nym' } }, { caller: SHOP }, 'program-node')).toEqual({ reached: false, outcome: 'unavailable' })
    expect(await asked({}, { caller: 'internal:verifier', onBehalfOf: 'load of shop.sol', tunnel: 'nym' }, 'program-node')).toEqual({ reached: false, outcome: 'unavailable' })
    expect(routeAsked).toBeUndefined()
    expect(await asked({}, { caller: SHOP }, 'program-node')).toEqual({ reached: true, outcome: 'answered' })
  })

  it('answers a node that declares a port to listen on by its own host, for a website on no tunnel and for one on the tunnel the node leaves by while the nodes run through it', async () => {
    expect(await asked({}, { caller: SHOP }, 'listening-node')).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBeUndefined()
    nodesRunThrough('nym')
    expect(await asked({ profiles: { [SHOP]: 'nym' }, kinds: { [ORIGIN]: 'nym' } }, { caller: SHOP }, 'listening-node')).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBeUndefined()
  })

  it('refuses a node that declares a port to listen on a website of the tunnel it leaves by while the nodes do not run through that tunnel: no instance, the node not asked', async () => {
    const routes: Routes = { profiles: { [SHOP]: 'nym' }, kinds: { [ORIGIN]: 'nym' } }
    expect(await asked(routes, { caller: SHOP }, 'listening-node')).toEqual({ reached: false, outcome: 'unavailable' })
    expect(routeAsked).toBeUndefined()
    nodesRunThrough('socks5')
    expect(await asked(routes, { caller: SHOP }, 'listening-node')).toEqual({ reached: false, outcome: 'unavailable' })
    expect(await asked(routes, { caller: 'internal:verifier', onBehalfOf: 'load of shop.sol', tunnel: 'nym' }, 'listening-node')).toEqual({ reached: false, outcome: 'unavailable' })
  })

  describe('for a node whose declaration connects to a program on this computer', () => {
    it('is answered by an instance on the tunnel\'s route, never the own host, for a website on the tunnel the own host leaves by while the nodes do not run through it: the instance\'s loopback is gated', async () => {
      const routes: Routes = { profiles: { [SHOP]: 'nym' }, kinds: { [ORIGIN]: 'nym' } }
      expect(await asked(routes, { caller: SHOP }, 'local-node')).toEqual({ reached: true, outcome: 'answered' })
      expect(routeAsked).toBe('nym')
      expect(await asked(routes, { caller: 'internal:verifier', onBehalfOf: SHOP }, 'local-node')).toEqual({ reached: true, outcome: 'answered' })
      expect(routeAsked).toBe('nym')
      expect(await asked({ kinds: { [ORIGIN]: 'nym' } }, { caller: 'internal:verifier', onBehalfOf: 'load of shop.sol', tunnel: 'nym' }, 'local-node')).toEqual({ reached: true, outcome: 'answered' })
      expect(routeAsked).toBe('nym')
      nodesRunThrough('socks5')
      expect(await asked(routes, { caller: SHOP }, 'local-node')).toEqual({ reached: true, outcome: 'answered' })
      expect(routeAsked).toBe('nym')
    })

    it('is answered by an instance when the tunnel the own host leaves by is the whole browser\'s and a tab\'s choice puts the website on it', async () => {
      setTabTunnelSource({ choiceOfContents: () => undefined, choiceOfPage: (id) => id === 7 ? 'nym' : undefined, isInTab: () => true, kindShowing: () => undefined, choiceShowing: () => undefined })
      try {
        expect(await asked({ kinds: { [ORIGIN]: 'nym' } }, { caller: 'internal:verifier', onBehalfOf: SHOP, sender: 7 }, 'local-node')).toEqual({ reached: true, outcome: 'answered' })
        expect(routeAsked).toBe('nym')
      } finally {
        setTabTunnelSource(undefined)
      }
    })

    it('is answered by its own host for a website on the tunnel the nodes run through, and for a website on no tunnel', async () => {
      nodesRunThrough('nym')
      expect(await asked({ profiles: { [SHOP]: 'nym' }, kinds: { [ORIGIN]: 'nym' } }, { caller: SHOP }, 'local-node')).toEqual({ reached: true, outcome: 'answered' })
      expect(routeAsked).toBeUndefined()
      expect(await asked({ kinds: { [ORIGIN]: 'nym' } }, { caller: OPEN }, 'local-node')).toEqual({ reached: true, outcome: 'answered' })
      expect(routeAsked).toBeUndefined()
    })

    it('is answered by an instance for a website on a tunnel the own host does not leave by, as before', async () => {
      expect(await asked({ profiles: { [SHOP]: 'nym' } }, { caller: SHOP }, 'local-node')).toEqual({ reached: true, outcome: 'answered' })
      expect(routeAsked).toBe('nym')
    })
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

  /** A node from another site makes a call on its own behalf, to the node of `ORIGIN` that answers `ETH_NET_0_1`: the route of the host that answered it. */
  async function askedByNode (routes: Routes): Promise<{ readonly route: TunnelKind | undefined, readonly reached: boolean }> {
    const made = setup({ routes, authorized: true, ownerOfPort: integrationPrincipal(ORIGIN, 'mine') ?? '' })
    expect(made.service.install(installed(withNet(nodeDeclaration('asker', [READ])), READ, OTHER_ORIGIN)).ok).toBe(true)
    const entry = made.row('mine')
    const provider = entry === undefined ? undefined : made.hosted.providerFor(entry)
    if (provider === undefined) throw new Error('no provider')
    made.standards.providers.add(provider)
    made.observers[0]?.(provider.id, made.doc.adapter)
    made.doc.deliver({ type: 'ready', provides: [READ] })
    const walk = made.standards.router.forBroker.call({ caller: integrationPrincipal(OTHER_ORIGIN, 'asker') ?? '', depth: 1, deadlineAt: Date.now() + 5_000, code: 'ETH_NET_0_1', fn: 'chainId', args: [] }, never)
    walk.catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, 20))
    return { route: made.startedRoutes.at(-1), reached: made.doc.sent.some((message) => (message as { type?: string }).type === 'call') }
  }

  /** Node `first` of `THIRD_ORIGIN` asks node `second` of `OTHER_ORIGIN`, whose host answers; the call `second` makes inside that one, on `first`'s behalf, reaches the node of `ORIGIN`: the route of the host that answered it. */
  async function askedInsideNode (routes: Routes): Promise<{ readonly route: TunnelKind | undefined, readonly reached: boolean }> {
    const made = setup({ routes, authorized: true, ownerOfPort: integrationPrincipal(ORIGIN, 'mine') ?? '' })
    expect(made.service.install(installed(withNet(nodeDeclaration('first', [READ])), READ, THIRD_ORIGIN)).ok).toBe(true)
    expect(made.service.install(installed(withNet(nodeDeclaration('second', [READ])), READ, OTHER_ORIGIN)).ok).toBe(true)
    const entry = made.row('mine')
    const provider = entry === undefined ? undefined : made.hosted.providerFor(entry)
    if (provider === undefined) throw new Error('no provider')
    made.standards.providers.add(provider)
    made.observers[0]?.(provider.id, made.doc.adapter)
    made.doc.deliver({ type: 'ready', provides: [READ] })
    const walk = made.standards.router.forBroker.call({ caller: integrationPrincipal(OTHER_ORIGIN, 'second') ?? '', onBehalfOf: integrationPrincipal(THIRD_ORIGIN, 'first') ?? '', depth: 2, deadlineAt: Date.now() + 5_000, code: 'ETH_NET_0_1', fn: 'chainId', args: [] }, never)
    walk.catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, 20))
    return { route: made.startedRoutes.at(-1), reached: made.doc.sent.some((message) => (message as { type?: string }).type === 'call') }
  }

  it('keeps the route of the nodes setting for a call a node makes inside another node\'s call: the node that asked first decides it, whatever entry the callee\'s site has', async () => {
    expect(await askedInsideNode({ bySetting: { [THIRD_ORIGIN]: 'nym', [OTHER_ORIGIN]: 'nym' }, profiles: { [ORIGIN]: 'direct' } }), 'the callee\'s site is off nym').toEqual({ route: 'nym', reached: true })
    expect(await askedInsideNode({ bySetting: { [THIRD_ORIGIN]: 'nym', [OTHER_ORIGIN]: 'nym', [ORIGIN]: 'socks5' } }), 'the callee leaves by another tunnel').toEqual({ route: 'nym', reached: true })
    expect(await askedInsideNode({ bySetting: { [THIRD_ORIGIN]: 'nym', [OTHER_ORIGIN]: 'nym', [ORIGIN]: 'nym' } }), 'the callee leaves by nym too: its own host answers').toEqual({ route: undefined, reached: true })
    expect(await askedInsideNode({ bySetting: { [ORIGIN]: 'socks5' } }), 'nodes the setting leaves direct serve no tunnel').toEqual({ route: undefined, reached: true })
  })

  /**
   * A network node of `OTHER_ORIGIN` that uses `code` makes a call on its own behalf, which the browser's own provider of the code answers through a verifier host that records what it is asked:
   * each read's origin and tunnel, and how the node was answered. Its host leaves by the route `routes` gives it.
   */
  async function askedOfBuiltin (routes: Routes, code: string, fn: string, args: readonly unknown[]): Promise<{ readonly reads: Array<{ readonly origin: unknown, readonly tunnel: unknown }>, readonly answer: unknown }> {
    const made = setup({ routes, authorized: true })
    const declaration = { ...withNet(nodeDeclaration('asker', [READ])), uses: [{ code, why: 'reads the chain' }] } as Integration
    expect(made.service.install(installed(declaration, READ, OTHER_ORIGIN)).ok).toBe(true)
    const reads: Array<{ readonly origin: unknown, readonly tunnel: unknown }> = []
    const verifier = {
      verifierRecordFetch: async (...ask: unknown[]) => { reads.push({ origin: ask[6], tunnel: undefined }); return { ok: true, bytes: new Uint8Array([1]), identity: 'x' } }
    }
    const env = { now: Date.now, partiesOf: made.standards.router.partiesOf, routedApp: () => false }
    made.standards.providers.add(createDataFetchProvider(verifier as never, env, async () => true), { core: true })
    const host = document()
    made.observers[0]?.(integrationPrincipal(OTHER_ORIGIN, 'asker') ?? '', host.adapter)
    host.deliver({ type: 'ready', provides: [] })
    host.deliver({ type: 'call-code', id: 5, code, fn, args })
    await new Promise((resolve) => setTimeout(resolve, 20))
    return { reads, answer: host.sent.find((message) => (message as { type?: string }).type === 'answer') }
  }

  it('reads what a node asks of the browser\'s own provider on its own behalf on the route of the nodes setting, whatever profile its site has: a read is never made directly for a node the setting puts on a tunnel', async () => {
    const onNym: Routes = { bySetting: { [OTHER_ORIGIN]: 'nym' }, profiles: { [OTHER_ORIGIN]: 'direct' } }
    const files = await askedOfBuiltin(onNym, 'DATA_GATHERING_0_1', 'fetch', ['arw', RECORD])
    expect(files.reads, 'a provider that cannot hold the call to the tunnel is not asked, so nothing is read from this computer').toEqual([])
    expect(files.answer).toMatchObject({ ok: false, code: 'unavailable' })
    const direct = await askedOfBuiltin({ bySetting: {}, profiles: { [OTHER_ORIGIN]: 'direct' } }, 'DATA_GATHERING_0_1', 'fetch', ['arw', RECORD])
    expect(direct.reads, 'a node the setting leaves direct is answered as ever').toEqual([{ origin: OTHER_ORIGIN, tunnel: undefined }])
  })

  it('answers what a network node asks on its own behalf on the route of the nodes setting, never on its site\'s entry: a node the setting puts on nym reaches a node that leaves elsewhere through its instance on nym', async () => {
    expect(await askedByNode({ bySetting: { [OTHER_ORIGIN]: 'nym' } }), 'the callee leaves directly').toEqual({ route: 'nym', reached: true })
    expect(await askedByNode({ bySetting: { [OTHER_ORIGIN]: 'nym', [ORIGIN]: 'socks5' } }), 'the callee leaves by another tunnel').toEqual({ route: 'nym', reached: true })
    expect(await askedByNode({ bySetting: { [OTHER_ORIGIN]: 'nym' }, profiles: { [OTHER_ORIGIN]: 'socks5' } }), 'the asking node\'s site has an entry of its own, which its sockets do not follow').toEqual({ route: 'nym', reached: true })
    expect(await askedByNode({ bySetting: { [OTHER_ORIGIN]: 'nym', [ORIGIN]: 'nym' } }), 'the callee leaves by nym too: its own host answers').toEqual({ route: undefined, reached: true })
    expect(await askedByNode({ bySetting: { [ORIGIN]: 'socks5' } }), 'a node the setting leaves direct serves no tunnel').toEqual({ route: undefined, reached: true })
  })

  it('is answered by an instance on the tunnel of a tab\'s choice for a website that has no tunnel of its own, and by the own host for a tab with no choice', async () => {
    setTabTunnelSource({ choiceOfContents: () => undefined, choiceOfPage: (id) => id === 7 ? 'nym' : undefined, isInTab: () => true, kindShowing: () => undefined, choiceShowing: () => undefined })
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
  async function askedRow (declaration: Integration, call: { readonly code: string, readonly fn: string, readonly args: readonly unknown[] }, tunnel: TunnelKind | undefined, routes: Routes = {}): Promise<{ readonly route: TunnelKind | undefined, readonly reached: boolean }> {
    const made = setup({ routes, ownerOfPort: integrationPrincipal(ORIGIN, declaration.id) ?? '' })
    const installedRow = made.service.install(installed(declaration, declaration.type === 'protocol' ? 'x' : declaration.type === 'data-gathering' ? 'arw' : declaration.type))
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
  const FACILITATE = { code: 'FACILITATOR_0_2', fn: 'status', args: ['0x1'] } as const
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

  const GATHER = { code: 'DATA_GATHERING_0_1', fn: 'mount', args: ['arw', 'A'.repeat(43), 'k'.repeat(43)] } as const
  const gatherer: Integration = { type: 'data-gathering', id: 'rows', name: 'ROWS', records: ['arw'], entry: 'source.html' }
  const readsNode: Integration = { ...gatherer, uses: [{ code: 'ETH_NET_0_1', why: 'reads the chain' }] }

  it('answers a gather call in a tunnel by the source\'s instance on that tunnel, never by its own host, with the whole browser on that tunnel too: the record it carries is what a tunnelled website\'s person looked up', async () => {
    const browserOnNym: Routes = { kinds: { [ORIGIN]: 'nym' } }
    expect(await askedRow(readsNode, GATHER, 'nym', browserOnNym), 'a source that reads through a node and declares no socket').toEqual({ route: 'nym', reached: true })
    expect(await askedRow(readsNode, GATHER, 'nym', { ...browserOnNym, profiles: { [ORIGIN]: 'nym' } }), 'its site\'s own entry says nym as well: a request it makes on its own behalf carries no tunnel').toEqual({ route: 'nym', reached: true })
    expect(await askedRow(withNet(gatherer), GATHER, 'nym', browserOnNym), 'a source that declares a socket').toEqual({ route: 'nym', reached: true })
    expect(await askedRow(readsNode, GATHER, 'socks5', browserOnNym), 'a call in another tunnel').toEqual({ route: 'socks5', reached: true })
  })

  it('answers a gather call that serves no tunnel by the source\'s own host, and a source that sends nothing out and calls no code in any case', async () => {
    expect(await askedRow(readsNode, GATHER, undefined, { kinds: { [ORIGIN]: 'nym' } })).toEqual({ route: undefined, reached: true })
    expect(await askedRow(gatherer, GATHER, 'nym', { kinds: { [ORIGIN]: 'nym' } }), 'it has no request of its own to route').toEqual({ route: undefined, reached: true })
  })

  it('counts the own host of a row that opens a socket as on a tunnel only while its setting and its site\'s own entry agree: a host on nym because the whole browser is, its site having no entry, does not answer a call in nym', async () => {
    expect(await askedRow(scorer, SCORE, 'nym', { kinds: { [ORIGIN]: 'nym' } }), 'a request it makes on its own behalf is routed by its site\'s entry, which says none').toEqual({ route: 'nym', reached: true })
    expect(await askedRow(scorer, SCORE, 'nym', { kinds: { [ORIGIN]: 'nym' }, profiles: { [ORIGIN]: 'nym' } }), 'its site\'s own entry is nym too: unchanged').toEqual({ route: undefined, reached: true })
    expect(await askedRow(scorer, SCORE, 'nym', { kinds: { [ORIGIN]: 'nym' }, profiles: { [ORIGIN]: 'socks5' } }), 'its site\'s entry names another tunnel').toEqual({ route: 'nym', reached: true })
  })

  /** A site's own resolver (`onTheFly`) asked the name `shop.sol` by a call of a page: whether its host was asked, on which route, and what the router heard. */
  async function askedSiteOwn (hostLeavesBy: TunnelKind | undefined, routes: Routes, who: { readonly sender?: number }, reachesAProgram = false) {
    const made = setup({ routes })
    const principal = integrationPrincipal(SHOP, 'own') ?? ''
    const ctx = { routes: { hub: { isApp: () => false, isRouted: () => false, profileFor: (origin: string) => routes.profiles?.[origin], hostKindBySetting: () => hostLeavesBy } } } as unknown as SubsystemContext
    const reached: Array<TunnelKind | undefined> = []
    const channel = { call: async () => ({ ownerDefault: null, records: [{ type: 'https', value: SHOP }], provenance: { by: 'x', proven: false } }) } as unknown as IntegrationChannel
    const provider = createIntegrationProvider({
      principal, name: 'OWN', where: 'a hidden page of shop.example', codes: ['NAMES_0_1'], keys: ['.sol'],
      channelFor: async (_principal, route) => { reached.push(route); return channel },
      partiesOf: (context) => made.standards.router.partiesOf(context), registry: made.standards.view, strike: () => {},
      ...ownRouteOnly(ctx, principal, () => reachesAProgram, (line) => { made.log.push(line) })
    })
    made.standards.providers.add(provider)
    const outcome = await made.standards.router.callInternal('internal:verifier', 'NAMES_0_1', 'resolve', ['shop.sol'], { onBehalfOf: SHOP, ...(who.sender === undefined ? {} : { sender: who.sender }) }).then(() => 'answered', (error: { code?: string }) => error.code ?? 'failed')
    return { reached, outcome, log: made.log.join('\n') }
  }

  it('is refused by a site\'s own resolver, before its host is asked, for a call in a tab the person tunnelled when its host leaves by another route, so the walk goes on to a provider that has an instance: nothing it opens leaves directly', async () => {
    setTabTunnelSource({ choiceOfContents: () => undefined, choiceOfPage: (id) => id === 7 ? 'nym' : undefined, isInTab: () => true, kindShowing: () => undefined, choiceShowing: () => undefined })
    try {
      const refused = await askedSiteOwn(undefined, {}, { sender: 7 })
      expect(refused.outcome).toBe('unavailable')
      expect(refused.reached, 'its host is not started for a call it may not answer').toEqual([])
      expect(refused.log).toContain('it runs for its site alone, so it has no instance on that tunnel')
      expect(await askedSiteOwn('socks5', {}, { sender: 7 }), 'a host on another tunnel is no better').toMatchObject({ outcome: 'unavailable', reached: [] })
      expect(await askedSiteOwn('nym', { profiles: { [SHOP]: 'nym' } }, { sender: 7 }), 'its host leaves by the tab\'s tunnel and its site\'s own entry says so too: it answers').toMatchObject({ outcome: 'answered', reached: [undefined] })
      expect(await askedSiteOwn('nym', {}, { sender: 7 }), 'its host leaves by the tab\'s tunnel only because the whole browser is on it, and a request it makes on its own behalf is routed by its site\'s own entry, which says none: nothing may leave from this computer').toMatchObject({ outcome: 'unavailable', reached: [] })
      expect(await askedSiteOwn(undefined, {}, { sender: 8 }), 'a tab with no choice').toMatchObject({ outcome: 'answered', reached: [undefined] })
      expect(await askedSiteOwn(undefined, {}, {}), 'a call no tab made').toMatchObject({ outcome: 'answered', reached: [undefined] })
    } finally {
      setTabTunnelSource(undefined)
    }
  })

  it('looks at what a site\'s own integration asks by itself, with no page behind it, as at its site: through the tunnel the site is shown in, and an installed integration\'s by its own route', () => {
    const own = integrationPrincipal(SHOP, 'own') as Principal
    const callee = integrationPrincipal(ORIGIN, 'mine') as Principal
    const ctx = {
      routes: { hub: { isApp: () => false, isRouted: () => false, profileFor: () => undefined, hostKindBySetting: () => undefined } },
      onTheFly: { runningOf: (principal: Principal) => principal === own ? { origin: SHOP, declarationHash: '', name: 'own', code: '' } : undefined }
    } as unknown as SubsystemContext
    const { serves } = ownRouteOnly(ctx, callee, () => false, () => {})
    const outcome = (caller: string, onBehalfOf?: string): string => {
      try { return serves?.({ caller: caller as Principal, ...(onBehalfOf === undefined ? {} : { onBehalfOf }) }) ?? 'the own host' } catch (error) { return (error as { code: string }).code }
    }
    setTabTunnelSource({ choiceOfContents: () => undefined, choiceOfPage: () => undefined, isInTab: () => true, kindShowing: (origin) => origin === SHOP ? 'nym' : undefined, choiceShowing: () => undefined })
    try {
      expect(outcome(own), 'it would leave from this computer').toBe('unavailable')
      expect(outcome(callee, own), 'nor inside a call it made').toBe('unavailable')
      expect(outcome(integrationPrincipal(SHOP, 'installed') as string)).toBe('the own host')
    } finally {
      setTabTunnelSource(undefined)
    }
    expect(outcome(own), 'its site is in no tunnel').toBe('the own host')
  })

  it('is refused by a site\'s own integration whose declaration reaches a program on this computer, for the tunnel its own host leaves by, while the nodes do not run through that tunnel: it has no instance whose loopback is gated', async () => {
    setTabTunnelSource({ choiceOfContents: () => undefined, choiceOfPage: (id) => id === 7 ? 'nym' : undefined, isInTab: () => true, kindShowing: () => undefined, choiceShowing: () => undefined })
    try {
      const leavesByNym: Routes = { profiles: { [SHOP]: 'nym' } }
      expect(await askedSiteOwn('nym', leavesByNym, { sender: 7 }), 'it reaches no program: its host leaves by the tab\'s tunnel and its site\'s entry says so too').toMatchObject({ outcome: 'answered', reached: [undefined] })
      const refused = await askedSiteOwn('nym', leavesByNym, { sender: 7 }, true)
      expect(refused.outcome, 'the own host\'s loopback is open to a node that runs direct').toBe('unavailable')
      expect(refused.reached, 'its host is not started for a call it may not answer').toEqual([])
      expect(refused.log).toContain('it runs for its site alone, so it has no instance on that tunnel')
      expect(await askedSiteOwn(undefined, {}, { sender: 8 }, true), 'a call that serves no tunnel is answered by its own host').toMatchObject({ outcome: 'answered', reached: [undefined] })
      nodesRunThrough('socks5')
      expect(await askedSiteOwn('nym', leavesByNym, { sender: 7 }, true), 'the nodes run through another tunnel').toMatchObject({ outcome: 'unavailable', reached: [] })
      nodesRunThrough('nym')
      expect(await askedSiteOwn('nym', leavesByNym, { sender: 7 }, true), 'the nodes run through the tunnel it serves').toMatchObject({ outcome: 'answered', reached: [undefined] })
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
