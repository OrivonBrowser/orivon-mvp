// The mirror reads the settings, checks the copy against Chromium's own answer on a session of its own, and applies it only when
// they agree; whatever it cannot read, carry or check leaves the sessions on `{ mode: 'system' }`, except that a copy already applied
// is kept through a read that failed or a check that got no answer. Driven on a fake clock over a model of the two sessions' answers.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NAME_ROUTER } from '../../../../protocols/name-router.js'
import type { SystemProxyConfig } from '../../system-follow.js'
import { ANSWERS_QUIET_MS, ANSWER_EVERY_MS, createProxyMirror, FAILS_FOR_GOOD, PROBE_FRESH_MS, RETRY_AFTER_MS, READ_EVERY_MS, START_BOUND_MS } from '../proxy-mirror.js'
import type { MirrorPass, ProxyMirror, ProxyMirrorDeps } from '../proxy-mirror.js'
import type { SystemSettings } from '../settings-source.js'
import { nothingTold } from '../mirror-status.js'
import { namesVerifierHost } from '../../verifier-name-guard.js'
import { setSystemProxyProbe, systemProxyAppliesNow, systemProxyChanged } from '../../system-proxy.js'

const MANUAL: SystemSettings = { kind: 'manual', proxyRules: 'http=proxy.test:3128;https=proxy.test:3128', exceptions: ['localhost', '*.corp.test'] }
const MOVED: SystemSettings = { kind: 'manual', proxyRules: 'http=proxy.test:3129;https=proxy.test:3129', exceptions: ['localhost', '*.corp.test'] }
const EDITED: SystemSettings = { ...MANUAL, exceptions: ['localhost', '*.corp.test', '*.lan'] }
/** Past the longest a question to a session may take (5 seconds). */
const PAST_A_CALL_MS = 6_000

/** Chromium's answer for `url` under rules like `http=h:p;https=h:p` and bypass rules like `*.suffix`: what the two sessions are modelled to say. */
function answer (rules: string, bypass: readonly string[], url: string): string {
  const { protocol, hostname } = new URL(url)
  const skipped = bypass.some((rule) => rule === hostname || (rule.startsWith('*.') && hostname.endsWith(rule.slice(1))))
  if (skipped) return 'DIRECT'
  const scheme = protocol.slice(0, -1)
  const server = rules.split(';').find((rule) => rule.startsWith(`${scheme}=`))?.slice(scheme.length + 1)
  return server === undefined ? 'DIRECT' : `PROXY ${server}`
}

interface World {
  settings: SystemSettings
  /** What the settings window currently holds; Chromium's own answer follows it at once, a read follows `settings`. */
  truth: SystemSettings
  /** What the copy answers instead of the right answer, for the addresses it names. */
  corrupt: (url: string) => string | undefined
  /** Settings the next reads return, before `settings` is returned again. */
  nextReads: SystemSettings[]
  reads: number
  /** Which reads were made with longer, by their number. */
  patient: number[]
  sets: SystemProxyConfig[]
  applied: number
  /** What `apply` says: whether every session took the config. */
  applyClean: boolean
  /** What the mirror did to a session other than Chromium's own, in order. */
  order: string[]
  checkConfig: SystemProxyConfig | undefined
  hang: boolean
  /** The check session's answers never come. */
  hangCheck: boolean
  /** A read, or a set of the check session, that waits for this before it ends. */
  gates: { read?: Promise<void>, set?: Promise<void>, answer?: Promise<void> }
  /** What Chromium's own session says for an address instead of what its settings give; undefined leaves it to them. */
  systemSays: (url: string) => string | undefined
  /** Runs when `apply` is called, before it says it is done. */
  onApply: () => void
  /** Every address either session was asked about. */
  asked: string[]
}

