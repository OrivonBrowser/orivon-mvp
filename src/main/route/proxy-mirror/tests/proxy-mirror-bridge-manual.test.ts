// A manual or script setting that a script of Orivon's own cannot be made from, or whose composed script answers differently from Chromium's, is carried by
// the bridge where it listens: the plain copy has no name front in it, so a name on the integration path would be held for the whole run and prefetch
// for it would reach the computer's proxy. With no bridge listening the plain copy stays. Driven on a fake clock.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseKdeSettings } from '../read-kde.js'
import type { SystemSettings } from '../settings-source.js'
import { BRIDGE, PROXY, setup } from './proxy-mirror-bridge.test-helpers.js'

const RULES = 'http=proxy.test:3128;https=proxy.test:3128'
const manual = (exceptions: readonly string[], proxyRules = RULES): SystemSettings => ({ kind: 'manual', proxyRules, exceptions })

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('the exceptions KDE writes by default, where the bridge listens', () => {
  const kde = (noProxyFor: string): SystemSettings => parseKdeSettings([`[Proxy Settings]\nProxyType=1\nhttpProxy=proxy.test 3128\nhttpsProxy=proxy.test 3128\nNoProxyFor=${noProxyFor}\n`])

  it.each(['localhost,127.0.0.1,::1', '::1', 'localhost,127.0.0.1,::1,fe80::1,2001:db8::1'])('are composed, and the bridge does not carry the whole browser for %s', async (list) => {
    const { mirror, world } = setup(kde(list), { source: 'kde', answer: PROXY })
    await mirror.start()
    expect(mirror.isBridge(mirror.config())).toBe(false)
    expect(mirror.status()).toMatchObject({ state: 'mirrored', reason: 'copied', config: 'composed' })
    expect(world.applied).toHaveLength(1)
    mirror.stop()
  })
})

describe('a manual setting the composer refuses, where the bridge listens', () => {
  it.each<[string, SystemSettings]>([
    ['a bypass list with <-loopback>, as a debugging proxy writes it', manual(['<-loopback>'])],
    ['a proxy rule Chromium reads another way (quic://)', manual([], 'http=quic://q.test:1;https=quic://q.test:1')],
    ['an exception with a letter outside ASCII', manual(['*.bücher.test'])],
    ['an exception with an IPv6 address behind a scheme', manual(['http://2001:db8::1'])]
  ])('is carried by the bridge: %s', async (_name, settings) => {
    const { mirror, world } = setup(settings)
    await mirror.start()
    expect(mirror.config()).toEqual(BRIDGE)
    expect(mirror.isBridge(mirror.config())).toBe(true)
    expect(mirror.status()).toMatchObject({ mode: 'manual', reason: 'unsupported', state: 'bridged', config: 'bridge' })
    expect(world.applied).toEqual([BRIDGE])
    mirror.stop()
  })

  it.each<[string, SystemSettings]>([
    ['a bypass list with <-loopback>', manual(['<-loopback>'])],
    ['an exception with a letter outside ASCII', manual(['*.bücher.test'])]
  ])('keeps the plain copy where no bridge listens: %s', async (_name, settings) => {
    const { mirror } = setup(settings, { bridgePort: undefined })
    await mirror.start()
    expect(mirror.isBridge(mirror.config())).toBe(false)
    expect(mirror.status()).toMatchObject({ state: 'mirrored', reason: 'copied', config: 'copied' })
    mirror.stop()
  })

  it('goes back to the plain copy when the bridge stops listening, and to the bridge when it listens again', async () => {
    const { mirror, world } = setup(manual(['<-loopback>']))
    await mirror.start()
    expect(mirror.config()).toEqual(BRIDGE)
    world.bridgePort = undefined
    await vi.advanceTimersByTimeAsync(2_100)
    expect(mirror.isBridge(mirror.config())).toBe(false)
    expect(mirror.status()).toMatchObject({ state: 'mirrored', config: 'copied' })
    world.bridgePort = 41_000
    await vi.advanceTimersByTimeAsync(2_100)
    expect(mirror.config()).toEqual(BRIDGE)
    mirror.stop()
  })

  it('leaves a manual setting the composer carries to the composed script', async () => {
    const { mirror } = setup(manual([]), { answer: 'PROXY proxy.test:3128' })
    await mirror.start()
    expect(mirror.status()).toMatchObject({ state: 'mirrored', reason: 'copied', config: 'composed' })
    expect(mirror.isBridge(mirror.config())).toBe(false)
    mirror.stop()
  })
})

describe('a setting whose composed script differs from Chromium\'s answers, where the bridge listens', () => {
  it('is carried by the bridge once a fresh read still differs, and never by the plain copy', async () => {
    const { mirror, world } = setup(manual([]))
    world.checkDiffers = true
    await mirror.start()
    expect(mirror.config()).toEqual(BRIDGE)
    expect(mirror.status()).toMatchObject({ mode: 'manual', reason: 'disagrees', state: 'bridged', config: 'bridge', check: 'differs' })
    expect(mirror.status().codeFree, 'no session is on the system\'s config to be asked').toBeUndefined()
    mirror.stop()
  })

  it('keeps the plain copy, as before, where no bridge listens', async () => {
    const { mirror, world } = setup(manual([]), { bridgePort: undefined })
    world.checkDiffers = true
    await mirror.start()
    expect(mirror.isBridge(mirror.config())).toBe(false)
    expect(mirror.status()).toMatchObject({ reason: 'disagrees' })
    mirror.stop()
  })
})
