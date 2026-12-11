import { describe, expect, it } from 'vitest'
import type { StandardModule } from '../../../standards/module-format.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { createLiveRegistry } from '../live-registry.js'
import type { CodeProvider } from '../standard-router.js'
import { MAX_SERVED_ORIGINS, createServedNotes, createStandardsService } from '../standards-service.js'
import { topLevel } from '../../../standards/call-context.js'

const never = new AbortController().signal
const BTC = 'BTC_NET_0_1'
const ETH_READ = 'ETH_NET_0_1_READONLY'

function provider (id: string, answer: unknown, codes: readonly string[] = ['ETH_NET_0_1']): CodeProvider {
  return { id, name: id, where: 'this computer', codes, call: async () => answer }
}

describe('the standards service', () => {
  it('starts from the live registry with the official modules, and shares one tracker and one set of levels', () => {
    const service = createStandardsService({ now: () => 1 })
    expect(service.view.lookup('ETH_NET_0_1')?.code).toBe('ETH_NET_0_1')
    expect(service.connectionLevels.levelOf('helios')).toBe('not rated')
    expect(service.tracker.list()).toEqual([])
  })

  it('does not start on an official module that differs from its pin', () => {
    const edited = { ...moduleJson(), code: 'ETH_NET_0_1' } as StandardModule
    expect(() => createStandardsService({ registry: createLiveRegistry([edited]), now: () => 1 })).toThrow('differ from their pinned hashes')
  })

  it('routes to the providers added, in the order the person set, and forgets a removed one', async () => {
    const service = createStandardsService({ now: Date.now })
    service.providers.add(provider('light', 100))
    service.providers.add(provider('node', 200))
    const call = { ...topLevel('https://bisq.eth', Date.now(), 10_000), code: ETH_READ, fn: 'blockNumber', args: [] }
    await expect(service.useRouter.call(call, never)).resolves.toBe(100)
    service.providers.order('ETH_NET_0_1', ['node', 'light'])
    await expect(service.useRouter.call(call, never)).resolves.toBe(200)
    expect(service.providers.remove('node')).toBe(true)
    expect(service.providers.remove('node')).toBe(false)
    await expect(service.useRouter.call(call, never)).resolves.toBe(100)
  })

  it('keeps a core provider apart from the person\'s order, so an integration cannot claim to be one', () => {
    const service = createStandardsService({ now: Date.now })
    service.providers.add(provider('core', ['x'], ['CRYPTO_ACCESS_0_1']), { core: true })
    service.providers.add(provider('stray', ['y'], ['CRYPTO_ACCESS_0_1']))
    expect(service.providers.coreFor('CRYPTO_ACCESS_0_1').map((entry) => entry.id)).toEqual(['core'])
    expect(service.providers.providersFor('CRYPTO_ACCESS_0_1').map((entry) => entry.id)).toEqual(['stray'])
  })

  it('refuses a second provider with the same id, and a provider that is not one', () => {
    const service = createStandardsService({ now: Date.now })
    service.providers.add(provider('one', 1))
    expect(() => { service.providers.add(provider('one', 2)) }).toThrow('already')
    expect(() => { service.providers.add({ id: '', name: 'x', where: 'x', codes: [], call: async () => 1 }) }).toThrow('id')
  })

  it('counts a provider that is ordered twice once, and refuses to order a profile', async () => {
    const service = createStandardsService({ now: Date.now })
    service.providers.add(provider('light', 100))
    service.providers.add(provider('node', 200))
    service.providers.order('ETH_NET_0_1', ['node', 'node', 'light', 'node'])
    expect(service.providers.providersFor('ETH_NET_0_1').map((entry) => entry.id)).toEqual(['node', 'light'])
    expect(() => { service.providers.order(ETH_READ, ['node']) }).toThrow('profile')
  })

  it('refuses a provider that lists a profile in place of the module\'s code', () => {
    const service = createStandardsService({ now: Date.now })
    expect(() => { service.providers.add(provider('read-only', 1, [ETH_READ])) }).toThrow('profile')
    expect(service.providers.providersFor('ETH_NET_0_1')).toEqual([])
  })

  it('refuses a provider whose namespace keys lack the dot, and accepts the keys of a module that is not keyed by namespace', () => {
    const service = createStandardsService({ now: Date.now })
    const names = (keys: readonly string[]): CodeProvider => ({ ...provider('names', null, ['NAMES_0_1']), keys })
    expect(() => { service.providers.add(names(['eth'])) }).toThrow('dot')
    expect(() => { service.providers.add(names(['.eth', 'sol'])) }).toThrow('dot')
    service.providers.add(names(['.eth', '.sol']))
    expect(service.providers.providersFor('NAMES_0_1').map((entry) => entry.id)).toEqual(['names'])
    service.providers.add({ ...provider('other', 1, ['ETH_NET_0_1']), keys: ['anything'] })
    expect(service.providers.providersFor('ETH_NET_0_1').map((entry) => entry.id)).toEqual(['other'])
  })

  it('hands the broker a router that cannot make an internal call, and routes to modules installed later', async () => {
    const service = createStandardsService({ now: Date.now })
    expect('callInternal' in service.useRouter).toBe(false)
    expect(service.useRouter.hasProvider(BTC, 'https://bisq.eth')).toBe(false)
    const module = moduleJson() as StandardModule
    expect(service.registry.install(module, { official: false, host: 'https://bisq.eth' }).ok).toBe(false)
    expect(service.registry.install({ ...module, code: 'BTC_NET_0_1@bisq.eth' } as StandardModule, { official: false, host: 'https://bisq.eth' }).ok).toBe(true)
    service.providers.add(provider('btc', 5, ['BTC_NET_0_1@bisq.eth']))
    expect(service.useRouter.hasProvider('BTC_NET_0_1@bisq.eth', 'https://other.example')).toBe(true)
  })

  it('says which providers are being decided: only for the codes a pass names, while it is on its way, and until its removal', async () => {
    const { providers } = createStandardsService({ now: Date.now })
    expect(providers.settling(BTC), 'no pass is registered').toBeUndefined()
    let on: Promise<void> | undefined
    let end = (): void => {}
    const remove = providers.settlesWith([BTC, 'ETH_NET_0_1'], () => on)
    expect(providers.settling(BTC), 'no pass is on its way').toBeUndefined()
    on = new Promise<void>((resolve) => { end = resolve })
    expect(providers.settling(ETH_READ), 'a code the pass does not name').toBeUndefined()
    const waiting = providers.settling(BTC)
    expect(waiting).toBeDefined()
    let done = false
    void waiting?.then(() => { done = true })
    await Promise.resolve()
    expect(done).toBe(false)
    end()
    await waiting
    expect(done).toBe(true)
    on = new Promise<void>(() => {})
    remove()
    expect(providers.settling(BTC), 'a removed pass is not asked').toBeUndefined()
  })

  it('hands the page-facing door the same settlement, for a code the registry defines and for none it does not', () => {
    const service = createStandardsService({ now: Date.now })
    const on = new Promise<void>(() => {})
    service.providers.settlesWith([BTC, 'NOT_A_MODULE_0_1'], () => on)
    expect(service.useRouter.settling?.(BTC)).toBeDefined()
    expect(service.useRouter.settling?.(ETH_READ), 'a code the pass does not name').toBeUndefined()
    expect(service.useRouter.settling?.('NOT_A_MODULE_0_1'), 'a code the registry does not define has no providers to decide').toBeUndefined()
  })

  it('ends a wait when every pass named for the code has ended, and never rejects for a pass that failed', async () => {
    const { providers } = createStandardsService({ now: Date.now })
    providers.settlesWith([BTC], () => Promise.reject(new Error('the pass failed')))
    let end = (): void => {}
    providers.settlesWith([BTC], () => new Promise<void>((resolve) => { end = resolve }))
    let done = false
    const waiting = providers.settling(BTC)?.then(() => { done = true })
    await Promise.resolve()
    expect(done, 'the second pass is still on its way').toBe(false)
    end()
    await waiting
    expect(done).toBe(true)
  })
})

describe('the notes of which source served a site', () => {
  it('keeps the last name for a site\'s group, and forgets the site that asked longest ago past the cap', () => {
    const notes = createServedNotes()
    notes.note('https://a.example', 'CODE', 'fetch', 'first')
    notes.note('https://a.example', 'CODE', 'fetch', 'second')
    expect(notes.of('https://a.example', 'CODE', 'fetch')).toBe('second')
    for (let at = 0; at < MAX_SERVED_ORIGINS; at++) notes.note(`https://s${String(at)}.example`, 'CODE', 'fetch', 'x')
    expect(notes.of('https://a.example', 'CODE', 'fetch')).toBeUndefined()
    expect(notes.of('https://s0.example', 'CODE', 'fetch')).toBe('x')
  })
})
