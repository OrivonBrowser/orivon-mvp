// A computer that finds its own proxy script (settings that say to look for one, and Chromium's own answer showing it found one): the mirror
// finds the same script, copies it as it copies one the settings name, and keeps the bridge for what it cannot find or Chromium's answers
// reject. Driven on a fake clock over a model of Chromium's two sessions, which run the text of each script in a context of their own.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SystemProxyConfig } from '../../system-follow.js'
import { ANSWER_EVERY_MS, createProxyMirror, READ_EVERY_MS } from '../proxy-mirror.js'
import type { ProxyMirror } from '../proxy-mirror.js'
import { DISCOVER_EVERY_MS } from '../discovered-script.js'
import type { SettingsSourceName, SystemSettings } from '../settings-source.js'
import { FRONT, normalised, routing } from './name-script.test-helpers.js'
import { runPac } from './pac-vm.test-helpers.js'

const BRIDGE_PORT = 41_000
const ADDRESS = 'http://wpad.corp.test/wpad.dat'
const PROXY = 'PROXY proxy.corp.test:8080'
const script = (answer: string): string => `function FindProxyForURL (url, host) { return host === 'intranet.corp.test' ? 'DIRECT' : '${answer}' }`

interface World {
  settings: SystemSettings
  /** What Chromium's own session finds: the script it found by itself, or none. */
  chromiumFinds: string | undefined
  /** What each address of the search serves; an address not listed fails. */
  served: Map<string, string>
  candidates: string[]
  bridgePort: number | undefined
  fetched: string[]
  searches: number
  applied: SystemProxyConfig[]
  checked: SystemProxyConfig[]
}

function sourceOf (config: SystemProxyConfig): string {
  return Buffer.from((config.pacScript ?? '').split(',')[1] ?? '', 'base64').toString('latin1')
}

function setup (options: { source?: SettingsSourceName, discover?: boolean } = {}): { mirror: ProxyMirror, world: World, lines: string[] } {
  const world: World = { settings: { kind: 'detect' }, chromiumFinds: script(PROXY), served: new Map([[ADDRESS, script(PROXY)]]), candidates: [ADDRESS], bridgePort: BRIDGE_PORT, fetched: [], searches: 0, applied: [], checked: [] }
  const lines: string[] = []
  let checking: SystemProxyConfig | undefined
  const chromiumAnswer = (url: string): string => world.chromiumFinds === undefined ? 'DIRECT' : normalised(runPac(world.chromiumFinds).answer(url))
  const mirror = createProxyMirror({
    source: options.source ?? 'windows',
    environment: {},
    read: async () => world.settings,
    ...(options.discover === false ? {} : { discover: async () => { world.searches += 1; return world.candidates } }),
    fetchScript: async (url) => {
      world.fetched.push(url)
      const text = world.served.get(url)
      if (text === undefined) throw new Error('not found')
      return text
    },
    systemAnswer: async (url) => world.settings.kind === 'detect' ? chromiumAnswer(url) : 'DIRECT',
    check: {
      set: async (config) => { checking = config; world.checked.push(config) },
      answer: async (url) => checking?.mode === 'pac_script' ? normalised(runPac(sourceOf(checking)).answer(url)) : chromiumAnswer(url)
    },
    apply: async () => { world.applied.push(mirror.config()); return true },
    routing: () => routing(),
    bridgePort: () => world.bridgePort,
    log: (line) => { lines.push(line) }
  })
  return { mirror, world, lines }
}

