import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { ORIGIN, builtIn, installed, nodeDeclaration, profile } from '../../integrations/tests/support.js'
import type { AcquireResult } from '../../integration-host/host-pool.js'
import type { HostProcessAdapter } from '../../integration-host/host-process.js'
import type { SubsystemContext } from '../../registry.js'
import { createHostedProviders, hostedChannelsOf } from '../hosted-providers.js'
import { createStandardsService } from '../standards-service.js'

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

function setup (options: { ownerOfPort?: Principal | undefined } = {}) {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  service.seedBuiltIns([builtIn('helios', 'network-node', READ, { provides: [READ] })])
  service.install(installed(nodeDeclaration('mine', [READ]), READ))
  const standards = createStandardsService({ now: Date.now })
  const doc = document()
  const observers: Array<(principal: Principal, adapter: HostProcessAdapter) => unknown> = []
  const started: Principal[] = []
  const log: string[] = []
  const ctx = {
    integrations: service,
    broker: { use: { handleForPrincipal: () => null, authorizePrincipal: () => { throw new Error('not reached') }, checkResult: () => true } },
    integrationHost: {
      onFork: (observer: (principal: Principal, adapter: HostProcessAdapter) => unknown) => { observers.push(observer) },
      functionsFrom: () => {},
      start: async (principal: Principal): Promise<AcquireResult> => { started.push(principal); return { ok: true, adapter: doc.adapter } },
      principalOfPort: () => 'ownerOfPort' in options ? options.ownerOfPort : PRINCIPAL
    }
  } as unknown as SubsystemContext
  const hosted = createHostedProviders(ctx, standards, (message) => { log.push(message) })
  const row = (id: string) => service.entries().find((entry) => entry.id === `${ORIGIN}#${id}`)
  return { hosted, standards, doc, observers, started, log, row, service }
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
