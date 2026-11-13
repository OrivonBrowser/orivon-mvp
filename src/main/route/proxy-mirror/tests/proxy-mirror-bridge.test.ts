// What the mirror does with a setting it does not copy where the bridge listens: the sessions are pointed at the bridge instead of left on the
// system's own config, a copy Chromium's answers rejected falls back to the bridge, a computer's proxy that asks for a sign-in puts the sessions back
// on the system's config at once, and the bridge is tried again only once the settings or Chromium's answers differ. Driven on a fake clock.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SystemProxyConfig } from '../../system-follow.js'
import { createProxyMirror } from '../proxy-mirror.js'
import type { ProxyMirror } from '../proxy-mirror.js'
import type { SettingsSourceName, SystemSettings } from '../settings-source.js'
import { normalised, routing } from './name-script.test-helpers.js'
import { runPac } from './pac-vm.test-helpers.js'

const PROXY = 'PROXY proxy.test:3128'
const BRIDGE_PORT = 41_000
const MANUAL: SystemSettings = { kind: 'manual', proxyRules: 'http=proxy.test:3128;https=proxy.test:3128', exceptions: ['localhost'] }

interface World {
  settings: SystemSettings
  /** What Chromium's own session answers for every address. */
  answer: string
  /** The check session answers every address with a proxy no setting names, so that no copy agrees with Chromium. */
  checkDiffers: boolean
  bridgePort: number | undefined
  fetched: boolean
  applied: SystemProxyConfig[]
}

function sourceOf (config: SystemProxyConfig): string {
  return Buffer.from((config.pacScript ?? '').split(',')[1] ?? '', 'base64').toString('latin1')
}

function setup (settings: SystemSettings, options: { source?: SettingsSourceName, environment?: Record<string, string>, bridgePort?: number | undefined, answer?: string } = {}): { mirror: ProxyMirror, world: World, lines: string[] } {
  const world: World = { settings, answer: options.answer ?? 'DIRECT', checkDiffers: false, bridgePort: 'bridgePort' in options ? options.bridgePort : BRIDGE_PORT, fetched: true, applied: [] }
  const lines: string[] = []
  let checking: SystemProxyConfig | undefined
  const mirror = createProxyMirror({
    source: options.source ?? 'gnome',
    environment: options.environment ?? {},
    read: async () => world.settings,
    fetchScript: async () => {
      if (!world.fetched) throw new Error('no script')
      return 'function FindProxyForURL() { return "DIRECT" }'
    },
    systemAnswer: async () => world.answer,
    check: {
      set: async (config) => { checking = config },
      answer: async (url) => {
        if (world.checkDiffers) return 'PROXY nobody.test:1'
        return checking?.mode === 'pac_script' ? normalised(runPac(sourceOf(checking)).answer(url)) : world.answer
      }
    },
    apply: async () => { world.applied.push(mirror.config()); return true },
    routing: () => routing(),
    bridgePort: () => world.bridgePort,
    log: (line) => { lines.push(line) }
  })
  return { mirror, world, lines }
}

