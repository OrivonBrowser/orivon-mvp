import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MappingState } from '../reach.js'
import type { PortMapper } from '../../../../main/network/port-mapper.js'
import { YES_GRACE_MS, createPublishPort } from '../publish-port.js'
import type { PublishPortDeps } from '../publish-port.js'

/** A mapper that records what it was asked and answers the state it is told to. `grant.held` is the person's `tcp.router` grant: a mapper asked while it is not held refuses, as the page's router does. */
function fakeMapper (withCheck = true): { mapper: PortMapper, opened: number[], checked: number[], moves: string[], closed: { count: number }, set: (state: MappingState) => void, grant: { held: boolean } } {
  let current: MappingState = { state: 'off' }
  let denied = false
  const opened: number[] = []
  const checked: number[] = []
  const moves: string[] = []
  const closed = { count: 0 }
  const grant = { held: true }
  const move = (state: MappingState): void => { if (state.state !== current.state) moves.push(state.state); current = state }
  const mapper: PortMapper = {
    open: async (port) => {
      opened.push(port)
      if (!grant.held) { denied = true; move({ state: 'off' }); return current }
      denied = false
      move({ state: 'searching' })
      return current
    },
    ...(withCheck
      ? {
          check: async (port: number) => {
            checked.push(port)
            if (!grant.held) { denied = true; move({ state: 'off' }) } else denied = false
            return current
          },
          denied: () => denied
        }
      : {}),
    close: async () => { closed.count += 1; current = { state: 'off' } },
    state: () => current,
    onChange: () => () => {}
  }
  return { mapper, opened, checked, moves, closed, set: (state) => { current = state }, grant }
}

interface World { readonly deps: PublishPortDeps, readonly mapper: ReturnType<typeof fakeMapper>, readonly node: { restarts: number, ensures: number, recycles: number, state: string }, readonly stored: { port: number | undefined, writes: number }, readonly clock: { now: number, fire: () => void, timers: Array<{ at: number, run: () => void }> }, readonly settings: { open: boolean, announcing: boolean, held: boolean } }

function world (over: Partial<PublishPortDeps> = {}, withCheck = true): World {
  const mapper = fakeMapper(withCheck)
  const node = { restarts: 0, ensures: 0, recycles: 0, state: 'off' }
  const stored = { port: undefined as number | undefined, writes: 0 }
  const clock = { now: 1_000_000, timers: [] as Array<{ at: number, run: () => void }>, fire: () => { const due = clock.timers.filter((timer) => timer.at <= clock.now); clock.timers = clock.timers.filter((timer) => timer.at > clock.now); for (const timer of due) timer.run() } }
  const settings = { open: true, announcing: true, held: false }
  const deps: PublishPortDeps = {
    openPort: () => settings.open,
    announcing: () => settings.announcing,
    held: () => settings.held,
    mapper: mapper.mapper,
    node: {
      restart: async () => { node.restarts += 1; node.state = 'ready' },
      ensure: async () => { node.ensures += 1 },
      recycle: () => { node.recycles += 1 },
      state: () => ({ state: node.state })
    },
    store: { read: () => stored.port, write: (port) => { stored.port = port; stored.writes += 1 } },
    random: () => 0.5,
    now: () => clock.now,
    setTimer: (run, ms) => { const timer = { at: clock.now + ms, run }; clock.timers.push(timer); return timer },
    clearTimer: (timer) => { clock.timers = clock.timers.filter((entry) => entry !== timer) },
    ...over
  }
  return { deps, mapper, node, stored, clock, settings }
}

const PORT = 49_152 + 8000