function setup (options: { read?: boolean, held?: boolean, settings?: SystemSettings, changed?: () => void } = {}): { mirror: ProxyMirror, world: World, lines: string[] } {
  const settings = options.settings ?? MANUAL
  const world: World = { settings, truth: settings, corrupt: () => undefined, nextReads: [], reads: 0, patient: [], sets: [], applied: 0, applyClean: true, order: [], checkConfig: undefined, hang: false, hangCheck: false, gates: {}, systemSays: () => undefined, onApply: () => {}, asked: [] }
  const lines: string[] = []
  const deps: ProxyMirrorDeps = {
    source: 'gnome',
    read: options.read === false ? undefined : async (patient) => {
      world.reads += 1
      if (patient === true) world.patient.push(world.reads)
      if (world.gates.read !== undefined) await world.gates.read
      return world.nextReads.shift() ?? world.settings
    },
    ...(options.held === true ? { held: true } : {}),
    systemAnswer: async (url) => {
      world.asked.push(url)
      if (world.hang) return await new Promise<string>(() => {})
      if (world.gates.answer !== undefined) await world.gates.answer
      const said = world.systemSays(url)
      if (said !== undefined) return said
      return world.truth.kind === 'manual' ? answer(world.truth.proxyRules, world.truth.exceptions, url) : 'DIRECT'
    },
    check: {
      set: async (config) => {
        world.order.push(`set:${config.mode ?? ''}`)
        world.sets.push(config)
        world.checkConfig = config
        if (world.gates.set !== undefined) await world.gates.set
      },
      answer: async (url) => {
        world.asked.push(url)
        if (world.hangCheck) return await new Promise<string>(() => {})
        const config = world.checkConfig
        const wrong = world.corrupt(url)
        if (wrong !== undefined) return wrong
        if (config?.mode !== 'fixed_servers') return 'DIRECT'
        return answer(config.proxyRules ?? '', (config.proxyBypassRules ?? '').split(';'), url)
      }
    },
    ...(options.changed === undefined ? {} : { changed: options.changed }),
    apply: async () => {
      world.order.push('apply')
      world.applied += 1
      world.onApply()
      return world.applyClean
    },
    log: (line) => { lines.push(line) }
  }
  return { mirror: createProxyMirror(deps), world, lines }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('a computer whose settings cannot be read yet, or a window held to a tunnel', () => {
  it('does nothing at all: no read, no timer, no change of config', async () => {
    for (const options of [{ read: false }, { held: true }]) {
      const { mirror, world } = setup(options)
      await mirror.start()
      await vi.advanceTimersByTimeAsync(READ_EVERY_MS * 3)
      expect(vi.getTimerCount()).toBe(0)
      expect(world.reads).toBe(0)
      expect(world.applied).toBe(0)
      expect(mirror.config()).toEqual({ mode: 'system' })
      expect(mirror.status()).toMatchObject({ state: 'system', reason: options.read === false ? 'no-reader' : 'held' })
    }
  })
})

describe('a manual proxy', () => {
  beforeEach(() => { NAME_ROUTER.setGroups([{ key: 'eth', rows: [{ kind: 'integration', id: 'ens', state: 'on' }] }]) })
  afterEach(() => { NAME_ROUTER.setGroups([]) })

  it('asks neither session about a name the verifier serves, though the system\'s exceptions cover it: the system\'s own session would hand the name to a script', async () => {
    const covering: SystemSettings = { ...MANUAL, exceptions: ['localhost', '*.eth', '.eth.', '*.ipfs.orivon', 'name.eth', '*.corp.test'] }
    const { mirror, world } = setup({ settings: covering })
    await mirror.start()
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS * 2)
    expect(mirror.status()).toEqual({ source: 'gnome', mode: 'manual', state: 'mirrored', reason: 'copied' })
    expect(world.asked).toContain('https://probe.corp.test/')
    expect(world.asked.filter(namesVerifierHost)).toEqual([])
    mirror.stop()
  })

  it('is copied, with the exceptions and no rule for a name on the integration path, once the copy answers as Chromium does', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    expect(mirror.config()).toMatchObject({ mode: 'fixed_servers', proxyRules: 'http=proxy.test:3128;https=proxy.test:3128' })
    expect(mirror.config().proxyBypassRules).toContain('*.corp.test')
    expect(mirror.config().proxyBypassRules).not.toContain('eth')
    expect(world.applied).toBe(1)
    expect(mirror.status()).toEqual({ source: 'gnome', mode: 'manual', state: 'mirrored', reason: 'copied' })
    mirror.stop()
  })

  it('is tried on the check session before it is applied to any other', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    expect(world.order).toEqual(['set:fixed_servers', 'apply'])
    mirror.stop()
  })

  it('is not applied when the copy answers otherwise, even after a fresh read, and the sessions stay on the system\'s own', async () => {
    const { mirror, world, lines } = setup()
    world.corrupt = (url) => url === 'https://example.com/' ? 'DIRECT' : undefined
    await mirror.start()
    expect(world.reads).toBe(2)
    expect(world.applied).toBe(0)
    expect(mirror.config()).toEqual({ mode: 'system' })
    expect(mirror.status()).toEqual({ source: 'gnome', mode: 'manual', state: 'system', reason: 'disagrees' })
    expect(lines.filter((line) => !line.startsWith('[route] check differs'))).toEqual(['[route] system proxy: left to the system (gnome, manual, disagrees)'])
    expect(lines.filter((line) => line.startsWith('[route] check differs (gnome, manual, plain copy'))).toHaveLength(2)
    mirror.stop()
  })

  it('is applied when the second read, taken at once, is the one the copy answers like', async () => {
    const { mirror, world } = setup()
    world.truth = MOVED
    world.nextReads = [MANUAL, MOVED]
    await mirror.start()
    expect(world.reads).toBe(2)
    expect(mirror.config()).toMatchObject({ proxyRules: 'http=proxy.test:3129;https=proxy.test:3129' })
    expect(mirror.status().reason).toBe('copied')
    mirror.stop()
  })

  it('is not applied when the copy sends an address the system\'s exceptions cover to the proxy', async () => {
    const { mirror, world } = setup()
    world.corrupt = (url) => url === 'https://probe.corp.test/' ? 'PROXY proxy.test:3128' : undefined
    await mirror.start()
    expect(mirror.status().reason).toBe('disagrees')
    expect(mirror.config()).toEqual({ mode: 'system' })
    mirror.stop()
  })

  it('is tried again at the next read after a disagreement, and applied once the copy agrees', async () => {
    const { mirror, world } = setup()
    world.corrupt = () => 'DIRECT'
    await mirror.start()
    expect(mirror.status().reason).toBe('disagrees')
    world.corrupt = () => undefined
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
    expect(mirror.status()).toMatchObject({ state: 'mirrored', reason: 'copied' })
    expect(world.applied).toBe(1)
    mirror.stop()
  })

  it('moves to the sessions when the system\'s proxy moves, within a tick and without waiting for the next read', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    const readsBefore = world.reads
    world.settings = MOVED
    world.truth = MOVED
    await vi.advanceTimersByTimeAsync(ANSWER_EVERY_MS)
    expect(world.reads).toBeGreaterThan(readsBefore)
    expect(mirror.config()).toMatchObject({ proxyRules: 'http=proxy.test:3129;https=proxy.test:3129' })
    expect(world.applied).toBe(2)
    mirror.stop()
  })

  it('does nothing when a read and Chromium\'s answers are what they were', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    const setsBefore = world.sets.length
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS * 3)
    expect(world.sets.length).toBe(setsBefore)
    expect(world.applied).toBe(1)
    mirror.stop()
  })

  it('follows an edit of the exceptions alone at the next read, when Chromium\'s two base answers did not change', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    world.settings = { ...MANUAL, exceptions: ['localhost', '*.corp.test', '*.lan'] }
    world.truth = world.settings
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
    expect(mirror.config().proxyBypassRules).toContain('*.lan')
    expect(world.applied).toBe(2)
    mirror.stop()
  })
})

