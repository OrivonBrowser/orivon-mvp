import { describe, expect, it } from 'vitest'
import type { MappingState } from '../../../../protocols/ipfs-node/reach.js'
import type { PortMapper } from '../../../../main/network/port-mapper.js'
import { YES_GRACE_MS, createPublishPort } from '../publish-port.js'
import type { PublishPortDeps } from '../publish-port.js'
import { PUNCH_PORTS, createPunchPort } from '../punch-port.js'

const LISTEN = 49_152 + 8000
const PUNCH = 52_000

function mapper (): PortMapper {
  let current: MappingState = { state: 'off' }
  return { open: async (port) => { current = { state: 'searching' }; void port; return current }, close: async () => { current = { state: 'off' } }, state: () => current, onChange: () => () => {} }
}

function world (over: { binds?: (port: number) => boolean, random?: () => number } = {}): { deps: PublishPortDeps, settings: { open: boolean, announcing: boolean, held: boolean }, clock: { now: number, fire: () => void }, tried: number[], node: { recycles: number } } {
  const settings = { open: true, announcing: true, held: false }
  const node = { recycles: 0, state: 'off' }
  const tried: number[] = []
  const timers: Array<{ at: number, run: () => void }> = []
  const clock = { now: 1_000_000, fire: () => { for (const timer of timers.splice(0).filter((entry) => entry.at <= clock.now)) timer.run() } }
  const deps: PublishPortDeps = {
    openPort: () => settings.open,
    announcing: () => settings.announcing,
    held: () => settings.held,
    mapper: mapper(),
    node: { restart: async () => { node.state = 'ready' }, ensure: async () => {}, recycle: () => { node.recycles += 1 }, state: () => ({ state: node.state }) },
    store: { read: () => LISTEN, write: () => {} },
    punch: createPunchPort({ binds: (port) => { tried.push(port); return over.binds?.(port) ?? true }, random: over.random ?? (() => (PUNCH - 49_152) / PUNCH_PORTS) }),
    random: () => 0.5,
    now: () => clock.now,
    setTimer: (run, ms) => { const timer = { at: clock.now + ms, run }; timers.push(timer); return timer },
    clearTimer: (timer) => { const at = timers.indexOf(timer as never); if (at >= 0) timers.splice(at, 1) }
  }
  return { deps, settings, clock, tried, node }
}

describe('the port a publishing node dials from, with the port it listens on', () => {
  it('is handed to a start with the port it listens on, once the person has said yes', async () => {
    const w = world()
    const port = createPublishPort(w.deps)
    await port.yes()
    expect(port.options()).toEqual({ publishPort: String(LISTEN), punchPort: String(PUNCH) })
    expect(port.punchPort()).toBe(PUNCH)
  })

  it('is handed to a node that holds something published, with no yes in this run', () => {
    const w = world()
    w.settings.held = true
    expect(createPublishPort(w.deps).options()).toEqual({ publishPort: String(LISTEN), punchPort: String(PUNCH) })
  })

  it('is the same port at every start of one publishing session, and a start that reads the options twice trials it once', () => {
    const w = world()
    w.settings.held = true
    const port = createPublishPort(w.deps)
    const first = port.options()
    expect(port.options()).toEqual(first)
    expect(w.tried).toEqual([PUNCH])
  })

  it('is no port before a yes, while Open a port is off, and while announcing is off', async () => {
    const w = world()
    const port = createPublishPort(w.deps)
    expect(port.options()).toEqual({})
    expect(port.punchPort()).toBeUndefined()
    w.settings.open = false
    await port.yes()
    expect(port.options()).toEqual({})
    w.settings.open = true
    w.settings.announcing = false
    await port.yes()
    expect(port.options()).toEqual({})
    expect(w.tried).toEqual([])
  })

  it('is let go when publishing stops, and the next publishing session chooses another', () => {
    let next = 0.1
    const w = world({ random: () => { next += 0.1; return next } })
    w.settings.held = true
    const port = createPublishPort(w.deps)
    const first = port.options().punchPort
    expect(first).toBeDefined()
    w.settings.held = false
    port.changed()
    expect(port.punchPort()).toBeUndefined()
    expect(port.options()).toEqual({})
    w.settings.held = true
    const second = port.options().punchPort
    expect(second).toBeDefined()
    expect(second).not.toBe(first)
  })

  it('is let go by a start that finds nothing wanted any more, though nobody told the port that publishing stopped', () => {
    const w = world()
    w.settings.held = true
    const port = createPublishPort(w.deps)
    expect(port.options().punchPort).toBe(String(PUNCH))
    w.settings.held = false
    expect(port.options()).toEqual({})
    expect(port.punchPort()).toBeUndefined()
  })

  it('is let go when the switch goes off, when announcing does, when the yes ends unused, and on stop', async () => {
    for (const end of [
      (w: ReturnType<typeof world>, port: ReturnType<typeof createPublishPort>) => { w.settings.open = false; port.changed() },
      (w: ReturnType<typeof world>, port: ReturnType<typeof createPublishPort>) => { w.settings.announcing = false; port.changed() },
      (w: ReturnType<typeof world>) => { w.clock.now += YES_GRACE_MS + 2; w.clock.fire() },
      (_w: ReturnType<typeof world>, port: ReturnType<typeof createPublishPort>) => { void port.stop() }
    ]) {
      const w = world()
      const port = createPublishPort(w.deps)
      await port.yes()
      port.options()
      expect(port.punchPort()).toBe(PUNCH)
      end(w, port)
      expect(port.punchPort()).toBeUndefined()
      expect(port.options()).toEqual({})
    }
  })

  it('is kept while something stays held past the grace', async () => {
    const w = world()
    const port = createPublishPort(w.deps)
    await port.yes()
    port.options()
    w.settings.held = true
    w.clock.now += YES_GRACE_MS + 2
    w.clock.fire()
    expect(port.punchPort()).toBe(PUNCH)
  })

  it('is never the port the node listens on, even when the random number lands on it', () => {
    const w = world({ random: (() => { const fractions = [(LISTEN - 49_152) / PUNCH_PORTS, (PUNCH - 49_152) / PUNCH_PORTS]; let at = 0; return () => fractions[Math.min(at++, 1)] ?? 0 })() })
    w.settings.held = true
    expect(createPublishPort(w.deps).options()).toEqual({ publishPort: String(LISTEN), punchPort: String(PUNCH) })
    expect(w.tried).toEqual([PUNCH])
  })

  it('is left out, with the node still started to listen, when no port can be found to dial from', () => {
    const w = world({ binds: () => false })
    w.settings.held = true
    const port = createPublishPort(w.deps)
    expect(port.options()).toEqual({ publishPort: String(LISTEN) })
    expect(port.punchPort()).toBeUndefined()
  })

  it('is not asked of a build that has none, which hands only the port it listens on', async () => {
    const w = world()
    const port = createPublishPort({ ...w.deps, punch: undefined })
    await port.yes()
    expect(port.options()).toEqual({ publishPort: String(LISTEN) })
    expect(port.punchPort()).toBeUndefined()
  })
})