const BRIDGE = { mode: 'fixed_servers' as const, proxyRules: `http://127.0.0.1:${String(BRIDGE_PORT)}`, proxyBypassRules: '<-loopback>' }

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('a setting the mirror does not copy, where the bridge listens', () => {
  it.each<[string, SystemSettings, SettingsSourceName]>([
    ['settings Orivon cannot carry (an unsupported setting)', { kind: 'unsupported' }, 'kde'],
    ['the environment\'s proxy variables', { kind: 'unsupported' }, 'environment'],
    ['settings that cannot be read', { kind: 'unreadable' }, 'gnome'],
    ['a script that cannot be fetched', { kind: 'script', url: 'http://wpad.test/proxy.pac' }, 'gnome']
  ])('is carried by the bridge: %s', async (_name, settings, source) => {
    const { mirror, world } = setup(settings, { source })
    world.fetched = false
    await mirror.start()
    expect(mirror.config()).toEqual(BRIDGE)
    expect(mirror.bridgeConfig()).toBe(mirror.config())
    expect(mirror.isBridge(mirror.config())).toBe(true)
    expect(mirror.composedConfig()).toBeUndefined()
    expect(mirror.status()).toMatchObject({ state: 'bridged', config: 'bridge' })
    expect(world.applied).toEqual([BRIDGE])
    mirror.stop()
  })

  it('names why the setting was not copied, in a fixed word, and no address', async () => {
    const { mirror } = setup({ kind: 'unsupported' }, { source: 'kde' })
    await mirror.start()
    expect(mirror.status()).toMatchObject({ mode: 'unsupported', reason: 'unsupported', state: 'bridged', config: 'bridge' })
    expect(JSON.stringify(mirror.status())).not.toContain('127.0.0.1')
    expect(JSON.stringify(mirror.status())).not.toContain(String(BRIDGE_PORT))
    mirror.stop()
  })

  it('is carried by the bridge where a search for a script found one, and not where it found none', async () => {
    const found = setup({ kind: 'detect' }, { answer: PROXY })
    await found.mirror.start()
    expect(found.mirror.config()).toEqual(BRIDGE)
    expect(found.mirror.status()).toMatchObject({ mode: 'detect', reason: 'detect', state: 'bridged' })
    found.mirror.stop()
    const none = setup({ kind: 'detect' }, { answer: 'DIRECT' })
    await none.mirror.start()
    expect(none.mirror.status()).toMatchObject({ state: 'mirrored', config: 'composed' })
    expect(none.mirror.isBridge(none.mirror.config())).toBe(false)
    none.mirror.stop()
  })

  it('is carried by the bridge where the desktop gives no proxy and the environment names one, and composed where it does not', async () => {
    const named = setup({ kind: 'none' }, { source: 'gnome', environment: { https_proxy: 'http://proxy.test:3128' } })
    await named.mirror.start()
    expect(named.mirror.status()).toMatchObject({ mode: 'none', reason: 'no-proxy', state: 'bridged', config: 'bridge' })
    named.mirror.stop()
    const plain = setup({ kind: 'none' }, { source: 'gnome', environment: {} })
    await plain.mirror.start()
    expect(plain.mirror.status()).toMatchObject({ state: 'mirrored', config: 'composed' })
    plain.mirror.stop()
  })

  it('takes the bridge in place of the system for a copy Chromium\'s own answers rejected, and says the check differed', async () => {
    const { mirror, world } = setup(MANUAL)
    world.checkDiffers = true
    await mirror.start()
    expect(mirror.config()).toEqual(BRIDGE)
    expect(mirror.status()).toMatchObject({ mode: 'manual', reason: 'disagrees', state: 'bridged', config: 'bridge', check: 'differs' })
    mirror.stop()
  })

  it('is left to the system as before where there is no bridge to carry it', async () => {
    const { mirror } = setup({ kind: 'unsupported' }, { source: 'kde', bridgePort: undefined })
    await mirror.start()
    expect(mirror.config()).toEqual({ mode: 'system' })
    expect(mirror.bridgeConfig()).toBeUndefined()
    expect(mirror.status()).toMatchObject({ state: 'system', reason: 'unsupported', config: 'system' })
    mirror.stop()
  })

  it('leaves a setting it copies to the copy: the bridge carries only what is not copied', async () => {
    const { mirror } = setup(MANUAL)
    await mirror.start()
    expect(mirror.status()).toMatchObject({ state: 'mirrored', config: 'composed' })
    expect(mirror.isBridge(mirror.config())).toBe(false)
    expect(mirror.bridgeConfig()).toBeUndefined()
    mirror.stop()
  })

  it('writes a line that says the bridge carries it, with no address', async () => {
    const { mirror, lines } = setup({ kind: 'unsupported' }, { source: 'kde' })
    await mirror.start()
    expect(lines.join('\n')).toContain('carried by the bridge (kde, unsupported, unsupported)')
    expect(lines.join('\n')).not.toContain('127.0.0.1')
    mirror.stop()
  })
})

describe('switching between the copy and the bridge', () => {
  it('moves the sessions to the bridge when a setting the mirror copied turns into one it does not, and back when it can be copied again', async () => {
    const { mirror, world } = setup(MANUAL)
    await mirror.start()
    expect(mirror.status()).toMatchObject({ state: 'mirrored', config: 'composed' })
    world.settings = { kind: 'unsupported' }
    await mirror.refresh()
    expect(mirror.config()).toEqual(BRIDGE)
    expect(mirror.status()).toMatchObject({ state: 'bridged', reason: 'unsupported' })
    world.settings = MANUAL
    await mirror.refresh()
    expect(mirror.isBridge(mirror.config())).toBe(false)
    expect(mirror.status()).toMatchObject({ state: 'mirrored', config: 'composed' })
    mirror.stop()
  })

  it('keeps the bridge through a read that fails, as it keeps a copy: nothing was decided', async () => {
    const { mirror, world } = setup({ kind: 'unsupported' }, { source: 'kde' })
    await mirror.start()
    world.settings = { kind: 'unreadable' }
    await mirror.refresh()
    expect(mirror.config()).toEqual(BRIDGE)
    mirror.stop()
  })

  it('points the sessions at the bridge again when it listens on another port, and a session on the older config is still known as on a bridge', async () => {
    const { mirror, world } = setup({ kind: 'unsupported' }, { source: 'kde' })
    await mirror.start()
    const older = mirror.config()
    world.bridgePort = BRIDGE_PORT + 1
    await vi.advanceTimersByTimeAsync(2_100)
    expect(mirror.config()).toEqual({ ...BRIDGE, proxyRules: `http://127.0.0.1:${String(BRIDGE_PORT + 1)}` })
    expect(mirror.isBridge(older)).toBe(true)
    expect(mirror.isBridge(mirror.config())).toBe(true)
    expect(mirror.isBridge({ ...BRIDGE })).toBe(false)
    mirror.stop()
  })

  it('puts the sessions on the system\'s config when the bridge stops listening, and back on the bridge when it listens again', async () => {
    const { mirror, world } = setup({ kind: 'unsupported' }, { source: 'kde' })
    await mirror.start()
    world.bridgePort = undefined
    await vi.advanceTimersByTimeAsync(2_100)
    expect(mirror.config()).toEqual({ mode: 'system' })
    expect(mirror.status()).toMatchObject({ state: 'system', reason: 'unsupported' })
    world.bridgePort = BRIDGE_PORT
    await vi.advanceTimersByTimeAsync(2_100)
    expect(mirror.config()).toEqual(BRIDGE)
    mirror.stop()
  })
})