describe('settings that are not copied', () => {
  it.each([
    [{ kind: 'none' }, 'no-proxy'], [{ kind: 'detect' }, 'detect'], [{ kind: 'unsupported' }, 'unsupported'], [{ kind: 'unreadable' }, 'unreadable'],
    [{ kind: 'script', url: 'http://wpad.test/proxy.pac' }, 'unfetched']
  ] as Array<[SystemSettings, string]>)('(%j) leave the sessions on the system\'s own, for the reason %s', async (settings, reason) => {
    const { mirror, world } = setup({ settings })
    await mirror.start()
    expect(mirror.config()).toEqual({ mode: 'system' })
    expect(world.applied).toBe(0)
    expect(world.sets).toEqual([])
    expect(mirror.status()).toMatchObject({ state: 'system', reason, mode: settings.kind })
    mirror.stop()
  })

  it('put a copied proxy back on the system\'s own when it is turned off or replaced by a script that cannot be fetched', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    world.settings = { kind: 'none' }
    world.truth = { kind: 'none' }
    await vi.advanceTimersByTimeAsync(ANSWER_EVERY_MS)
    expect(mirror.config()).toEqual({ mode: 'system' })
    expect(world.applied).toBe(2)
    world.settings = MANUAL
    world.truth = MANUAL
    await vi.advanceTimersByTimeAsync(ANSWER_EVERY_MS)
    expect(mirror.status().state).toBe('mirrored')
    world.settings = { kind: 'script', url: 'http://wpad.test/proxy.pac' }
    world.truth = world.settings
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
    expect(mirror.config()).toEqual({ mode: 'system' })
    expect(mirror.status()).toMatchObject({ state: 'system', reason: 'unfetched' })
    mirror.stop()
  })

  it('are read again until they can be: an unreadable one does not stick', async () => {
    const { mirror, world } = setup({ settings: { kind: 'unreadable' } })
    world.truth = MANUAL
    await mirror.start()
    expect(mirror.status()).toMatchObject({ state: 'system', reason: 'unreadable' })
    world.settings = MANUAL
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
    expect(mirror.status()).toMatchObject({ state: 'mirrored', reason: 'copied' })
    mirror.stop()
  })
})

