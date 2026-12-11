import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { clearMarkOf, fileLedger } from '../../integration-host/forget-ledger.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { forgetOwedReading, setForgetOwedReader } from '../../diagnostics/forget-owed-hook.js'
import { forgetEvents } from '../../verifier/forget-events.js'
import { forgetNodeData } from '../../verifier/forget-node-data.js'
import { VerifierStore } from '../../verifier/verifier-store.js'
import { unowedPartitionOf } from '../hosted-partition.js'
import { retiredSpaces } from '../../verifier/retired-spaces.js'
import { ORIGIN, builtIn, installed, nodeDeclaration, profile } from '../../integrations/tests/support.js'
import type { SubsystemContext } from '../../registry.js'
import { createHostedProviders, hostedChannelsOf, hostedForgetsOf, hostedProvidersOf } from '../hosted-providers.js'
import { createStandardsService } from '../standards-service.js'
import { READ, PRINCIPAL, OTHER, document, setup } from './hosted-fakes.js'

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

describe('what the sender owes its hosts, as the bug report reads it', () => {
  it('is read from the sender the providers were made with: a space retired while its host does not run is one host and one space owed', () => {
    const stamp = 'o'.repeat(43)
    retiredSpaces.listen(undefined)
    retiredSpaces.listenHanded(undefined)
    setForgetOwedReader(() => ({ hosts: 0, spaces: 0 }))
    setup()
    expect(forgetOwedReading()).toEqual({ hosts: 0, spaces: 0 })
    retiredSpaces.hand(PRINCIPAL, stamp)
    expect(forgetOwedReading(), 'a space only handed is owed to no one').toEqual({ hosts: 0, spaces: 0 })
    retiredSpaces.tell([stamp])
    expect(forgetOwedReading()).toEqual({ hosts: 1, spaces: 1 })
    expect(Object.keys(forgetOwedReading())).toEqual(['hosts', 'spaces'])
    setForgetOwedReader(() => ({ hosts: 0, spaces: 0 }))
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
    observers[0]?.(TESTED, doc.adapter, undefined, 'install-check')
    expect(log.join()).not.toContain('has no channel')
    withdraw()
    observers[0]?.(TESTED, document().adapter, undefined, 'install-check')
    expect(log.join()).toContain('has no channel')
  })

  it('answers a call by the functions the install names for a code, where the browser\'s own standards do not hold it yet', async () => {
    const call = (hosted: ReturnType<typeof setup>['hosted']) => hosted.hub.channelFor(TESTED).then((channel) => channel.call({ code: 'ETH_NET_0_1', fn: 'definedByTheSite', args: [], depth: 1, deadlineAt: Date.now() + 50, signal: new AbortController().signal, serves: { caller: 'https://asker.test', depth: 1, deadlineAt: Date.now() + 50 } }))
    const named = setup({ ownerOfPort: TESTED })
    named.hosted.hub.expecting(TESTED, { provides: [READ], uses: [] }, (code) => code === READ ? ['definedByTheSite'] : [])
    named.observers[0]?.(TESTED, named.doc.adapter, undefined, 'install-check')
    named.doc.deliver({ type: 'ready', provides: [READ] })
    void call(named.hosted).catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(named.doc.sent).toContainEqual(expect.objectContaining({ type: 'call', code: READ, fn: 'definedByTheSite' }))
    const unnamed = setup({ ownerOfPort: TESTED })
    unnamed.hosted.hub.expecting(TESTED, { provides: [READ], uses: [] })
    unnamed.observers[0]?.(TESTED, unnamed.doc.adapter, undefined, 'install-check')
    unnamed.doc.deliver({ type: 'ready', provides: [READ] })
    await expect(call(unnamed.hosted)).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('writes what its functions refuse as the install\'s check, and the refusals of the installed integration as failures', async () => {
    const refuse = async (principal: Principal, expected: boolean) => {
      const { hosted, doc, observers, log, levels } = setup({ ownerOfPort: principal })
      const fn = 'chainId'
      if (expected) hosted.hub.expecting(principal, { provides: [READ], uses: [] })
      observers[0]?.(principal, doc.adapter, undefined, expected ? 'install-check' : 'installed')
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

  it('gives the expectation to the install-check host alone: a host of another kind of the same principal is made no channel from it', () => {
    for (const kind of ['installed', 'on-the-fly'] as const) {
      const { hosted, doc, observers, log } = setup()
      hosted.hub.expecting(TESTED, { provides: [READ], uses: [] })
      observers[0]?.(TESTED, doc.adapter, undefined, kind)
      expect(log.join()).toContain('has no channel')
    }
  })

  it('writes the refusals of an installed host as failures, not as the install\'s check, while the install expects the same principal', async () => {
    const { hosted, doc, observers, log, levels } = setup({ ownerOfPort: PRINCIPAL })
    hosted.hub.expecting(PRINCIPAL, { provides: [READ], uses: [] })
    observers[0]?.(PRINCIPAL, doc.adapter, undefined, 'installed')
    doc.deliver({ type: 'ready', provides: [READ] })
    const asked = hosted.hub.channelFor(PRINCIPAL).then(async (channel) => await channel.call({ code: 'ETH_NET_0_1', fn: 'chainId', args: [], depth: 1, deadlineAt: Date.now() + 1_000, signal: new AbortController().signal, serves: { caller: 'https://asker.test', depth: 1, deadlineAt: Date.now() + 1_000 } }))
    asked.catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, 10))
    const call = doc.sent.find((message) => (message as { type?: unknown }).type === 'call') as { id: number } | undefined
    doc.deliver({ type: 'reply', id: call?.id ?? 0, ok: false, code: 'invalid' })
    await expect(asked).rejects.toMatchObject({ code: 'invalid' })
    expect(log.filter((line) => line.includes('failed'))).toEqual([`[integration-host] ${PRINCIPAL} ${READ}.chainId failed (invalid)`])
    expect(log.join()).not.toContain('install check')
    expect(levels.at(-1)).toBe('warn')
  })

  it('leaves the declaration of an installed integration to the registry, and a later expectation of the same principal alone', () => {
    const { hosted, doc, observers, log } = setup()
    const first = hosted.hub.expecting(TESTED, { provides: [READ], uses: [] })
    const second = hosted.hub.expecting(TESTED, { provides: [READ], uses: [] })
    first()
    observers[0]?.(TESTED, doc.adapter, undefined, 'install-check')
    expect(log.join()).not.toContain('has no channel')
    second()
    observers[0]?.(PRINCIPAL, document().adapter, undefined, 'installed')
    expect(log.join()).not.toContain('has no channel')
  })
})