describe('the computer\'s proxy asks for a sign-in', () => {
  it('puts the sessions back on the system\'s own config at once, and says why in the status and the log', async () => {
    const { mirror, world, lines } = setup({ kind: 'unsupported' }, { source: 'kde' })
    await mirror.start()
    expect(world.applied).toHaveLength(1)
    mirror.signIn()
    expect(mirror.config()).toEqual({ mode: 'system' })
    expect(mirror.bridgeConfig()).toBeUndefined()
    expect(mirror.status()).toMatchObject({ state: 'system', reason: 'sign-in', mode: 'unsupported', config: 'system' })
    await vi.advanceTimersByTimeAsync(0)
    expect(world.applied.at(-1)).toEqual({ mode: 'system' })
    expect(lines.at(-1)).toContain('left to the system (kde, unsupported, sign-in)')
    mirror.stop()
  })

  it('is told once for each connection that met it and acts once', async () => {
    const { mirror, world } = setup({ kind: 'unsupported' }, { source: 'kde' })
    await mirror.start()
    mirror.signIn()
    mirror.signIn()
    mirror.signIn()
    await vi.advanceTimersByTimeAsync(0)
    expect(world.applied).toHaveLength(2)
    mirror.stop()
  })

  it('does nothing for a session that was not on the bridge', async () => {
    const { mirror, world } = setup(MANUAL)
    await mirror.start()
    const before = world.applied.length
    mirror.signIn()
    await vi.advanceTimersByTimeAsync(0)
    expect(world.applied).toHaveLength(before)
    expect(mirror.status()).toMatchObject({ state: 'mirrored', config: 'composed' })
    mirror.stop()
  })

  it('does not try the bridge again while the settings and Chromium\'s answers are what they were', async () => {
    const { mirror, world } = setup({ kind: 'unsupported' }, { source: 'kde' })
    await mirror.start()
    mirror.signIn()
    await vi.advanceTimersByTimeAsync(0)
    for (let read = 0; read < 3; read += 1) await mirror.refresh()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mirror.config()).toEqual({ mode: 'system' })
    expect(mirror.status()).toMatchObject({ state: 'system', reason: 'sign-in' })
    expect(world.applied.filter((config) => config.mode === 'fixed_servers')).toHaveLength(1)
    mirror.stop()
  })

  it('tries the bridge again at the next pass whose settings changed', async () => {
    const { mirror, world } = setup({ kind: 'unsupported' }, { source: 'kde' })
    await mirror.start()
    mirror.signIn()
    await vi.advanceTimersByTimeAsync(0)
    world.settings = { kind: 'detect' }
    world.answer = PROXY
    await mirror.refresh()
    expect(mirror.config()).toEqual(BRIDGE)
    expect(mirror.status()).toMatchObject({ state: 'bridged', mode: 'detect' })
    mirror.stop()
  })

  it('tries the bridge again when Chromium\'s answers changed, a proxy turned on or moved', async () => {
    const { mirror, world } = setup({ kind: 'detect' }, { answer: PROXY })
    await mirror.start()
    mirror.signIn()
    await vi.advanceTimersByTimeAsync(0)
    world.answer = 'PROXY other.test:8080'
    await vi.advanceTimersByTimeAsync(2_100)
    expect(mirror.config()).toEqual(BRIDGE)
    mirror.stop()
  })

  it('tries the bridge again when it listens on another port', async () => {
    const { mirror, world } = setup({ kind: 'unsupported' }, { source: 'kde' })
    await mirror.start()
    mirror.signIn()
    await vi.advanceTimersByTimeAsync(0)
    world.bridgePort = BRIDGE_PORT + 7
    await vi.advanceTimersByTimeAsync(2_100)
    expect(mirror.status()).toMatchObject({ state: 'bridged' })
    expect(mirror.config()).toMatchObject({ proxyRules: `http://127.0.0.1:${String(BRIDGE_PORT + 7)}` })
    mirror.stop()
  })

  it('is told to the pass listeners, so whoever follows the mirror sees the sessions are on the system', async () => {
    const { mirror } = setup({ kind: 'unsupported' }, { source: 'kde' })
    const seen: string[] = []
    mirror.onPass((pass) => { seen.push(pass.status.reason) })
    await mirror.start()
    mirror.signIn()
    await vi.advanceTimersByTimeAsync(0)
    expect(seen.at(-1)).toBe('sign-in')
    mirror.stop()
  })
})