describe('a copy that is applied, and a read or a check that decides nothing', () => {
  it('stays through a read that failed while Chromium\'s answers are what they were, and nothing is set again when the reads are good once more', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    const before = mirror.config()
    world.nextReads = [{ kind: 'unreadable' }, { kind: 'unreadable' }]
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS * 2)
    expect(mirror.config()).toEqual(before)
    expect(mirror.status()).toEqual({ source: 'gnome', mode: 'manual', state: 'mirrored', reason: 'copied' })
    expect(world.order).toEqual(['set:fixed_servers', 'apply'])
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS * 2)
    expect(world.order).toEqual(['set:fixed_servers', 'apply'])
    mirror.stop()
  })

  it('stays through a check that got no answer, is tried again at the next read, and an edit made meanwhile is applied then', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    world.settings = EDITED
    world.truth = EDITED
    world.hangCheck = true
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS + PAST_A_CALL_MS)
    expect(mirror.config().proxyBypassRules).not.toContain('*.lan')
    expect(mirror.status()).toEqual({ source: 'gnome', mode: 'manual', state: 'mirrored', reason: 'copied' })
    expect(world.applied).toBe(1)
    world.hangCheck = false
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
    expect(mirror.config().proxyBypassRules).toContain('*.lan')
    expect(mirror.status().reason).toBe('copied')
    expect(world.applied).toBe(2)
    mirror.stop()
  })

  it('stays through a check whose session could not be set', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    world.settings = EDITED
    world.truth = EDITED
    world.gates.set = new Promise<void>(() => {})
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS + PAST_A_CALL_MS)
    expect(mirror.status().reason).toBe('copied')
    expect(world.applied).toBe(1)
    mirror.stop()
  })

  it('goes back to the system\'s own when Chromium\'s answers moved, even if the read failed', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    world.settings = { kind: 'unreadable' }
    world.truth = { kind: 'none' }
    await vi.advanceTimersByTimeAsync(ANSWER_EVERY_MS)
    expect(mirror.config()).toEqual({ mode: 'system' })
    expect(mirror.status()).toMatchObject({ state: 'system', reason: 'unreadable' })
    expect(world.applied).toBe(2)
    mirror.stop()
  })

  it('goes back to the system\'s own when a check gets a real different answer', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    world.settings = EDITED
    world.truth = EDITED
    world.corrupt = (url) => url === 'https://example.com/' ? 'DIRECT' : undefined
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
    expect(mirror.config()).toEqual({ mode: 'system' })
    expect(mirror.status()).toMatchObject({ state: 'system', reason: 'disagrees' })
    mirror.stop()
  })

  it('goes back to the system\'s own when the read taken again after a real difference fails', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    world.settings = EDITED
    world.truth = EDITED
    world.corrupt = (url) => url === 'https://probe.lan/' ? 'PROXY proxy.test:3128' : undefined
    world.nextReads = [EDITED, { kind: 'unreadable' }]
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
    expect(mirror.config()).toEqual({ mode: 'system' })
    expect(mirror.status()).toMatchObject({ state: 'system', reason: 'unreadable' })
    mirror.stop()
  })
})

describe('a session that did not take the config', () => {
  it('is set again at the next pass, and only once it took it is the config left alone', async () => {
    const { mirror, world } = setup()
    world.applyClean = false
    await mirror.start()
    expect(world.applied).toBe(1)
    expect(mirror.status().reason).toBe('copied')
    world.applyClean = true
    const setsBefore = world.sets.length
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
    expect(world.applied).toBe(2)
    expect(world.sets.length).toBe(setsBefore)
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS * 3)
    expect(world.applied).toBe(2)
    mirror.stop()
  })

  it('is set again by a pass that decides the config it already holds', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    world.settings = EDITED
    world.truth = EDITED
    world.corrupt = (url) => url === 'https://example.com/' ? 'DIRECT' : undefined
    world.applyClean = false
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
    expect(mirror.config()).toEqual({ mode: 'system' })
    expect(mirror.status().reason).toBe('disagrees')
    expect(world.applied).toBe(2)
    world.applyClean = true
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
    expect(mirror.status().reason).toBe('disagrees')
    expect(world.applied).toBe(3)
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
    expect(world.applied).toBe(3)
    mirror.stop()
  })

  it('is set again after a pass that changed nothing else, and after one that moved the config', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    world.applyClean = false
    world.settings = MOVED
    world.truth = MOVED
    await vi.advanceTimersByTimeAsync(ANSWER_EVERY_MS)
    expect(world.applied).toBe(2)
    world.applyClean = true
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
    expect(world.applied).toBe(3)
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
    expect(world.applied).toBe(3)
    mirror.stop()
  })
})

describe('what it says of itself', () => {
  it('holds no address, URL or exception in the status or in a line of the log', async () => {
    const { mirror, world, lines } = setup()
    await mirror.start()
    world.settings = MOVED
    world.truth = MOVED
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
    const said = JSON.stringify(mirror.status()) + lines.join('\n')
    expect(said).not.toMatch(/proxy\.test|corp\.test|3128|3129|example\.com/)
    expect(lines.length).toBe(1)
    mirror.stop()
  })
})

