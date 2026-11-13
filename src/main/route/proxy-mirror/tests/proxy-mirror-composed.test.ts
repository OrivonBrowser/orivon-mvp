// Where the name front listens the mirror tries one script of Orivon's own first: the front for a name on the integration path and the
// computer's answer for every other host, checked against Chromium's own answers on hosts the script leaves to the computer. Driven on a
// fake clock over a model of the two sessions, which run the composed text in a context of their own.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SystemProxyConfig } from '../../system-follow.js'
import { createProxyMirror, ANSWER_EVERY_MS, READ_EVERY_MS } from '../proxy-mirror.js'
import type { ProxyMirror } from '../proxy-mirror.js'
import type { NameRouting } from '../name-routing.js'
import type { SystemSettings } from '../settings-source.js'
import { FRONT, normalised, routing } from './name-script.test-helpers.js'
import { runPac } from './pac-vm.test-helpers.js'

const PROXY = 'PROXY proxy.test:3128'
const MANUAL: SystemSettings = { kind: 'manual', proxyRules: 'http=proxy.test:3128;https=proxy.test:3128', exceptions: ['localhost', '*.corp.test', '10.0.0.0/8'] }
const SCRIPT_URL = 'http://wpad.test/proxy.pac'
const SCRIPT_TEXT = `function FindProxyForURL(url, host) { return host === 'corp.test' ? 'DIRECT' : '${PROXY}' }`

interface World {
  settings: SystemSettings
  routing: NameRouting | undefined
  /** What Chromium's own session says for an address instead of what its settings give. */
  systemSays: (url: string) => string | undefined
  applied: SystemProxyConfig[]
  set: SystemProxyConfig[]
  asked: string[]
  /** What the check session was asked about. */
  checked: string[]
  /** The check session's answers never come. */
  hangCheck: boolean
  /** What the pass sampled the ordinary addresses as, for detection. */
  detectsProxy: boolean
}

/** Chromium's answer for `url` under manual rules and exceptions: what the sessions are modelled to say. */
function manualAnswer (settings: Extract<SystemSettings, { kind: 'manual' }>, url: string): string {
  const { protocol, hostname } = new URL(url)
  const skipped = settings.exceptions.some((rule) => rule === hostname || (rule.startsWith('*.') && hostname.endsWith(rule.slice(1))) || (rule === '10.0.0.0/8' && hostname.startsWith('10.')))
  if (skipped) return 'DIRECT'
  const scheme = protocol.slice(0, -1)
  const server = settings.proxyRules.split(';').find((rule) => rule.startsWith(`${scheme}=`))?.slice(scheme.length + 1)
  return server === undefined ? 'DIRECT' : `PROXY ${server}`
}

function systemOf (world: World, url: string): string {
  const said = world.systemSays(url)
  if (said !== undefined) return said
  const { settings } = world
  if (settings.kind === 'manual') return manualAnswer(settings, url)
  if (settings.kind === 'script') return normalised(runPac(SCRIPT_TEXT).answer(url))
  return settings.kind === 'detect' && world.detectsProxy ? PROXY : 'DIRECT'
}

function sourceOf (config: SystemProxyConfig): string {
  return Buffer.from((config.pacScript ?? '').split(',')[1] ?? '', 'base64').toString('latin1')
}

