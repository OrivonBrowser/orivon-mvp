import { describe, expect, it } from 'vitest'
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
    expect(live.uninstall('TRADE_0_1@bisq.eth')).toBe(true)
    expect(live.view.lookup('TRADE_0_1@bisq.eth')).toBeNull()
    expect(live.uninstall('TRADE_0_1@bisq.eth')).toBe(false)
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
    expect(live.uninstall('BTC_NET_0_1')).toBe(false)
    expect(live.view.lookup('BTC_NET_0_1')?.title).toBe('Bitcoin network')
    expect(live.view.lookup('BTC_NET_0_1')?.functions).toHaveProperty('getUTXOs')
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
