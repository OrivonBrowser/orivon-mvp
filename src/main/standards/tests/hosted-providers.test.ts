import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { clearMarkOf, fileLedger } from '../../integration-host/forget-ledger.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { forgetEvents } from '../../verifier/forget-events.js'
import { forgetNodeData } from '../../verifier/forget-node-data.js'
import { VerifierStore } from '../../verifier/verifier-store.js'
import { unowedPartitionOf } from '../hosted-partition.js'
import { retiredSpaces } from '../../verifier/retired-spaces.js'
import { ORIGIN, builtIn, installed, nodeDeclaration, profile, resolverDeclaration } from '../../integrations/tests/support.js'
import type { SubsystemContext } from '../../registry.js'
import { createHostedProviders, hostedChannelsOf, hostedForgetsOf, hostedProvidersOf } from '../hosted-providers.js'
import { setOwnRequests } from '../../route/own-requests.js'
import type { OwnRequests } from '../../route/own-requests.js'
import { setTabTunnelSource } from '../../route/tab-tunnel.js'
import { configureNodeRoute } from '../../verifier/node-route.js'
import { createStandardsService } from '../standards-service.js'
import { READ, PRINCIPAL, OTHER, document, setup } from './hosted-providers-rig.js'
import type { Routes } from './hosted-providers-rig.js'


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

describe('the sender of what the browser retired', () => {
  it('is found for the standards the providers were made for, so a removal can tell it the integration is gone', () => {
    const { standards } = setup()
    expect(hostedForgetsOf(standards)?.released).toBeTypeOf('function')
    expect(hostedForgetsOf(createStandardsService({ now: Date.now }))).toBeUndefined()
  })
})

describe('a space handed and retired before the sender listens', () => {
  it('is owed to the integration it was handed to: what was handed is recorded before what was retired is told', () => {
    const stamp = 'h'.repeat(43)
    retiredSpaces.listen(undefined)
    retiredSpaces.listenHanded(undefined)
    retiredSpaces.hand(PRINCIPAL, stamp)
    retiredSpaces.tell([stamp])
    const { standards } = setup()
    expect(hostedForgetsOf(standards)?.owes(stamp)).toBe(true)
  })
})

describe('a clear of cached data that has begun', () => {
  it('is marked on the sender\'s ledger when it is announced, before the salt is replaced, and not only when it ends', () => {
    const spacesFile = join(mkdtempSync(join(tmpdir(), 'orivon-hosted-clear-')), 'handed-spaces.json')
    setup({ spacesFile })
    expect(existsSync(clearMarkOf(spacesFile))).toBe(false)
    forgetEvents.clearing()
    expect(existsSync(clearMarkOf(spacesFile))).toBe(true)
  })

  it('is finished by the next start when the browser quit before the salt was replaced: the salt changes before any call is answered, every host is owed the clear, and the site that held a stamp is served', () => {
    const folder = mkdtempSync(join(tmpdir(), 'orivon-hosted-clear-'))
    const spacesFile = join(folder, 'handed-spaces.json')
    const store = new VerifierStore(join(folder, 'verifier'))
    const before = store.partitionSalt()
    const stamp = 'h'.repeat(43)
    retiredSpaces.listen(undefined)
    retiredSpaces.listenHanded(undefined)
    setup({ spacesFile })
    retiredSpaces.hand(PRINCIPAL, stamp)
    // The clear began, and the browser quit before the salt was replaced.
    forgetEvents.clearing()
    expect(existsSync(clearMarkOf(spacesFile))).toBe(true)
    expect(store.partitionSalt()).toBe(before)
    retiredSpaces.listen(undefined)
    retiredSpaces.listenHanded(undefined)
    const { standards } = setup({ spacesFile, replaceSalt: () => { store.rotatePartitionSalt() } })
    expect(store.partitionSalt()).not.toBe(before)
    expect(fileLedger(spacesFile).load().owedAll).toEqual([PRINCIPAL])
    expect(existsSync(clearMarkOf(spacesFile))).toBe(false)
    // A call of the site that was handed the stamp reaches its host: the stamp is not one an integration is still to be told of.
    const owes = hostedForgetsOf(standards)?.owes
    expect(owes?.(stamp)).toBe(false)
    const served = unowedPartitionOf(() => stamp, owes ?? (() => true), () => {})
    expect(served({} as never, { code: 'IPFS_0_1', writes: false })).toBe(stamp)
  })
})