function setup (settings: SystemSettings = MANUAL, options: { routing?: NameRouting | undefined } = {}): { mirror: ProxyMirror, world: World, lines: string[] } {
  const world: World = { settings, routing: 'routing' in options ? options.routing : routing(), systemSays: () => undefined, applied: [], set: [], asked: [], checked: [], hangCheck: false, detectsProxy: false }
  const lines: string[] = []
  let checking: SystemProxyConfig | undefined
  const mirror = createProxyMirror({
    source: 'gnome',
    read: async () => world.settings,
    fetchScript: async () => SCRIPT_TEXT,
    systemAnswer: async (url) => { world.asked.push(url); return systemOf(world, url) },
    check: {
      set: async (config) => { world.set.push(config); checking = config },
      answer: async (url) => {
        world.asked.push(url)
        world.checked.push(url)
        if (world.hangCheck) return await new Promise<string>(() => {})
        if (checking?.mode === 'pac_script') return normalised(runPac(sourceOf(checking)).answer(url))
        if (checking?.mode === 'fixed_servers' && world.settings.kind === 'manual') return manualAnswer({ ...world.settings, proxyRules: checking.proxyRules ?? '', exceptions: (checking.proxyBypassRules ?? '').split(';') }, url)
        return 'DIRECT'
      }
    },
    apply: async () => { world.applied.push(mirror.config()); return true },
    routing: () => world.routing,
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

describe('a manual proxy where the name front listens', () => {
  it('is copied as one composed script once it answers as Chromium does for the hosts it leaves to the computer', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    expect(mirror.config().mode).toBe('pac_script')
    expect(mirror.status()).toMatchObject({ source: 'gnome', mode: 'manual', state: 'mirrored', reason: 'copied', config: 'composed', composedFrom: 'manual', check: 'agrees' })
    expect(mirror.status().bytes).toBeGreaterThan(1000)
    expect(JSON.stringify(mirror.status())).not.toContain('proxy.test')
    expect(world.applied).toHaveLength(1)
    expect(sessionsAnswer(mirror, 'https://ordinary.test/')).toBe(PROXY)
    expect(sessionsAnswer(mirror, 'https://x.corp.test/')).toBe('DIRECT')
    expect(sessionsAnswer(mirror, 'https://vitalik.eth/')).toBe(FRONT)
    expect(mirror.composedConfig()).toBe(mirror.config())
    mirror.stop()
  })

  it('keeps the plain copy of the system\'s settings for whoever reads their exceptions: the name relay', async () => {
    const { mirror } = setup()
    await mirror.start()
    expect(mirror.copiedConfig()).toMatchObject({ mode: 'fixed_servers', proxyRules: MANUAL.kind === 'manual' ? MANUAL.proxyRules : '' })
    expect(mirror.copiedConfig().proxyBypassRules).toContain('*.corp.test')
    mirror.stop()
  })

  it('is checked with ordinary hosts the script leaves to the computer, and one just outside each exception: never a name on the integration path', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    expect(world.asked).toEqual(expect.arrayContaining(['https://probe.corp.test/', 'https://probe.xcorp.test/', 'https://10.0.0.0/', 'https://11.0.0.0/']))
    for (const url of world.asked) expect(['eth', 'orivon', 'orv'].includes(new URL(url).hostname.split('.').pop() ?? ''), url).toBe(false)
    mirror.stop()
  })

  it('uses an address no domain can claim when the script would answer for every ordinary name', async () => {
    const { mirror, world } = setup(MANUAL, { routing: routing({ other: 'integration' }) })
    await mirror.start()
    expect(world.checked).toContain('https://192.0.2.1/')
    expect(world.checked).not.toContain('https://example.com/')
    expect(mirror.status()).toMatchObject({ config: 'composed', check: 'agrees' })
    mirror.stop()
  })

  it('stays on the plain copy of the system\'s settings where there is no front to send a name to', async () => {
    const { mirror } = setup(MANUAL, { routing: undefined })
    await mirror.start()
    expect(mirror.config()).toMatchObject({ mode: 'fixed_servers' })
    expect(mirror.status()).toMatchObject({ state: 'mirrored', reason: 'copied', config: 'copied' })
    expect(mirror.composedConfig()).toBeUndefined()
    mirror.stop()
  })

  it('falls back to the plain copy when the composed script does not answer as Chromium does, and says why', async () => {
    const { mirror, world } = setup()
    // Chromium sends the host just outside `*.corp.test` direct as well: only the composed script's reading of the exception is off.
    world.systemSays = (url) => url === 'https://probe.xcorp.test/' ? 'DIRECT' : undefined
    await mirror.start()
    expect(mirror.status()).toMatchObject({ state: 'mirrored', reason: 'copied', config: 'copied', check: 'differs' })
    expect(mirror.config()).toMatchObject({ mode: 'fixed_servers' })
    expect(mirror.composedConfig()).toBeUndefined()
    mirror.stop()
  })

  it('stays with the system, and says so, when the plain copy does not agree either', async () => {
    const { mirror, world } = setup()
    world.systemSays = (url) => url === 'https://example.com/' ? 'PROXY other.test:1' : undefined
    await mirror.start()
    expect(mirror.status()).toMatchObject({ reason: 'disagrees', config: 'system', check: 'differs', state: 'system' })
    expect(mirror.config()).toEqual({ mode: 'system' })
    mirror.stop()
  })

  it('falls back to the plain copy for a rule the composer does not read as Chromium does', async () => {
    const { mirror } = setup({ kind: 'manual', proxyRules: 'http=proxy.test:3128;https=proxy.test:3128', exceptions: ['<-loopback>', '*.corp.test'] })
    await mirror.start()
    expect(mirror.status()).toMatchObject({ config: 'copied', state: 'mirrored', reason: 'copied' })
    expect(mirror.composedConfig()).toBeUndefined()
    mirror.stop()
  })

  it('keeps the composed script through a check that got no answer, and tries again at the next pass', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    const before = mirror.config()
    world.hangCheck = true
    world.settings = { ...MANUAL, exceptions: ['localhost', '*.corp.test', '*.lan.test'] }
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS + 8_000)
    expect(mirror.config()).toBe(before)
    world.hangCheck = false
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
    expect(mirror.config()).not.toBe(before)
    expect(world.asked).toContain('https://probe.lan.test/')
    mirror.stop()
  })
})

