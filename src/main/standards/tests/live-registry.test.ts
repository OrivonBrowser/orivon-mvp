import { describe, expect, it, vi } from 'vitest'
import { OFFICIAL_MODULE_SHA256, OFFICIAL_MODULES } from '../../../standards/official/index.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { createLiveRegistry, liveRegistry, unpinnedModules } from '../live-registry.js'

const BROWSER = { official: true } as const
const bisq = (code: string): StandardModule => ({ ...moduleJson(), code }) as StandardModule

describe('the live registry', () => {
  it('starts with the official modules, and one registry serves the process', () => {
    expect(liveRegistry()).toBe(liveRegistry())
    const codes = liveRegistry().view.list().map((module) => module.code).sort()
    expect(codes).toEqual(OFFICIAL_MODULES.map((module) => module.code).sort())
    expect(liveRegistry().view.groupsFor('ETH_NET_0_1_READONLY')).toEqual(['read'])
  })

  it('hands out a read side that cannot install', () => {
    const { view } = createLiveRegistry()
    expect('install' in view).toBe(false)
    expect('uninstall' in view).toBe(false)
  })

  it('will not start on an official module that differs from its pin, or has none', () => {
    const edited = { ...OFFICIAL_MODULES[0], title: 'Another title' } as StandardModule
    expect(unpinnedModules([edited], OFFICIAL_MODULE_SHA256)).toEqual([edited.code])
    expect(unpinnedModules(OFFICIAL_MODULES, OFFICIAL_MODULE_SHA256)).toEqual([])
    expect(() => createLiveRegistry([edited])).toThrow('differ from their pinned hashes')
    expect(() => createLiveRegistry(OFFICIAL_MODULES, {})).toThrow('differ from their pinned hashes')
  })

  it('installs a module its installer may define, and removes it again', () => {
    const live = createLiveRegistry()
    const installer = { official: false, host: 'https://bisq.eth' }
    expect(live.install(bisq('TRADE_0_1@bisq.eth'), installer).ok).toBe(true)
    expect(live.view.lookup('TRADE_0_1@bisq.eth')?.code).toBe('TRADE_0_1@bisq.eth')
    expect(live.uninstall('TRADE_0_1@bisq.eth', { official: false, host: 'https://evil.eth' })).toBe(false)
    expect(live.view.lookup('TRADE_0_1@bisq.eth')).not.toBeNull()
    expect(live.uninstall('TRADE_0_1@bisq.eth', installer)).toBe(true)
    expect(live.view.lookup('TRADE_0_1@bisq.eth')).toBeNull()
    expect(live.uninstall('TRADE_0_1@bisq.eth', installer)).toBe(false)
  })

  it('refuses a code the installer may not define: another origin, another scheme, a bare code from a third party', () => {
    const live = createLiveRegistry()
    for (const [code, installer] of [
      ['TRADE_0_1@bisq.eth', { official: false, host: 'https://evil.eth' }],
      ['TRADE_0_1@bisq.eth', { official: false, host: 'http://bisq.eth' }],
      ['TRADE_0_1@bisq.eth', { official: false }],
      ['TRADE_0_1', { official: false, host: 'https://bisq.eth' }]
    ] as const) {
      const result = live.install(bisq(code), installer)
      expect(result.ok, `${code} from ${installer.host ?? 'nowhere'}`).toBe(false)
    }
    expect(live.view.list()).toHaveLength(OFFICIAL_MODULES.length)
  })

  it('never replaces or removes an official code, whoever asks', () => {
    const live = createLiveRegistry()
    const impostor = { ...bisq('BTC_NET_0_1'), title: 'Impostor' } as StandardModule
    const result = live.install(impostor, BROWSER)
    expect(result).toMatchObject({ ok: false, errors: [expect.stringContaining('official code')] })
    expect(live.install(impostor, { official: false, host: 'https://bisq.eth' }).ok).toBe(false)
    expect(live.uninstall('BTC_NET_0_1', BROWSER)).toBe(false)
    expect(live.view.lookup('BTC_NET_0_1')?.title).toBe('Bitcoin network')
    expect(live.view.lookup('BTC_NET_0_1')?.functions).toHaveProperty('getUTXOs')
  })

  it('checks the module it stores: a code that reads differently each time cannot replace an official one', () => {
    const live = createLiveRegistry()
    let reads = 0
    const tricky = { ...bisq('TRADE_0_1@bisq.eth'), get code () { reads += 1; return reads === 1 ? 'TRADE_0_1@bisq.eth' : 'BTC_NET_0_1' } } as unknown as StandardModule
    live.install(tricky, { official: false, host: 'https://bisq.eth' })
    expect(live.view.lookup('BTC_NET_0_1')?.title).toBe('Bitcoin network')
    expect(live.install((() => 1) as never, BROWSER).ok).toBe(false)
  })

  it('refuses a module that is not valid or not a module at all, leaving the registry as it was', () => {
    const live = createLiveRegistry()
    const broken = bisq('FEED_0_1') as any
    broken.functions.getBlockHeight.deadlineMs = 10 ** 9
    expect(live.install(broken, BROWSER).ok).toBe(false)
    expect(live.install(null as never, BROWSER).ok).toBe(false)
    expect(live.install({ code: 5 } as never, BROWSER).ok).toBe(false)
    expect(live.view.list()).toHaveLength(OFFICIAL_MODULES.length)
  })
})


describe('what waits for the registry to be free', () => {
  it('runs every pass when one throws, and the end of the hold does not throw', () => {
    const live = createLiveRegistry()
    const ran: string[] = []
    const warned: string[] = []
    const spy = vi.spyOn(console, 'warn').mockImplementation((line: unknown) => { warned.push(String(line)) })
    try {
      const end = live.hold()
      live.whenFree(() => { ran.push('a') })
      live.whenFree(() => { throw new Error('the pass failed') })
      live.whenFree(() => { ran.push('c') })
      expect(() => { end() }).not.toThrow()
    } finally {
      spy.mockRestore()
    }
    expect(ran).toEqual(['a', 'c'])
    expect(warned).toEqual(['[standards] a pass that waited for the registry to be free failed: Error: the pass failed'])
    // Nothing is left waiting: a later hold runs only what waits then.
    const again = live.hold()
    live.whenFree(() => { ran.push('d') })
    again()
    expect(ran).toEqual(['a', 'c', 'd'])
  })
})

describe('a hold on the live registry', () => {
  it('runs what waits for the registry at once when nothing holds it', () => {
    const live = createLiveRegistry()
    const ran: string[] = []
    live.whenFree(() => { ran.push('free') })
    expect(ran).toEqual(['free'])
  })

  it('makes what waits for the registry wait until the last hold has ended, each end counting once', () => {
    const live = createLiveRegistry()
    const ran: string[] = []
    const first = live.hold()
    const second = live.hold()
    live.whenFree(() => { ran.push('a') })
    live.whenFree(() => { ran.push('b') })
    first()
    first()
    expect(ran).toEqual([])
    second()
    expect(ran).toEqual(['a', 'b'])
    live.whenFree(() => { ran.push('c') })
    expect(ran).toEqual(['a', 'b', 'c'])
  })
})
