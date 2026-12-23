// A proxy that comes or moves while a read of the settings is under way, which may take a minute where another program stands in for
// `reg.exe`: whoever follows the mirror hears of it from Chromium's own answer within the two-second question, and nothing is told of
// the settings until a read begun after the change has ended. A read that is only slow is told to nobody. On a fake clock.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SystemProxyConfig } from '../../system-follow.js'
import { settingsMayRunCode } from '../../system-code.js'
import { nothingTold } from '../mirror-status.js'
import { ANSWER_EVERY_MS, createProxyMirror, PROBE_FRESH_MS, READ_EVERY_MS } from '../proxy-mirror.js'
import type { MirrorPass, ProxyMirror } from '../proxy-mirror.js'
import type { SystemSettings } from '../settings-source.js'

const NONE: SystemSettings = { kind: 'none' }
const DETECT: SystemSettings = { kind: 'detect' }
const manual = (server: string): SystemSettings => ({ kind: 'manual', proxyRules: `http=${server};https=${server}`, exceptions: [] })
const CORP = manual('proxy.test:3128')
const MOVED = manual('proxy.test:3129')
const THROUGH = 'PROXY proxy.test:3128'
/** A slow read: far past the time a question stays fresh. */
const SLOW_MS = 25_000

interface World {
  /** The settings as they are now: Chromium's session follows them at once. */
  now: SystemSettings
  /** How long a read takes; it finds the settings as they were when it began. */
  readMs: number
  reads: number
  /** What Chromium says instead of what its settings give. */
  says: (() => string) | undefined
  readonly passes: MirrorPass[]
}

async function started (now: SystemSettings): Promise<{ mirror: ProxyMirror, world: World }> {
  const world: World = { now, readMs: 0, reads: 0, says: undefined, passes: [] }
  let checked: SystemProxyConfig = { mode: 'system' }
  const through = (settings: SystemSettings): string => settings.kind === 'manual' ? `PROXY ${settings.proxyRules.split('=').at(-1) ?? ''}` : 'DIRECT'
  const mirror = createProxyMirror({
    source: 'windows',
    read: async () => {
      world.reads += 1
      const found = world.now
      if (world.readMs > 0) await new Promise((resolve) => { setTimeout(resolve, world.readMs) })
      return found
    },
    systemAnswer: async () => world.says?.() ?? through(world.now),
    check: { set: async (config) => { checked = config }, answer: async () => checked.mode === 'fixed_servers' ? `PROXY ${checked.proxyRules?.split('=').at(-1) ?? ''}` : 'DIRECT' },
    apply: async () => true,
    log: () => {}
  })
  mirror.onPass((pass) => { world.passes.push(pass) })
  await mirror.start()
  world.passes.length = 0
  return { mirror, world }
}

