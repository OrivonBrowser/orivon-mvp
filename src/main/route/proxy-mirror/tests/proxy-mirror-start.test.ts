// A start that names its own proxy (`--proxy-server`, `--proxy-pac-url`, `--proxy-auto-detect`, `--no-proxy-server`) outranks the
// computer's setting in Chromium, so it is the base the mirror composes over: a name on the integration path goes to the name front, every
// other host gets what the start's proxy gives, and no session is ever set to `{ mode: 'system' }`, which would read the computer's
// setting instead. The mirror is driven as for a computer's setting, over a model of the two sessions that run what they are set to.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SystemProxyConfig } from '../../system-follow.js'
import { createProxyMirror, READ_EVERY_MS } from '../proxy-mirror.js'
import type { ProxyMirror } from '../proxy-mirror.js'
import type { NameRouting } from '../name-routing.js'
import { settingsOfStart } from '../start-settings.js'
import { FRONT, normalised, routing } from './name-script.test-helpers.js'
import { runPac } from './pac-vm.test-helpers.js'

const PROXY = 'PROXY proxy.test:3128'
const SCRIPT_URL = 'http://127.0.0.1:9/start.pac'
const SCRIPT_TEXT = `function FindProxyForURL(url, host) { return host === 'corp.test' ? 'DIRECT' : '${PROXY}' }`

interface World {
  routing: NameRouting | undefined
  /** The sessions' answer for a proxy that goes by detection: a proxy found, or none. */
  detectsProxy: boolean
  /** Whether the script's address can be fetched. */
  fetchable: boolean
  applied: SystemProxyConfig[]
  /** Every config the check session was set to. */
  tried: SystemProxyConfig[]
  /** Every address Chromium's own session, the one the start's proxy is set on, was asked about. */
  asked: string[]
}

/** Chromium's answer for `url` under the servers and exceptions of a `fixed_servers` config: what a session set to one says. */
function fixedAnswer (config: SystemProxyConfig, url: string): string {
  const { protocol, hostname } = new URL(url)
  const exceptions = (config.proxyBypassRules ?? '').split(/[;,]/).filter((rule) => rule !== '')
  if (exceptions.some((rule) => rule === hostname || (rule.startsWith('*.') && hostname.endsWith(rule.slice(1))))) return 'DIRECT'
  const rules = (config.proxyRules ?? '').split(';')
  const scheme = protocol.slice(0, -1)
  const own = rules.find((rule) => rule.startsWith(`${scheme}=`))?.slice(scheme.length + 1)
  const every = rules.find((rule) => !rule.includes('='))
  const server = own ?? every
  return server === undefined ? 'DIRECT' : `PROXY ${server}`
}

function scriptText (config: SystemProxyConfig): string {
  return Buffer.from((config.pacScript ?? '').split(',')[1] ?? '', 'base64').toString('latin1')
}

/** What a session set to `config` answers: the model of Chromium for a start's own config, and the real text for a script of Orivon's. */
function answerOf (world: World, config: SystemProxyConfig, url: string): string {
  switch (config.mode) {
    case 'fixed_servers': return fixedAnswer(config, url)
    case 'pac_script': return normalised((config.pacScript ?? '').startsWith('data:') ? runPac(scriptText(config)).answer(url) : runPac(SCRIPT_TEXT).answer(url))
    case 'auto_detect': return world.detectsProxy ? PROXY : 'DIRECT'
    default: return 'DIRECT'
  }
}

function setup (start: SystemProxyConfig, options: { routing?: NameRouting | undefined } = {}): { mirror: ProxyMirror, world: World } {
  const world: World = { routing: 'routing' in options ? options.routing : routing(), detectsProxy: false, fetchable: true, applied: [], tried: [], asked: [] }
  let checking: SystemProxyConfig | undefined
  const mirror = createProxyMirror({
    source: 'start',
    fallback: start,
    environment: { http_proxy: 'http://elsewhere.test:1', auto_proxy: 'http://wpad.test/proxy.pac' },
    read: async () => settingsOfStart(start),
    fetchScript: async () => {
      if (!world.fetchable) throw new Error('the address cannot be fetched')
      return SCRIPT_TEXT
    },
    systemAnswer: async (url) => { world.asked.push(url); return answerOf(world, start, url) },
    check: {
      set: async (config) => { world.tried.push(config); checking = config },
      answer: async (url) => answerOf(world, checking ?? start, url)
    },
    apply: async () => { world.applied.push(mirror.config()); return true },
    routing: () => world.routing,
    log: () => {}
  })
  return { mirror, world }
}