describe('the other settings where the name front listens', () => {
  it('no proxy is composed over DIRECT, so that a name on the integration path reaches the front', async () => {
    const { mirror } = setup({ kind: 'none' })
    await mirror.start()
    expect(mirror.status()).toMatchObject({ mode: 'none', state: 'mirrored', reason: 'copied', config: 'composed', composedFrom: 'direct', check: 'agrees' })
    expect(sessionsAnswer(mirror, 'https://ordinary.test/')).toBe('DIRECT')
    expect(sessionsAnswer(mirror, 'https://x.orv/')).toBe(FRONT)
    mirror.stop()
  })

  it('no proxy stays on the system\'s config where there is no front', async () => {
    const { mirror } = setup({ kind: 'none' }, { routing: undefined })
    await mirror.start()
    expect(mirror.status()).toMatchObject({ state: 'system', reason: 'no-proxy', config: 'system' })
    expect(mirror.config()).toEqual({ mode: 'system' })
    mirror.stop()
  })

  it('detection that finds no script is composed over DIRECT, and one that may find a script stays with the system', async () => {
    const found = setup({ kind: 'detect' })
    await found.mirror.start()
    expect(found.mirror.status()).toMatchObject({ mode: 'detect', state: 'mirrored', config: 'composed', composedFrom: 'direct' })
    found.mirror.stop()
    const finds = setup({ kind: 'detect' })
    finds.world.detectsProxy = true
    await finds.mirror.start()
    expect(finds.mirror.status()).toMatchObject({ mode: 'detect', state: 'system', reason: 'detect', config: 'system' })
    finds.mirror.stop()
  })

  it('a script the system names is fetched and composed: the front for a name on the integration path, its own answer for the rest', async () => {
    const { mirror } = setup({ kind: 'script', url: SCRIPT_URL })
    await mirror.start()
    expect(mirror.status()).toMatchObject({ mode: 'script', state: 'mirrored', config: 'composed', composedFrom: 'script', check: 'agrees' })
    expect(sessionsAnswer(mirror, 'https://ordinary.test/')).toBe(PROXY)
    expect(sessionsAnswer(mirror, 'https://corp.test/')).toBe('DIRECT')
    expect(sessionsAnswer(mirror, 'https://x.eth/')).toBe(FRONT)
    mirror.stop()
  })

  it('settings that cannot be carried or read stay with the system whatever the front', async () => {
    for (const kind of ['unsupported', 'unreadable'] as const) {
      const { mirror } = setup({ kind })
      await mirror.start()
      expect(mirror.status()).toMatchObject({ state: 'system', reason: kind, config: 'system' })
      mirror.stop()
    }
  })
})

describe('a change of the names', () => {
  it('composes the script again when the router moves, within the next two seconds, and applies it to the sessions', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    const first = mirror.config()
    expect(sessionsAnswer(mirror, 'https://x.sol/')).toBe(PROXY)
    world.routing = routing({ integration: ['eth', 'orivon', 'orv', 'sol'] })
    await vi.advanceTimersByTimeAsync(ANSWER_EVERY_MS + 100)
    expect(mirror.config()).not.toBe(first)
    expect(sessionsAnswer(mirror, 'https://x.sol/')).toBe(FRONT)
    expect(world.applied).toHaveLength(2)
    mirror.stop()
  })

  it('composes again when the name front moves to another port, and falls back when it is gone', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    world.routing = routing({ port: 5555 })
    await vi.advanceTimersByTimeAsync(ANSWER_EVERY_MS + 100)
    expect(sessionsAnswer(mirror, 'https://x.eth/')).toBe('PROXY 127.0.0.1:5555')
    world.routing = undefined
    await vi.advanceTimersByTimeAsync(ANSWER_EVERY_MS + 100)
    expect(mirror.status()).toMatchObject({ config: 'copied' })
    expect(mirror.composedConfig()).toBeUndefined()
    mirror.stop()
  })

  it('composes nothing again when nothing changed, and hands back the same script for the same inputs', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    const first = mirror.config()
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS * 3)
    expect(mirror.config()).toBe(first)
    expect(world.applied).toHaveLength(1)
    mirror.stop()
  })
})