describe('the first yes in a page', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('starts the node again with its port on the timers a page has, which are numbers', async () => {
    const pending = new Set<ReturnType<typeof setTimeout>>()
    const real = globalThis.setTimeout
    const end = globalThis.clearTimeout
    vi.stubGlobal('setTimeout', (run: () => void, ms: number) => { const timer = real(run, ms); pending.add(timer); return pending.size })
    vi.stubGlobal('clearTimeout', () => {})
    try {
      const w = world()
      const { setTimer: _setTimer, clearTimer: _clearTimer, ...deps } = w.deps
      const port = createPublishPort(deps)
      w.node.state = 'ready'
      await port.recheck()
      await port.yes()
      expect(w.node.restarts).toBe(1)
      expect(port.options()).toMatchObject({ publishPort: String(PORT) })
    } finally {
      for (const timer of pending) end(timer)
    }
  })
})

describe('the port a publishing node listens on', () => {
  it('hands the node no port, and asks the router for none, before the person has said yes', () => {
    const w = world()
    const port = createPublishPort(w.deps)
    expect(port.options()).toEqual({})
    port.changed()
    expect(w.mapper.opened).toEqual([])
    expect(w.stored.writes).toBe(0)
  })

  it('opens the port after a yes: the router is asked for it and the node is started with it', async () => {
    const w = world()
    const port = createPublishPort(w.deps)
    await port.yes()
    expect(w.mapper.opened).toEqual([PORT])
    expect(w.node.restarts).toBe(1)
    expect(port.options()).toEqual({ publishPort: String(PORT) })
  })

  it('keeps the port it chose, in the store, for the next run', async () => {
    const w = world()
    await createPublishPort(w.deps).yes()
    expect(w.stored).toEqual({ port: PORT, writes: 1 })
    const again = createPublishPort({ ...w.deps, random: () => 0.9 })
    await again.yes()
    expect(again.options()).toEqual({ publishPort: String(PORT) })
    expect(w.stored.writes).toBe(1)
  })

  it.each([0, 80, 1023, 65_536, 1.5, Number.NaN])('chooses a new port when the stored one is %s', async (bad) => {
    const w = world()
    w.stored.port = bad
    const port = createPublishPort(w.deps)
    await port.yes()
    expect(port.options()).toEqual({ publishPort: String(PORT) })
  })

  it('does nothing for a yes while Open a port is off, and says nothing of a port', async () => {
    const w = world()
    w.settings.open = false
    const port = createPublishPort(w.deps)
    await port.yes()
    expect(w.mapper.opened).toEqual([])
    expect(w.node.restarts).toBe(0)
    expect(port.options()).toEqual({})
  })

  it('does nothing for a yes while announcing is off', async () => {
    const w = world()
    w.settings.announcing = false
    const port = createPublishPort(w.deps)
    await port.yes()
    expect(w.mapper.opened).toEqual([])
    expect(port.options()).toEqual({})
  })

  it('opens the port for a node that holds something published, with no yes in this run, and asks the router when the node starts', () => {
    const w = world()
    w.settings.held = true
    const port = createPublishPort(w.deps)
    expect(port.options()).toEqual({ publishPort: String(PORT) })
    expect(w.mapper.opened).toEqual([PORT])
  })

  it('asks the router once for a node whose start reads the options twice', () => {
    const w = world()
    w.settings.held = true
    const port = createPublishPort(w.deps)
    port.options()
    port.options()
    expect(w.mapper.opened).toEqual([PORT])
  })

  it('starts the node again for a yes only when it was started without the port, and otherwise just asks for it', async () => {
    const w = world()
    w.settings.held = true
    const port = createPublishPort(w.deps)
    port.options()
    w.node.state = 'ready'
    await port.yes()
    expect(w.node.ensures).toBe(1)
    expect(w.node.restarts).toBe(0)
  })

  it('closes the port when the switch goes off, and hands the next start no port', async () => {
    const w = world()
    const port = createPublishPort(w.deps)
    await port.yes()
    port.options()
    w.settings.open = false
    port.changed()
    expect(w.mapper.closed.count).toBe(1)
    expect(w.node.recycles).toBe(0)
    expect(port.options()).toEqual({})
  })

  it('closes the port when announcing is switched off', async () => {
    const w = world()
    w.settings.held = true
    const port = createPublishPort(w.deps)
    port.options()
    w.node.state = 'ready'
    w.settings.announcing = false
    port.changed()
    expect(w.mapper.closed.count).toBe(1)
    expect(port.options()).toEqual({})
  })

  it('starts a node that runs with the port again when the grace is over, and leaves one that never had it alone', async () => {
    const w = world()
    const port = createPublishPort(w.deps)
    port.options()
    w.settings.open = false
    port.changed()
    expect(w.node.recycles).toBe(0)
    w.settings.open = true
    await port.yes()
    port.options()
    w.node.state = 'ready'
    w.settings.open = false
    w.clock.now += YES_GRACE_MS + 2
    w.clock.fire()
    expect(w.node.recycles).toBe(1)
  })

  it('ends a yes that came to nothing: when the grace is over and nothing is held, the port is closed and the node started without it', async () => {
    const w = world()
    const port = createPublishPort(w.deps)
    await port.yes()
    port.options()
    w.clock.now += YES_GRACE_MS + 2
    w.clock.fire()
    expect(w.mapper.closed.count).toBe(1)
    expect(w.node.recycles).toBe(1)
    expect(port.options()).toEqual({})
  })

  it('keeps the port past the grace while something is held', async () => {
    const w = world()
    const port = createPublishPort(w.deps)
    await port.yes()
    port.options()
    w.settings.held = true
    w.clock.now += YES_GRACE_MS + 2
    w.clock.fire()
    expect(w.mapper.closed.count).toBe(0)
    expect(port.options()).toEqual({ publishPort: String(PORT) })
  })

  it('asks again for the port when a held node is found after the grace, for a router that could not map it the first time', () => {
    const w = world()
    w.settings.held = true
    const port = createPublishPort(w.deps)
    port.options()
    w.mapper.set({ state: 'none' })
    port.changed()
    expect(w.mapper.opened).toEqual([PORT, PORT])
  })

  it('removes the mapping on stop, and a yes after it asks nothing without a new yes', async () => {
    const w = world()
    const port = createPublishPort(w.deps)
    await port.yes()
    await port.stop()
    expect(w.mapper.closed.count).toBe(1)
    expect(port.options()).toEqual({})
  })

  it('names the port the node listens on or is about to, for a person who forwards it by hand, and none when it has none', async () => {
    const w = world()
    const port = createPublishPort(w.deps)
    port.options()
    expect(port.port()).toBeUndefined()
    await port.yes()
    expect(port.port()).toBe(PORT)
    port.options()
    expect(port.port()).toBe(PORT)
    w.settings.open = false
    port.options()
    expect(port.port()).toBeUndefined()
  })

  it('counts a build whose settle time is zero as settled at once', () => {
    expect(createPublishPort(world({ settleMs: () => 0 }).deps).settled()).toBe(true)
  })

  it('says where the router stands, and counts a node as settled once it has run its time', () => {
    const w = world({ settleMs: () => 5000 })
    const port = createPublishPort(w.deps)
    w.mapper.set({ state: 'mapped', port: PORT })
    expect(port.mapping()).toEqual({ state: 'mapped', port: PORT })
    expect(port.settled()).toBe(false)
    port.options()
    w.clock.now += 4999
    expect(port.settled()).toBe(false)
    w.clock.now += 1
    expect(port.settled()).toBe(true)
  })

  it('does not reject when the node or the router fails', async () => {
    const w = world()
    const failing: PublishPortDeps = { ...w.deps, node: { ...w.deps.node, restart: async () => { throw new Error('no node') } }, mapper: { ...w.deps.mapper, open: async () => { throw new Error('no router') }, close: async () => { throw new Error('stuck') } } }
    const port = createPublishPort(failing)
    await expect(port.yes()).resolves.toBeUndefined()
    await expect(port.stop()).resolves.toBeUndefined()
    expect(() => { port.changed() }).not.toThrow()
  })
})