/** What the sessions that follow the computer answer for `url` under the mirror's composed script. */
function sessionsAnswer (mirror: ProxyMirror, url: string): unknown {
  const config = mirror.config()
  expect(config.mode).toBe('pac_script')
  return runPac(scriptText(config)).answer(url)
}

/** No session may be set to the computer's own setting, which a start that names a proxy outranks. */
function expectNeverSystem (mirror: ProxyMirror, world: World): void {
  expect(mirror.config().mode).not.toBe('system')
  expect(mirror.copiedConfig().mode).not.toBe('system')
  for (const config of [...world.tried, ...world.applied]) expect(config.mode).not.toBe('system')
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('--proxy-server', () => {
  const START: SystemProxyConfig = { mode: 'fixed_servers', proxyRules: 'http=proxy.test:3128;https=proxy.test:3128', proxyBypassRules: '*.corp.test;localhost' }

  it('is composed: the front for a name on the integration path, the start\'s proxy for every other host, its exceptions kept', async () => {
    const { mirror, world } = setup(START)
    await mirror.start()
    expect(mirror.status()).toMatchObject({ source: 'start', mode: 'manual', state: 'mirrored', reason: 'copied', config: 'composed', composedFrom: 'manual', check: 'agrees' })
    expect(sessionsAnswer(mirror, 'https://ordinary.test/')).toBe(PROXY)
    expect(sessionsAnswer(mirror, 'http://ordinary.test/')).toBe(PROXY)
    expect(sessionsAnswer(mirror, 'https://x.corp.test/')).toBe('DIRECT')
    expect(sessionsAnswer(mirror, 'https://fixture.eth/')).toBe(FRONT)
    expect(sessionsAnswer(mirror, 'https://fixture.eth./')).toBe(FRONT)
    expect(sessionsAnswer(mirror, 'https://x.orv/')).toBe(FRONT)
    expect(world.applied.length).toBeGreaterThan(0)
    expectNeverSystem(mirror, world)
    mirror.stop()
  })

  it('takes the servers as they stand when the start names one for every scheme', async () => {
    const { mirror } = setup({ mode: 'fixed_servers', proxyRules: 'proxy.test:3128' })
    await mirror.start()
    expect(mirror.status()).toMatchObject({ config: 'composed', composedFrom: 'manual', check: 'agrees' })
    expect(sessionsAnswer(mirror, 'https://ordinary.test/')).toBe(PROXY)
    expect(sessionsAnswer(mirror, 'https://fixture.eth/')).toBe(FRONT)
    mirror.stop()
  })

  it('is checked against the session the start\'s proxy is set on, with ordinary hosts only: never a name the front answers', async () => {
    const { mirror, world } = setup(START)
    await mirror.start()
    expect(world.asked.length).toBeGreaterThan(0)
    for (const url of world.asked) expect(['eth', 'orivon', 'orv'].includes(new URL(url).hostname.split('.').pop() ?? ''), url).toBe(false)
    mirror.stop()
  })

  it('keeps the start\'s own servers and exceptions as the plain copy the name relay reads, with no rule for a name', async () => {
    const { mirror } = setup(START)
    await mirror.start()
    expect(mirror.copiedConfig()).toMatchObject({ mode: 'fixed_servers', proxyRules: START.proxyRules })
    expect(mirror.copiedConfig().proxyBypassRules).toContain('*.corp.test')
    expect(mirror.copiedConfig().proxyBypassRules).not.toContain('eth')
    mirror.stop()
  })

  it('is the plain copy where the composer cannot read an exception as Chromium does, and still never the computer\'s setting', async () => {
    const { mirror, world } = setup({ mode: 'fixed_servers', proxyRules: 'http=proxy.test:3128;https=proxy.test:3128', proxyBypassRules: '<-loopback>;*.corp.test' })
    await mirror.start()
    expect(mirror.status()).toMatchObject({ source: 'start', state: 'mirrored', reason: 'copied', config: 'copied' })
    expect(mirror.config()).toMatchObject({ mode: 'fixed_servers', proxyRules: 'http=proxy.test:3128;https=proxy.test:3128' })
    expect(mirror.config().proxyBypassRules).toBe('<-loopback>;*.corp.test')
    expect(mirror.composedConfig()).toBeUndefined()
    expectNeverSystem(mirror, world)
    mirror.stop()
  })

  it('is the start\'s own config, not the computer\'s, where there is no front to send a name to', async () => {
    const { mirror, world } = setup(START, { routing: undefined })
    await mirror.start()
    expect(mirror.config()).toMatchObject({ mode: 'fixed_servers', proxyRules: START.proxyRules })
    expect(mirror.composedConfig()).toBeUndefined()
    expectNeverSystem(mirror, world)
    mirror.stop()
  })

  it('is the start\'s own config before the first pass has run, so a session made first is set to it', () => {
    const { mirror } = setup(START)
    expect(mirror.config()).toBe(START)
    expect(mirror.copiedConfig()).toBe(START)
  })

  it('composes again when the router moves, over the same servers', async () => {
    const { mirror, world } = setup(START)
    await mirror.start()
    world.routing = routing({ integration: ['eth', 'orivon', 'orv', 'sol'] })
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
    expect(sessionsAnswer(mirror, 'https://x.sol/')).toBe(FRONT)
    expect(sessionsAnswer(mirror, 'https://ordinary.test/')).toBe(PROXY)
    mirror.stop()
  })
})

describe('--no-proxy-server', () => {
  it('is composed over DIRECT, so a name on the integration path reaches the front and nothing is read from the computer', async () => {
    const { mirror, world } = setup({ mode: 'direct' })
    await mirror.start()
    expect(mirror.status()).toMatchObject({ source: 'start', mode: 'none', state: 'mirrored', config: 'composed', composedFrom: 'direct', check: 'agrees' })
    expect(sessionsAnswer(mirror, 'https://ordinary.test/')).toBe('DIRECT')
    expect(sessionsAnswer(mirror, 'https://fixture.eth/')).toBe(FRONT)
    expectNeverSystem(mirror, world)
    mirror.stop()
  })

  it('is direct, not the computer\'s setting, where there is no front, though the environment names a proxy', async () => {
    const { mirror, world } = setup({ mode: 'direct' }, { routing: undefined })
    await mirror.start()
    expect(mirror.config()).toEqual({ mode: 'direct' })
    expect(mirror.status()).toMatchObject({ state: 'system', reason: 'no-proxy' })
    expectNeverSystem(mirror, world)
    mirror.stop()
  })
})

describe('--proxy-pac-url', () => {
  const START: SystemProxyConfig = { mode: 'pac_script', pacScript: SCRIPT_URL }

  it('is fetched and composed: the front for a name on the integration path, the start\'s script for every other host', async () => {
    const { mirror, world } = setup(START)
    await mirror.start()
    expect(mirror.status()).toMatchObject({ source: 'start', mode: 'script', state: 'mirrored', config: 'composed', composedFrom: 'script', check: 'agrees' })
    expect(sessionsAnswer(mirror, 'https://ordinary.test/')).toBe(PROXY)
    expect(sessionsAnswer(mirror, 'https://corp.test/')).toBe('DIRECT')
    expect(sessionsAnswer(mirror, 'https://fixture.eth/')).toBe(FRONT)
    expectNeverSystem(mirror, world)
    mirror.stop()
  })

  it('stays the start\'s own script, not the computer\'s setting, when its address cannot be fetched', async () => {
    const { mirror, world } = setup(START)
    world.fetchable = false
    await mirror.start()
    expect(mirror.status()).toMatchObject({ source: 'start', mode: 'script', state: 'system', reason: 'unfetched' })
    expect(mirror.config()).toBe(START)
    expectNeverSystem(mirror, world)
    mirror.stop()
  })
})

describe('--proxy-auto-detect', () => {
  const START: SystemProxyConfig = { mode: 'auto_detect' }

  it('is composed over DIRECT while Chromium\'s answer shows the search finds no script', async () => {
    const { mirror, world } = setup(START)
    await mirror.start()
    expect(mirror.status()).toMatchObject({ source: 'start', mode: 'detect', state: 'mirrored', config: 'composed', composedFrom: 'direct' })
    expect(sessionsAnswer(mirror, 'https://fixture.eth/')).toBe(FRONT)
    expect(sessionsAnswer(mirror, 'https://ordinary.test/')).toBe('DIRECT')
    expectNeverSystem(mirror, world)
    mirror.stop()
  })

  it('stays detection, the start\'s own config, while the search may find a script', async () => {
    const { mirror, world } = setup(START)
    world.detectsProxy = true
    await mirror.start()
    expect(mirror.status()).toMatchObject({ source: 'start', mode: 'detect', state: 'system', reason: 'detect' })
    expect(mirror.config()).toBe(START)
    expectNeverSystem(mirror, world)
    mirror.stop()
  })
})