/** What the sessions that follow the system answer for `url` under the mirror's config now. */
function sessionsAnswer (mirror: ProxyMirror, url: string): unknown {
  const config = mirror.config()
  expect(config.mode).toBe('pac_script')
  return runPac(sourceOf(config)).answer(url)
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('a computer that finds its proxy script itself', () => {
  it('is copied as a composed script when the script found answers as Chromium does: the front for a name on the integration path, the script\'s own answer for the rest', async () => {
    const { mirror, world, lines } = setup()
    await mirror.start()
    expect(mirror.status()).toMatchObject({ mode: 'detect', state: 'mirrored', reason: 'copied', config: 'composed', composedFrom: 'discovered', check: 'agrees' })
    expect(mirror.isBridge(mirror.config())).toBe(false)
    expect(sessionsAnswer(mirror, 'https://ordinary.test/')).toBe(PROXY)
    expect(sessionsAnswer(mirror, 'https://intranet.corp.test/')).toBe('DIRECT')
    expect(sessionsAnswer(mirror, 'https://x.eth/')).toBe(FRONT)
    expect(world.fetched).toEqual([ADDRESS])
    expect(lines).toContain('[route] proxy script search: found a script')
    expect(lines.join('\n')).not.toMatch(/wpad|corp\.test/)
    mirror.stop()
  })

  it('is copied where no bridge listens as well, and left to the system when no script is found', async () => {
    const found = setup()
    found.world.bridgePort = undefined
    await found.mirror.start()
    expect(found.mirror.status()).toMatchObject({ state: 'mirrored', config: 'composed', composedFrom: 'discovered' })
    found.mirror.stop()
    const none = setup()
    none.world.bridgePort = undefined
    none.world.served = new Map()
    await none.mirror.start()
    expect(none.mirror.status()).toMatchObject({ mode: 'detect', state: 'system', reason: 'detect', config: 'system' })
    none.mirror.stop()
  })

  it('is carried by the bridge when no script is found, as it was before a search was made', async () => {
    const { mirror, world } = setup()
    world.served = new Map()
    await mirror.start()
    expect(mirror.status()).toMatchObject({ mode: 'detect', state: 'bridged', reason: 'detect', config: 'bridge' })
    expect(mirror.isBridge(mirror.config())).toBe(true)
    mirror.stop()
  })

  it('is carried by the bridge when the script found does not answer as Chromium does, and it is never the one applied', async () => {
    const { mirror, world } = setup()
    world.served = new Map([[ADDRESS, script('PROXY other.corp.test:3128')]])
    await mirror.start()
    expect(mirror.status()).toMatchObject({ mode: 'detect', state: 'bridged', reason: 'disagrees', config: 'bridge' })
    expect(mirror.isBridge(mirror.config())).toBe(true)
    expect(world.checked.length).toBeGreaterThan(0)
    mirror.stop()
  })

  it('is carried by the bridge, with nothing fetched, where the mirror is given no places to look', async () => {
    const { mirror, world } = setup({ discover: false })
    await mirror.start()
    expect(mirror.status()).toMatchObject({ state: 'bridged', reason: 'detect' })
    expect(world.fetched).toEqual([])
    mirror.stop()
  })

  it('is composed over DIRECT, and nothing is searched for, where Chromium found no script', async () => {
    const { mirror, world } = setup()
    world.chromiumFinds = undefined
    await mirror.start()
    expect(mirror.status()).toMatchObject({ mode: 'detect', state: 'mirrored', config: 'composed', composedFrom: 'direct' })
    expect(world.searches).toBe(0)
    expect(world.fetched).toEqual([])
    mirror.stop()
  })

  it('is looked for in order, and the address that fails is passed over', async () => {
    const { mirror, world } = setup()
    world.candidates = ['http://wpad.a.test/wpad.dat', ADDRESS, 'http://wpad.b.test/wpad.dat']
    await mirror.start()
    expect(mirror.status()).toMatchObject({ state: 'mirrored', composedFrom: 'discovered' })
    expect(world.fetched).toEqual(['http://wpad.a.test/wpad.dat', ADDRESS])
    mirror.stop()
  })

  it('is searched for once while the network is the same, and the sessions are left as they are', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    const applied = world.applied.length
    await vi.advanceTimersByTimeAsync(4 * READ_EVERY_MS)
    expect(world.searches).toBe(1)
    expect(world.applied.length).toBe(applied)
    expect(mirror.status()).toMatchObject({ state: 'mirrored', composedFrom: 'discovered' })
    mirror.stop()
  })

  it('follows the network: another proxy found by the same search is copied once Chromium\'s answers move, and a network with none goes back to the bridge', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    expect(sessionsAnswer(mirror, 'https://ordinary.test/')).toBe(PROXY)
    await vi.advanceTimersByTimeAsync(ANSWER_EVERY_MS)
    world.chromiumFinds = script('PROXY second.corp.test:8080')
    world.served = new Map([[ADDRESS, script('PROXY second.corp.test:8080')]])
    await vi.advanceTimersByTimeAsync(3 * READ_EVERY_MS)
    expect(mirror.status()).toMatchObject({ state: 'mirrored', composedFrom: 'discovered', check: 'agrees' })
    expect(sessionsAnswer(mirror, 'https://ordinary.test/')).toBe('PROXY second.corp.test:8080')
    expect(world.searches).toBe(2)
    world.chromiumFinds = script('PROXY third.corp.test:8080')
    world.served = new Map()
    await vi.advanceTimersByTimeAsync(3 * READ_EVERY_MS)
    expect(mirror.status()).toMatchObject({ state: 'bridged', reason: 'detect' })
    mirror.stop()
  })

  it('is searched for again after half an hour even when nothing moved, and the script as it is then is copied', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    expect(sessionsAnswer(mirror, 'https://edited.test/')).toBe(PROXY)
    world.served = new Map([[ADDRESS, `function FindProxyForURL (url, host) { return host === 'edited.test' ? 'DIRECT' : '${PROXY}' }`]])
    vi.setSystemTime(Date.now() + DISCOVER_EVERY_MS - 1)
    await mirror.refresh()
    expect(world.searches).toBe(1)
    vi.setSystemTime(Date.now() + 1)
    await mirror.refresh()
    expect(world.searches).toBe(2)
    expect(mirror.status()).toMatchObject({ state: 'mirrored', composedFrom: 'discovered', check: 'agrees' })
    expect(sessionsAnswer(mirror, 'https://edited.test/')).toBe('DIRECT')
    mirror.stop()
  })

  it('is forgotten when the settings stop looking for a script, and searched for again when they do', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    world.settings = { kind: 'none' }
    await mirror.refresh()
    expect(mirror.status()).toMatchObject({ mode: 'none', composedFrom: 'direct' })
    world.settings = { kind: 'detect' }
    await mirror.refresh()
    expect(world.searches).toBe(2)
    mirror.stop()
  })
})
