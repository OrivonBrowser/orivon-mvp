// Which settings the bridge carries, and the config that points a session at it.

import { describe, expect, it } from 'vitest'
import { BRIDGE_BYPASS, bridgeCarries, bridgeConfigFor } from '../bridge-mode.js'
import type { BridgeFacts } from '../bridge-mode.js'
import type { MirrorReason } from '../mirror-status.js'

const facts = (reason: MirrorReason, over: Partial<BridgeFacts> = {}): BridgeFacts => ({ reason, source: 'gnome', environment: {}, probe: 'unsure', ...over })

describe('the config that points a session at the bridge', () => {
  it('names the bridge\'s loopback port and bypasses nothing but what the bridge itself must not be sent', () => {
    expect(bridgeConfigFor(41_000)).toEqual({ mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:41000', proxyBypassRules: '<-loopback>' })
    expect(BRIDGE_BYPASS).toBe('<-loopback>')
  })

  it('bypasses a developer run\'s names as well, so that Chromium resolves them itself and the launch rules map them to loopback', () => {
    expect(bridgeConfigFor(41_000, ['app.eth', 'dev-2.example.eth'])).toEqual({ mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:41000', proxyBypassRules: '<-loopback>;app.eth;dev-2.example.eth' })
    expect(bridgeConfigFor(41_000, [])).toEqual(bridgeConfigFor(41_000))
  })

  it('keeps a name that is not a plain host out of the list, so that nothing of the list\'s own syntax rides in on a name', () => {
    const config = bridgeConfigFor(41_000, ['app.eth', '*.eth', 'a;b.eth', 'a,b.eth', '<local>', 'app.eth:8080', '-x.eth', 'x.eth.', ' x.eth', ''])
    expect(config.proxyBypassRules).toBe('<-loopback>;app.eth')
  })
})

describe('which settings the bridge carries', () => {
  it.each<MirrorReason>(['unsupported', 'unreadable', 'disagrees', 'unfetched'])('carries %s', (reason) => {
    expect(bridgeCarries(facts(reason))).toBe(true)
  })

  it.each<MirrorReason>(['copied', 'starting', 'held', 'no-reader', 'sign-in'])('does not carry %s', (reason) => {
    expect(bridgeCarries(facts(reason))).toBe(false)
  })

  it('carries a search for a script only once Chromium\'s answer shows it found one', () => {
    expect(bridgeCarries(facts('detect', { probe: 'not-direct' }))).toBe(true)
    expect(bridgeCarries(facts('detect', { probe: 'direct' }))).toBe(false)
    expect(bridgeCarries(facts('detect', { probe: 'unsure' }))).toBe(false)
  })

  it('carries no proxy only where GNOME or KDE give none and the environment names one', () => {
    const env = { https_proxy: 'http://proxy.test:3128' }
    expect(bridgeCarries(facts('no-proxy', { source: 'gnome', environment: env }))).toBe(true)
    expect(bridgeCarries(facts('no-proxy', { source: 'kde', environment: env }))).toBe(true)
    expect(bridgeCarries(facts('no-proxy', { source: 'gnome' }))).toBe(false)
    expect(bridgeCarries(facts('no-proxy', { source: 'windows', environment: env }))).toBe(false)
    expect(bridgeCarries(facts('no-proxy', { source: 'environment', environment: env }))).toBe(false)
  })
})