describe('a session that does not answer', () => {
  it('does not hold the start of the browser longer than the bound, and the sessions stay on the system\'s own', async () => {
    const { mirror, world } = setup()
    world.hang = true
    const started = mirror.start()
    await vi.advanceTimersByTimeAsync(START_BOUND_MS)
    await started
    expect(mirror.config()).toEqual({ mode: 'system' })
    mirror.stop()
  })

  it('counts as a difference, not as agreement', async () => {
    const { mirror, world } = setup()
    world.hang = true
    const started = mirror.start()
    await vi.advanceTimersByTimeAsync(START_BOUND_MS)
    await started
    expect(world.applied).toBe(0)
    mirror.stop()
  })
})

describe('stopping', () => {
  it.each(['read', 'set'] as const)('leaves a pass that ends later with nothing applied: stopped while the %s was under way', async (where) => {
    const { mirror, world } = setup()
    let release: () => void = () => {}
    world.gates[where] = new Promise<void>((resolve) => { release = resolve })
    const started = mirror.start()
    await vi.advanceTimersByTimeAsync(1)
    mirror.stop()
    release()
    await vi.advanceTimersByTimeAsync(START_BOUND_MS)
    await started
    expect(world.applied).toBe(0)
    expect(world.order).not.toContain('apply')
    if (where === 'read') expect(world.sets).toEqual([])
    expect(mirror.config()).toEqual({ mode: 'system' })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('ends the timers', async () => {
    const { mirror } = setup()
    await mirror.start()
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    mirror.stop()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('what the guard reads while a pass is still deciding', () => {
  it('says the sessions are on the system\'s config before they are put there: one that took the change first is asked under what the status says', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    expect(mirror.status()).toEqual({ source: 'gnome', mode: 'manual', state: 'mirrored', reason: 'copied' })
    const seen: Array<ReturnType<ProxyMirror['status']>> = []
    world.onApply = () => { seen.push(mirror.status()) }
    world.settings = MOVED
    await mirror.refresh()
    expect(world.applied, 'the sessions went back to the system\'s config').toBe(2)
    expect(seen).toEqual([{ source: 'gnome', mode: 'manual', state: 'system', reason: 'disagrees' }])
    mirror.stop()
  })

  it('says a copy is in place only once every session has it: the copy of the sessions that took it is not the system\'s code, and the others are still on it', async () => {
    const { mirror, world } = setup({ settings: { kind: 'none' } })
    await mirror.start()
    const seen: Array<ReturnType<ProxyMirror['status']>> = []
    world.onApply = () => { seen.push(mirror.status()) }
    world.settings = MANUAL
    world.truth = MANUAL
    await mirror.refresh()
    expect(seen, 'while the sessions are being set').toEqual([{ source: 'gnome', mode: 'manual', state: 'system', reason: 'starting' }])
    expect(mirror.status()).toEqual({ source: 'gnome', mode: 'manual', state: 'mirrored', reason: 'copied' })
    mirror.stop()
  })

  it('says detection may run code from the moment the read finds it, without waiting for the checks of the pass', async () => {
    const { mirror, world } = setup({ settings: { kind: 'none' } })
    await mirror.start()
    expect(mirror.status()).toEqual({ source: 'gnome', mode: 'none', state: 'system', reason: 'no-proxy' })
    let open: () => void = () => {}
    world.gates.answer = new Promise<void>((done) => { open = done })
    world.settings = { kind: 'detect' }
    const refreshing = mirror.refresh()
    await vi.advanceTimersByTimeAsync(10)
    expect(mirror.status(), 'the read is in, the question about the ordinary addresses is not answered').toEqual({ source: 'gnome', mode: 'detect', state: 'system', reason: 'starting', probe: 'unsure' })
    open()
    await refreshing
    expect(mirror.status()).toEqual({ source: 'gnome', mode: 'detect', state: 'system', reason: 'detect', probe: 'direct' })
    mirror.stop()
  })

  it('keeps saying a copy is in place while a pass checks settings of the same kind, since the sessions still hold it', async () => {
    const { mirror, world } = setup()
    await mirror.start()
    let open: () => void = () => {}
    world.gates.answer = new Promise<void>((done) => { open = done })
    world.settings = EDITED
    world.truth = EDITED
    const refreshing = mirror.refresh()
    await vi.advanceTimersByTimeAsync(10)
    expect(mirror.status()).toEqual({ source: 'gnome', mode: 'manual', state: 'mirrored', reason: 'copied' })
    open()
    await refreshing
    mirror.stop()
  })
})

describe('the probe: whether Chromium answers DIRECT for ordinary addresses where the system looks for a script', () => {
  const DETECTING: SystemSettings = { kind: 'detect' }
  const detecting = (probe: string): Record<string, string> => ({ source: 'gnome', mode: 'detect', state: 'system', reason: 'detect', probe })

  it('is DIRECT when every ordinary address was answered DIRECT after the settings were read', async () => {
    const { mirror } = setup({ settings: DETECTING })
    await mirror.start()
    expect(mirror.status()).toEqual(detecting('direct'))
    mirror.stop()
  })

  it('is not DIRECT when one answer is a proxy, and tells nothing when one does not come', async () => {
    const proxied = setup({ settings: DETECTING })
    proxied.world.systemSays = (url) => url.startsWith('http:') ? 'PROXY wpad.test:3128' : undefined
    await proxied.mirror.start()
    expect(proxied.mirror.status()).toEqual(detecting('not-direct'))
    proxied.mirror.stop()

    const silent = setup({ settings: DETECTING })
    silent.world.hang = true
    const starting = silent.mirror.start()
    await vi.advanceTimersByTimeAsync(PAST_A_CALL_MS)
    await starting
    expect(silent.mirror.status()).toEqual(detecting('unsure'))
    silent.mirror.stop()
  })

  it('is not an answer at all while the question taken after the last read is not answered, though the one before it was DIRECT', async () => {
    const { mirror, world } = setup({ settings: DETECTING })
    await mirror.start()
    expect(mirror.status()).toEqual(detecting('direct'))
    let open: () => void = () => {}
    world.gates.answer = new Promise<void>((done) => { open = done })
    const refreshing = mirror.refresh()
    await vi.advanceTimersByTimeAsync(10)
    expect(mirror.status(), 'a read has come in since the answer').toEqual(detecting('unsure'))
    open()
    await refreshing
    expect(mirror.status()).toEqual(detecting('direct'))
    mirror.stop()
  })

  it('is not an answer once it is older than the time allowed, with no later question answered', async () => {
    const { mirror } = setup({ settings: DETECTING })
    await mirror.start()
    mirror.stop()
    await vi.advanceTimersByTimeAsync(PROBE_FRESH_MS - 1)
    expect(mirror.status()).toEqual(detecting('direct'))
    await vi.advanceTimersByTimeAsync(2)
    expect(mirror.status()).toEqual(detecting('unsure'))
  })

  it('turns to not DIRECT at the next question of the two seconds, before any new read', async () => {
    const { mirror, world } = setup({ settings: DETECTING })
    await mirror.start()
    world.systemSays = () => 'PROXY wpad.test:3128'
    await vi.advanceTimersByTimeAsync(ANSWER_EVERY_MS)
    expect(mirror.status()).toEqual(detecting('not-direct'))
    mirror.stop()
  })

  it('is told to whoever reads the system\'s answer about a proxy when it changes with nothing to apply: none to detect, then the probe going from DIRECT to a proxy', async () => {
    let says = 'DIRECT'
    const question = vi.fn(async () => says)
    setSystemProxyProbe(question)
    const { mirror, world } = setup({ settings: { kind: 'none' }, changed: () => { systemProxyChanged() } })
    try {
      systemProxyAppliesNow()
      await vi.advanceTimersByTimeAsync(0)
      await mirror.start()
      await vi.advanceTimersByTimeAsync(0)
      const asked = question.mock.calls.length
      expect(systemProxyAppliesNow(), 'no proxy, and nothing to apply').toBe(false)
      const applied = world.applied

      world.settings = DETECTING
      world.truth = DETECTING
      await mirror.refresh()
      await vi.advanceTimersByTimeAsync(0)
      expect(question.mock.calls.length, 'the settings now say to look for a script: the answer is asked again').toBe(asked + 1)

      says = 'PROXY wpad.test:3128'
      world.systemSays = () => says
      await mirror.refresh()
      await vi.advanceTimersByTimeAsync(0)
      expect(question.mock.calls.length, 'the probe went from DIRECT to a proxy: asked again').toBe(asked + 2)
      expect(systemProxyAppliesNow(), 'the proxy is read before any socket opens').toBe(true)
      expect(world.applied, 'the sessions stay on the system\'s config throughout').toBe(applied)
    } finally {
      mirror.stop()
      setSystemProxyProbe(undefined)
    }
  })

  it('is told once each time the answer of Chromium moves while everything a pass reads stays the same: none to detect, the answer going from DIRECT to a proxy, on to another, and back to the first', async () => {
    const changed = vi.fn()
    const { mirror, world } = setup({ settings: { kind: 'none' }, changed })
    await mirror.start()
    await vi.advanceTimersByTimeAsync(0)
    const told = changed.mock.calls.length
    const applied = world.applied

    world.systemSays = () => 'PROXY wpad.test:3128'
    await vi.advanceTimersByTimeAsync(ANSWER_EVERY_MS)
    expect(changed, 'the answer went from DIRECT to a proxy with the inputs the same: told').toHaveBeenCalledTimes(told + 1)
    await vi.advanceTimersByTimeAsync(ANSWER_EVERY_MS * 10)
    expect(changed, 'the same answer is told once, however many questions and reads follow').toHaveBeenCalledTimes(told + 1)

    world.systemSays = () => 'PROXY other.test:3128'
    await vi.advanceTimersByTimeAsync(ANSWERS_QUIET_MS)
    expect(changed, 'another answer is told once more').toHaveBeenCalledTimes(told + 2)
    await vi.advanceTimersByTimeAsync(ANSWERS_QUIET_MS)
    expect(changed).toHaveBeenCalledTimes(told + 2)

    world.systemSays = () => 'PROXY wpad.test:3128'
    await vi.advanceTimersByTimeAsync(ANSWERS_QUIET_MS)
    expect(changed, 'an answer that comes back to an earlier one moved again: told once more').toHaveBeenCalledTimes(told + 3)
    await vi.advanceTimersByTimeAsync(ANSWERS_QUIET_MS)
    expect(changed).toHaveBeenCalledTimes(told + 3)
    expect(world.applied, 'the sessions stay on the system\'s config throughout').toBe(applied)
    mirror.stop()
  })

  it('is not part of the status for any settings but detection', async () => {
    const { mirror } = setup()
    await mirror.start()
    expect(Object.keys(mirror.status()).sort()).toEqual(['mode', 'reason', 'source', 'state'])
    mirror.stop()
  })
})

describe('a listener of the passes', () => {
  const HTTPS_AND_HTTP = ['PROXY proxy.test:3128', 'PROXY proxy.test:3128']

  it('hears every pass with the status it ended in and Chromium\'s answer for each base address, one that changed nothing included', async () => {
    const { mirror } = setup()
    const heard: MirrorPass[] = []
    mirror.onPass((pass) => { heard.push(pass) })

    await mirror.start()
    expect(heard).toEqual([{ status: { source: 'gnome', mode: 'manual', state: 'mirrored', reason: 'copied' }, answers: HTTPS_AND_HTTP, revision: 1 }])

    await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
    expect(heard).toHaveLength(2)
    expect(heard[1]).toEqual(heard[0])
    mirror.stop()
  })

  it('hears a proxy turned off as the next pass, without waiting for a read', async () => {
    const { mirror, world } = setup()
    const heard: MirrorPass[] = []
    mirror.onPass((pass) => { heard.push(pass) })
    await mirror.start()

    world.settings = { kind: 'none' }
    world.truth = { kind: 'none' }
    await vi.advanceTimersByTimeAsync(ANSWER_EVERY_MS)

    expect(heard.at(-1)).toEqual({ status: { source: 'gnome', mode: 'none', state: 'system', reason: 'no-proxy' }, answers: ['DIRECT', 'DIRECT'], revision: 2 })
    mirror.stop()
  })

  it('says unanswered for a question that got no answer', async () => {
    const { mirror, world } = setup()
    const heard: MirrorPass[] = []
    mirror.onPass((pass) => { heard.push(pass) })
    world.hang = true
    const started = mirror.start()
    await vi.advanceTimersByTimeAsync(START_BOUND_MS)
    await started
    // The pass goes on past the bound: the question and then the check each wait their five seconds.
    await vi.advanceTimersByTimeAsync(2 * PAST_A_CALL_MS)

    expect(heard[0]?.answers).toEqual(['unanswered', 'unanswered'])
    mirror.stop()
  })

  it('stops hearing once it is removed, and a listener that throws neither stops the others nor the mirror', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { mirror } = setup()
    const first: number[] = []
    const second: number[] = []
    const remove = mirror.onPass(() => { first.push(1) })
    mirror.onPass(() => { throw new Error('a listener that fails') })
    mirror.onPass(() => { second.push(1) })

    await mirror.start()
    remove()
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS)

    expect(first).toHaveLength(1)
    expect(second).toHaveLength(2)
    expect(mirror.status().reason).toBe('copied')
    expect(logged).toHaveBeenCalled()
    logged.mockRestore()
    mirror.stop()
  })

  it('hears nothing from a mirror that reads nothing, or after it was stopped', async () => {
    const heard: MirrorPass[] = []
    const none = setup({ read: false })
    none.mirror.onPass((pass) => { heard.push(pass) })
    await none.mirror.start()
    expect(heard).toEqual([])

    const { mirror } = setup()
    mirror.onPass((pass) => { heard.push(pass) })
    await mirror.start()
    mirror.stop()
    heard.length = 0
    await mirror.refresh()
    expect(heard).toEqual([])
  })
})

describe('a name resolver installed while the browser runs', () => {
  afterEach(() => { NAME_ROUTER.setGroups([]) })

  it('leaves the copy excepting no name on the integration path, whichever groups come and go', async () => {
    const { mirror } = setup()
    await mirror.start()
    for (const domains of [['fixturens'], ['fixturens', 'otherns'], ['otherns'], []]) {
      NAME_ROUTER.setGroups([{ key: 'eth', rows: [{ kind: 'integration', id: 'ens', state: 'on' }] }, ...domains.map((key) => ({ key, rows: [{ kind: 'integration' as const, id: 'resolver', state: 'on' as const }] }))])
      await mirror.refresh()
      await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
      expect(mirror.status().reason).toBe('copied')
      const excepted = (mirror.config().proxyBypassRules ?? '').split(';')
      for (const domain of ['eth', 'orivon', ...domains]) expect(excepted.filter((rule) => rule.includes(domain)), `after installing for ${JSON.stringify(domains)}`).toEqual([])
    }
    mirror.stop()
  })
})

describe('a read that failed or was late', () => {
  const DETECT: SystemSettings = { kind: 'detect' }
  const UNREADABLE: SystemSettings = { kind: 'unreadable' }

  it('is made again at once with longer, and one failure is no finding', async () => {
    const { mirror, world, lines } = setup({ settings: DETECT })
    world.nextReads = [UNREADABLE]
    await mirror.start()
    expect(world.reads).toBe(2)
    expect(world.patient).toEqual([2])
    expect(mirror.status()).toMatchObject({ mode: 'detect', probe: 'direct' })
    expect(lines).toEqual(['[route] system proxy: left to the system (gnome, detect, detect)'])
    mirror.stop()
  })

  it('lets nothing be told while the second read is under way', async () => {
    const { mirror, world } = setup({ settings: DETECT })
    await mirror.start()
    let release: () => void = () => {}
    world.nextReads = [UNREADABLE]
    const second = new Promise<void>((resolve) => { release = resolve })
    const before = world.reads
    Object.defineProperty(world.gates, 'read', { get: () => (world.reads >= before + 2 ? second : undefined), configurable: true })
    const pass = mirror.refresh()
    await vi.advanceTimersByTimeAsync(0)
    expect(nothingTold(mirror.status())).toBe(true)
    let found = false
    const finding = mirror.nextFinding().then(() => { found = true })
    await vi.advanceTimersByTimeAsync(0)
    expect(found).toBe(false)
    release()
    await pass
    await finding
    expect(nothingTold(mirror.status())).toBe(false)
    mirror.stop()
  })

  it('is made again soon when both fail, and says so to whoever waits once one works', async () => {
    const { mirror, world } = setup({ settings: UNREADABLE })
    await mirror.start()
    expect(mirror.status()).toMatchObject({ reason: 'unreadable' })
    const told = vi.fn()
    const stop = mirror.onTold(told)
    world.settings = DETECT
    await vi.advanceTimersByTimeAsync(RETRY_AFTER_MS[0] as number)
    expect(mirror.status()).toMatchObject({ mode: 'detect' })
    expect(told).toHaveBeenCalled()
    stop()
    mirror.stop()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('that keeps failing is said once, tells nobody, and a name no longer starts a read', async () => {
    const { mirror, world, lines } = setup({ settings: UNREADABLE })
    const told = vi.fn()
    mirror.onTold(told)
    await mirror.start()
    await vi.advanceTimersByTimeAsync(READ_EVERY_MS * 3)
    expect(lines.filter((line) => line.startsWith('[route] proxy settings: cannot be read (gnome)'))).toHaveLength(1)
    expect(world.reads).toBeGreaterThan(FAILS_FOR_GOOD * 2)
    expect(told).not.toHaveBeenCalled()
    const reads = world.reads
    await mirror.nextFinding()
    expect(world.reads).toBe(reads)
    mirror.stop()
  })

  it('asks Chromium again for a name that waits on a probe too old to go by', async () => {
    const { mirror } = setup({ settings: DETECT })
    await mirror.start()
    mirror.stop()
    const running = setup({ settings: DETECT })
    await running.mirror.refresh()
    vi.setSystemTime(Date.now() + PROBE_FRESH_MS + 1)
    expect(running.mirror.status()).toMatchObject({ probe: 'unsure' })
    await running.mirror.nextFinding()
    expect(running.mirror.status()).toMatchObject({ probe: 'direct' })
    running.mirror.stop()
  })
})

describe('an answer that came after a stall', () => {
  it('is as old as its question, so it says nothing of the network main is on now', async () => {
    const { mirror, world } = setup({ settings: { kind: 'detect' } })
    await mirror.start()
    let release: () => void = () => {}
    world.gates.answer = new Promise<void>((resolve) => { release = resolve })
    const asked = vi.advanceTimersByTimeAsync(ANSWER_EVERY_MS)
    await asked
    vi.setSystemTime(Date.now() + PROBE_FRESH_MS * 6)
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(mirror.status()).toMatchObject({ probe: 'unsure' })
    mirror.stop()
  })
})