/** Goes on until a slow read is under way. */
async function whileReading (world: World): Promise<void> {
  world.readMs = SLOW_MS
  const before = world.reads
  await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
  expect(world.reads).toBe(before + 1)
  world.passes.length = 0
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('a proxy turned on while a slow read of the settings is under way', () => {
  it('is told at the next question to Chromium, not when the read ends', async () => {
    const { mirror, world } = await started(NONE)
    await whileReading(world)
    world.now = CORP
    await vi.advanceTimersByTimeAsync(ANSWER_EVERY_MS)
    expect(world.passes).toEqual([{ status: { source: 'windows', mode: 'unknown', state: 'system', reason: 'starting' }, answers: [THROUGH, THROUGH], revision: 1 }])
    expect(nothingTold(mirror.status())).toBe(true)
    expect(settingsMayRunCode(mirror.status(), {}), 'no name is put to a session on the system\'s config meanwhile').toBe(true)
    mirror.stop()
  })

  it('leaves nothing told by that read, which began before it: another goes after it at once, and settles it', async () => {
    const { mirror, world } = await started(NONE)
    await whileReading(world)
    world.now = CORP
    const before = world.reads
    await vi.advanceTimersByTimeAsync(SLOW_MS)
    expect(world.reads).toBe(before + 1)
    expect(nothingTold(mirror.status()), 'the read of before said there is none').toBe(true)
    let found = false
    const waits = mirror.nextFinding().then(() => { found = true })
    await vi.advanceTimersByTimeAsync(SLOW_MS)
    await waits
    expect(found).toBe(true)
    expect(mirror.status()).toEqual({ source: 'windows', mode: 'manual', state: 'mirrored', reason: 'copied' })
    mirror.stop()
  })

  it('is not lost when it came after the last question and before the read ended', async () => {
    const { mirror, world } = await started(NONE)
    await whileReading(world)
    await vi.advanceTimersByTimeAsync(SLOW_MS - 500)
    world.now = CORP
    await vi.advanceTimersByTimeAsync(600)
    expect(nothingTold(mirror.status())).toBe(true)
    await vi.advanceTimersByTimeAsync(SLOW_MS)
    expect(mirror.status()).toMatchObject({ mode: 'manual', state: 'mirrored' })
    mirror.stop()
  })
})

describe('a proxy that comes when the mirror has just had a busy moment', () => {
  it('is told as fast after a pass whose question got no answer: that is no script that answers otherwise each time', async () => {
    const { mirror, world } = await started(NONE)
    world.says = () => { throw new Error('a busy moment') }
    await mirror.refresh()
    world.says = undefined
    await mirror.refresh()
    world.readMs = SLOW_MS
    world.passes.length = 0
    world.now = CORP
    await vi.advanceTimersByTimeAsync(ANSWER_EVERY_MS)
    expect(world.passes.map(({ answers }) => answers)).toEqual([[THROUGH, THROUGH]])
    expect(nothingTold(mirror.status())).toBe(true)
    mirror.stop()
  })

  it('is told as fast when it moves once more while it is being read about', async () => {
    const { mirror, world } = await started(NONE)
    await whileReading(world)
    world.now = CORP
    // The read of before ends, and the one after it is under way.
    await vi.advanceTimersByTimeAsync(SLOW_MS + ANSWER_EVERY_MS)
    world.passes.length = 0
    world.now = MOVED
    await vi.advanceTimersByTimeAsync(ANSWER_EVERY_MS)
    expect(world.passes.map(({ answers }) => answers)).toEqual([['PROXY proxy.test:3129', 'PROXY proxy.test:3129']])
    mirror.stop()
  })
})

it('a proxy that comes during the first read of all is not taken for none', async () => {
  const world: { now: SystemSettings, reads: number } = { now: NONE, reads: 0 }
  const mirror = createProxyMirror({
    source: 'windows',
    read: async () => { world.reads += 1; const found = world.now; await new Promise((resolve) => { setTimeout(resolve, 3_000) }); return found },
    systemAnswer: async () => world.now.kind === 'manual' ? THROUGH : 'DIRECT',
    check: { set: async () => {}, answer: async () => THROUGH },
    apply: async () => true,
    log: () => {}
  })
  const starting = mirror.start()
  await vi.advanceTimersByTimeAsync(1_000)
  world.now = CORP
  await vi.advanceTimersByTimeAsync(2_500)
  expect(world.reads).toBe(2)
  expect(nothingTold(mirror.status())).toBe(true)
  await vi.advanceTimersByTimeAsync(3_000)
  await starting
  expect(mirror.status()).toMatchObject({ mode: 'manual', state: 'mirrored' })
  mirror.stop()
})

describe('a proxy that comes, moves or goes between two reads, when the read it starts is slow', () => {
  it.each([['comes', NONE, CORP, THROUGH], ['moves', CORP, MOVED, 'PROXY proxy.test:3129'], ['goes', CORP, NONE, 'DIRECT']] as const)('is told at once when it %s', async (_what, from, to, answer) => {
    const { mirror, world } = await started(from)
    world.readMs = SLOW_MS
    world.now = to
    await vi.advanceTimersByTimeAsync(ANSWER_EVERY_MS)
    expect(world.passes.map(({ answers }) => answers)).toEqual([[answer, answer]])
    expect(mirror.status().state, 'a copy stays in place until a read says otherwise').toBe(from === NONE ? 'system' : 'mirrored')
    await vi.advanceTimersByTimeAsync(SLOW_MS)
    expect(nothingTold(mirror.status())).toBe(false)
    expect(mirror.config().mode).toBe(to === NONE ? 'system' : 'fixed_servers')
    mirror.stop()
  })
})

describe('a read that is only slow', () => {
  it('is told to nobody, and leaves what was known standing', async () => {
    const { mirror, world } = await started(NONE)
    await whileReading(world)
    await vi.advanceTimersByTimeAsync(SLOW_MS - 1)
    expect(world.passes).toEqual([])
    expect(mirror.status()).toEqual({ source: 'windows', mode: 'none', state: 'system', reason: 'no-proxy' })
    mirror.stop()
  })

  it('leaves the answer about detection fresh: a name is not held back for the length of it', async () => {
    const { mirror, world } = await started(DETECT)
    await whileReading(world)
    await vi.advanceTimersByTimeAsync(PROBE_FRESH_MS + ANSWER_EVERY_MS)
    expect(mirror.status()).toMatchObject({ mode: 'detect', probe: 'direct' })
    mirror.stop()
  })

  it('is no finding beside a question that got no answer', async () => {
    const { mirror, world } = await started(NONE)
    await whileReading(world)
    world.says = () => { throw new Error('a busy moment') }
    await vi.advanceTimersByTimeAsync(3 * ANSWER_EVERY_MS)
    world.says = undefined
    await vi.advanceTimersByTimeAsync(3 * ANSWER_EVERY_MS)
    expect(world.passes).toEqual([])
    expect(nothingTold(mirror.status())).toBe(false)
    mirror.stop()
  })
})

it('a script found by detection that answers otherwise each time does not keep the settings being read without end', async () => {
  const { mirror, world } = await started(DETECT)
  let count = 0
  world.says = () => `PROXY p${String(count += 1)}.test:80`
  world.readMs = 5_000
  const before = world.reads
  await vi.advanceTimersByTimeAsync(10 * READ_EVERY_MS)
  expect(world.reads - before).toBeLessThanOrEqual(2 * 10)
  mirror.stop()
})