describe('a clear of cached data whose salt is replaced before the verifier host has exited', () => {
  it('retires the stamps named before the salt was replaced and not one a call is named in the wait: the site\'s next naming is served', async () => {
    const before = 'b'.repeat(43)
    const inTheWait = 'w'.repeat(43)
    retiredSpaces.listen(undefined)
    retiredSpaces.listenHanded(undefined)
    const { standards } = setup()
    retiredSpaces.hand(PRINCIPAL, before)
    let exit!: () => void
    const exited = new Promise<void>((resolve) => { exit = resolve })
    let waiting = false
    // The deps `forgetNodeData` of the verifier subsystem is given.
    const clear = forgetNodeData({
      clearing: () => { forgetEvents.clearing() },
      forgetIpfsNode: async () => {},
      replaceSalt: () => {},
      saltReplaced: () => { forgetEvents.saltReplaced() },
      sleepHost: () => {},
      hostGone: async () => { waiting = true; await exited },
      cleared: () => { forgetEvents.cleared() }
    })
    await vi.waitFor(() => { expect(waiting).toBe(true) })
    retiredSpaces.hand(PRINCIPAL, inTheWait)
    exit()
    await clear
    const owes = hostedForgetsOf(standards)?.owes ?? (() => true)
    expect(owes(before)).toBe(true)
    expect(owes(inTheWait)).toBe(false)
    const served = unowedPartitionOf(() => inTheWait, owes, () => {})
    expect(served({} as never, { code: 'IPFS_0_1', writes: false })).toBe(inTheWait)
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

  it('makes the providers of a standards service once, so the hub an early ask makes is the one the later wiring takes', () => {
    const standards = createStandardsService({ now: Date.now })
    let forks = 0
    const ctx = { integrations: { entries: () => [] }, integrationHost: { onFork: () => { forks += 1 }, functionsFrom: () => {} } } as unknown as SubsystemContext
    expect(hostedChannelsOf(standards)).toBeUndefined()
    const first = hostedProvidersOf(ctx, standards)
    expect(hostedChannelsOf(standards)).toBe(first.hub)
    expect(hostedProvidersOf(ctx, standards)).toBe(first)
    expect(forks).toBe(1)
  })

  it('makes the providers with the wiring of the ask that makes them, so the ledger of what the hosts were handed is the one an early ask gave, and a later ask changes nothing', () => {
    retiredSpaces.listen(undefined)
    retiredSpaces.listenHanded(undefined)
    const spacesFile = join(mkdtempSync(join(tmpdir(), 'orivon-hosted-wiring-')), 'handed-spaces.json')
    const standards = createStandardsService({ now: Date.now })
    const ctx = { integrations: { entries: () => [] }, integrationHost: { onFork: () => {}, functionsFrom: () => {} } } as unknown as SubsystemContext
    const first = hostedProvidersOf(ctx, standards, { spacesFile })
    expect(hostedProvidersOf(ctx, standards, {})).toBe(first)
    expect(existsSync(clearMarkOf(spacesFile))).toBe(false)
    forgetEvents.clearing()
    expect(existsSync(clearMarkOf(spacesFile))).toBe(true)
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

describe('a host the hub is asked to start before the pool of hosts is published', () => {
  it('is refused with a line in the log that says the pool is not published, never silently', async () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    const log: string[] = []
    const hosted = createHostedProviders({ integrations: service } as unknown as SubsystemContext, createStandardsService({ now: Date.now }), (message) => { log.push(message) })
    await expect(hosted.hub.channelFor(PRINCIPAL)).rejects.toMatchObject({ code: 'unavailable' })
    expect(log).toEqual([`[integration-host] ${PRINCIPAL}: its host was not started (unknown): the pool of hosts is not published yet`])
  })

  it('names the host by its kind and a hash of the run in a private session, never by the site that offered it', async () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: true, log: () => {} })
    const log: string[] = []
    const hosted = createHostedProviders({ integrations: service, privateSession: true } as unknown as SubsystemContext, createStandardsService({ now: Date.now }), (message) => { log.push(message) })
    await expect(hosted.hub.channelFor(PRINCIPAL)).rejects.toMatchObject({ code: 'unavailable' })
    expect(log).toHaveLength(1)
    expect(log[0]).toMatch(/^\[integration-host\] integration [0-9a-f]{8}: its host was not started \(unknown\): the pool of hosts is not published yet$/)
    expect(log[0]).not.toContain(ORIGIN)
  })
})

describe('the failed calls of a host in a private session', () => {
  const SITE_HOST = new URL(ORIGIN).host

  it('are written with the host\'s kind and the hash of the run, for a host the site runs for itself as for an installed one', async () => {
    const failing = async (privateSession: boolean) => {
      const { hosted, doc, observers, log } = setup({ ownerOfPort: PRINCIPAL, privateSession })
      observers[0]?.(PRINCIPAL, doc.adapter)
      doc.deliver({ type: 'ready', provides: [READ] })
      const asked = hosted.hub.channelFor(PRINCIPAL).then(async (channel) => await channel.call({ code: 'ETH_NET_0_1', fn: 'chainId', args: [], depth: 1, deadlineAt: Date.now() + 1_000, signal: new AbortController().signal, serves: { caller: 'https://asker.test', depth: 1, deadlineAt: Date.now() + 1_000 } }))
      asked.catch(() => {})
      await new Promise((resolve) => setTimeout(resolve, 10))
      const call = doc.sent.find((message) => (message as { type?: unknown }).type === 'call') as { id: number } | undefined
      doc.deliver({ type: 'reply', id: call?.id ?? 0, ok: false, code: 'invalid' })
      await expect(asked).rejects.toMatchObject({ code: 'invalid' })
      return log.filter((line) => line.includes('failed'))
    }
    const hidden = await failing(true)
    expect(hidden).toHaveLength(1)
    expect(hidden[0]).toMatch(/^\[integration-host\] integration [0-9a-f]{8} ETH_NET_0_1_READONLY\.chainId failed \(invalid\)$/)
    expect(hidden[0]).not.toContain(SITE_HOST)
    expect((await failing(false))[0]).toContain(PRINCIPAL)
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
  async function asked (routes: Routes | undefined, who: { readonly caller: string, readonly onBehalfOf?: string, readonly sender?: number, readonly tunnel?: 'nym' | 'socks5' | 'integration' }, declaration: 'node' | 'listening-node' | 'local-node' | 'resolver' | 'plain-resolver' = 'node') {
    const isNode = declaration === 'node' || declaration === 'listening-node' || declaration === 'local-node'
    const made = setup({ ...(routes === undefined ? {} : { routes }), ownerOfPort: integrationPrincipal(ORIGIN, isNode ? 'mine' : 'res') ?? '', ...(declaration === 'listening-node' ? { listens: true } : {}), ...(declaration === 'local-node' ? { local: true } : {}) })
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

  it('is refused for a node that declares a port to listen on, "the node has one route": no instance is made, the node is not asked, and the router walks on', async () => {
    const routes: Routes = { profiles: { [SHOP]: 'nym' } }
    expect(await asked(routes, { caller: SHOP }, 'listening-node')).toEqual({ reached: false, outcome: 'unavailable' })
    expect(routeAsked).toBeUndefined()
    expect(await asked(routes, { caller: 'internal:verifier', onBehalfOf: SHOP }, 'listening-node')).toEqual({ reached: false, outcome: 'unavailable' })
    expect(await asked({ profiles: { [SHOP]: 'nym' }, kinds: { [ORIGIN]: 'socks5' } }, { caller: SHOP }, 'listening-node')).toEqual({ reached: false, outcome: 'unavailable' })
    expect(await asked({}, { caller: 'internal:verifier', onBehalfOf: 'load of shop.sol', tunnel: 'nym' }, 'listening-node')).toEqual({ reached: false, outcome: 'unavailable' })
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
      setTabTunnelSource({ choiceOfContents: (id) => id === 7 ? 'nym' : undefined, kindShowing: () => undefined, choiceShowing: () => undefined })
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

  it('is looked at for a node, which opens connections, and not for a resolver that opens none, whatever codes the resolver calls: each of those is asked for the same website', async () => {
    const routes: Routes = { profiles: { [SHOP]: 'nym' } }
    expect(await asked(routes, { caller: SHOP }, 'node')).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBe('nym')
    expect(await asked(routes, { caller: SHOP }, 'resolver')).toEqual({ reached: true, outcome: 'answered' })
    expect(routeAsked).toBeUndefined()
    expect(await asked(routes, { caller: SHOP }, 'plain-resolver')).toEqual({ reached: true, outcome: 'answered' })
    expect(await asked({ profiles: { [SHOP]: 'nym' }, kinds: { [ORIGIN]: 'nym' } }, { caller: SHOP }, 'resolver')).toEqual({ reached: true, outcome: 'answered' })
  })

  it('serves the walk of a tunnelled site to a resolver that opens no connection, wherever its own page is routed', async () => {
    const walk = { caller: 'internal:verifier', onBehalfOf: 'load of shop.sol', tunnel: 'nym' } as const
    expect(await asked({}, walk, 'resolver')).toEqual({ reached: true, outcome: 'answered' })
    expect(await asked({ kinds: { [ORIGIN]: 'socks5' } }, walk, 'resolver')).toEqual({ reached: true, outcome: 'answered' })
    expect(await asked({}, walk, 'plain-resolver')).toEqual({ reached: true, outcome: 'answered' })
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