describe('the router read again before an announce', () => {
  it('asks a mapped port again and makes no searching change: a held grant answers as it stands', async () => {
    const w = world()
    const port = createPublishPort(w.deps)
    await port.yes()
    w.mapper.set({ state: 'mapped', port: PORT })
    w.mapper.moves.length = 0
    await port.recheck()
    expect(w.mapper.opened).toEqual([PORT])
    expect(w.mapper.checked).toEqual([PORT])
    expect(w.mapper.moves).toEqual([])
    expect(port.mapping()).toEqual({ state: 'mapped', port: PORT })
    expect(port.denied()).toBe(false)
  })

  it('reads a grant the person took back as no port until an ask is answered, and the grant given back as a way again', async () => {
    const w = world()
    const port = createPublishPort(w.deps)
    await port.yes()
    w.mapper.set({ state: 'mapped', port: PORT })
    w.mapper.grant.held = false
    await port.recheck()
    expect(port.denied()).toBe(true)
    expect(port.mapping()).toEqual({ state: 'off' })
    w.mapper.grant.held = true
    await port.recheck()
    expect(port.denied()).toBe(false)
    expect(w.mapper.checked).toEqual([PORT, PORT])
  })

  it('makes in a run that asked nothing yet the first ask a yes would make, and the yes that follows asks nothing more', async () => {
    const w = world()
    const port = createPublishPort(w.deps)
    await port.recheck()
    expect(w.mapper.opened).toEqual([PORT])
    expect(w.mapper.checked).toEqual([])
    expect(w.node.restarts).toBe(0)
    await port.yes()
    expect(w.mapper.opened).toEqual([PORT])
    expect(w.node.restarts).toBe(1)
  })

  it('reads a grant that was never given at the first ask, with no node started for it', async () => {
    const w = world()
    w.mapper.grant.held = false
    const port = createPublishPort(w.deps)
    await port.recheck()
    expect(port.denied()).toBe(true)
    await port.yes()
    expect(w.node.restarts).toBe(0)
    expect(w.node.ensures).toBe(0)
    expect(port.options()).toEqual({})
  })

  it('starts no node for a yes the router refused, and one for the yes that follows the grant given back', async () => {
    const w = world()
    const port = createPublishPort(w.deps)
    w.mapper.grant.held = false
    await port.yes()
    expect(port.denied()).toBe(true)
    expect(w.node.restarts).toBe(0)
    expect(w.node.ensures).toBe(0)
    w.mapper.grant.held = true
    await port.recheck()
    await port.yes()
    expect(port.denied()).toBe(false)
    expect(w.node.restarts).toBe(1)
  })

  it('asks nothing while Open a port is off or announcing is off', async () => {
    const off = world()
    off.settings.open = false
    await createPublishPort(off.deps).recheck()
    const paused = world()
    paused.settings.announcing = false
    await createPublishPort(paused.deps).recheck()
    expect(off.mapper.opened).toEqual([])
    expect(off.mapper.checked).toEqual([])
    expect(paused.mapper.opened).toEqual([])
    expect(paused.mapper.checked).toEqual([])
  })

  it('asks nothing of a router that cannot be asked again, and reads no grant taken back from it', async () => {
    const w = world({}, false)
    const port = createPublishPort(w.deps)
    await port.yes()
    w.mapper.grant.held = false
    await expect(port.recheck()).resolves.toBeUndefined()
    expect(w.mapper.opened).toEqual([PORT])
    expect(port.denied()).toBe(false)
  })

  it('does not reject when the router fails', async () => {
    const w = world()
    const port = createPublishPort({ ...w.deps, mapper: { ...w.deps.mapper, check: async () => { throw new Error('no router') } } })
    await port.yes()
    await expect(port.recheck()).resolves.toBeUndefined()
  })
})
