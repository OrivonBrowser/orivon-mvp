// Whether the node is started to listen on the router's port or to punch a hole: the router is asked first, and only when it maps no port is the node
// started to punch. The decision belongs to a publishing session and is not undone by the router being asked again.

import { describe, expect, it } from 'vitest'
import type { MappingState } from '../../../protocols/ipfs-node/reach.js'
import type { PortMapper } from '../../network/port-mapper.js'
import { YES_GRACE_MS, createPublishPort } from '../publish-port.js'
import type { PublishPortDeps } from '../publish-port.js'
import { createPunchPort } from '../punch-port.js'

const LISTEN = 49_152 + 8000
const PUNCH = 52_000

/** A router the test answers by hand: `open` resolves when the test says what the router did. */
function router (): { mapper: PortMapper, opened: number[], answer: (state: MappingState) => void, listeners: Set<() => void>, current: () => MappingState } {
  let current: MappingState = { state: 'off' }
  let settle: ((state: MappingState) => void) | undefined
  const opened: number[] = []
  const listeners = new Set<() => void>()
  const set = (state: MappingState): void => { current = state; for (const listener of [...listeners]) listener() }
  const mapper: PortMapper = {
    open: async (port) => {
      opened.push(port)
      set({ state: 'searching' })
      return await new Promise<MappingState>((resolve) => { settle = resolve })
    },
    close: async () => { set({ state: 'off' }) },
    state: () => current,
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  }
  return { mapper, opened, listeners, current: () => current, answer: (state) => { set(state); settle?.(state); settle = undefined } }
}

function world (over: Partial<PublishPortDeps> = {}): { deps: PublishPortDeps, router: ReturnType<typeof router>, settings: { open: boolean, announcing: boolean, held: boolean, tunnel: boolean, punches: boolean }, node: { state: string, restarts: number, ensures: number, recycles: number }, clock: { now: number, timers: Array<{ at: number, run: () => void }>, advance: (ms: number) => void } } {
  const r = router()
  const settings = { open: true, announcing: true, held: false, tunnel: false, punches: true }
  const node = { state: 'off', restarts: 0, ensures: 0, recycles: 0 }
  const clock = { now: 1_000_000, timers: [] as Array<{ at: number, run: () => void }>, advance: (ms: number) => { clock.now += ms; for (const timer of clock.timers.filter((entry) => entry.at <= clock.now)) { clock.timers = clock.timers.filter((entry) => entry !== timer); timer.run() } } }
  const deps: PublishPortDeps = {
    openPort: () => settings.open,
    announcing: () => settings.announcing,
    held: () => settings.held,
    mapper: r.mapper,
    node: { restart: async () => { node.restarts += 1; node.state = 'ready' }, ensure: async () => { node.ensures += 1 }, recycle: () => { node.recycles += 1 }, state: () => ({ state: node.state }) },
    store: { read: () => LISTEN, write: () => {} },
    punch: createPunchPort({ binds: () => true, random: () => (PUNCH - 49_152) / 16_384 }),
    canPunch: () => settings.punches,
    tunnel: () => settings.tunnel,
    random: () => 0.5,
    now: () => clock.now,
    setTimer: (run, ms) => { const timer = { at: clock.now + ms, run }; clock.timers.push(timer); return timer },
    clearTimer: (timer) => { clock.timers = clock.timers.filter((entry) => entry !== timer) },
    ...over
  }
  return { deps, router: r, settings, node, clock }
}

const LISTENING = { publishPort: String(LISTEN), punchPort: String(PUNCH) }
const PUNCHING = { ...LISTENING, publishPunch: '1' }

describe('listening on the router\'s port, or punching a hole', () => {
  it('starts the node to listen while the router has not answered, and once it has mapped the port', async () => {
    const w = world()
    w.settings.held = true
    const port = createPublishPort(w.deps)
    expect(port.options()).toEqual(LISTENING)
    w.router.answer({ state: 'mapped', port: LISTEN })
    expect(port.options()).toEqual(LISTENING)
    expect(port.via()).toBe('port')
  })

  it.each([{ state: 'none' }, { state: 'not-public' }] as const)('starts the node to punch once the router has said %j', (state) => {
    const w = world()
    w.settings.held = true
    const port = createPublishPort(w.deps)
    port.options()
    w.router.answer(state)
    expect(port.options()).toEqual(PUNCHING)
    expect(port.via()).toBe('punch')
  })

  it('does not take the router\'s silence, or a router that is not asked, for an answer that it maps none', () => {
    const w = world()
    w.settings.held = true
    const port = createPublishPort(w.deps)
    port.options()
    for (const state of [{ state: 'off' }, { state: 'searching' }] as const) {
      w.router.answer(state)
      expect(port.options(), state.state).toEqual(LISTENING)
    }
  })

  it('keeps the decision when the router is asked again, so the two reads of the options a start makes agree', () => {
    const w = world()
    w.settings.held = true
    const port = createPublishPort(w.deps)
    port.options()
    w.router.answer({ state: 'none' })
    const first = port.options()
    expect(w.router.current().state).toBe('searching')
    expect(port.options()).toEqual(first)
    expect(first).toEqual(PUNCHING)
  })

  it('waits for the router\'s answer after a yes, then starts the node once, to punch', async () => {
    const w = world()
    const port = createPublishPort(w.deps)
    const said = port.yes()
    await Promise.resolve()
    expect(w.router.opened).toEqual([LISTEN])
    expect(w.node.restarts).toBe(0)
    w.router.answer({ state: 'none' })
    await said
    expect(w.node.restarts).toBe(1)
    expect(port.options()).toEqual(PUNCHING)
  })

  it('waits for the router\'s answer after a yes, then starts the node once, to listen on the port the router mapped', async () => {
    const w = world()
    const port = createPublishPort(w.deps)
    const said = port.yes()
    await Promise.resolve()
    expect(w.node.restarts).toBe(0)
    w.router.answer({ state: 'mapped', port: LISTEN })
    await said
    expect(w.node.restarts).toBe(1)
    expect(port.options()).toEqual(LISTENING)
  })

  it('does not wait for a router that never answers longer than a search can take', async () => {
    const w = world()
    const port = createPublishPort(w.deps)
    const said = port.yes()
    await Promise.resolve()
    expect(w.node.restarts).toBe(0)
    w.clock.advance(14_999)
    await Promise.resolve()
    expect(w.node.restarts).toBe(0)
    w.clock.advance(2)
    await said
    expect(w.node.restarts).toBe(1)
    expect(port.options()).toEqual(LISTENING)
  })

  it('does not wait again for a router that already said it maps none, and starts the node at once', async () => {
    const w = world()
    w.settings.held = true
    const port = createPublishPort(w.deps)
    port.options()
    w.router.answer({ state: 'none' })
    await port.yes()
    expect(w.node.restarts).toBe(1)
  })

  it('starts a node that runs to listen again, to punch, when the router then says it maps none', () => {
    const w = world()
    w.settings.held = true
    w.node.state = 'ready'
    const port = createPublishPort(w.deps)
    port.options()
    w.router.answer({ state: 'none' })
    expect(w.node.recycles).toBe(1)
  })

  it('starts a node that punches again, to listen, when a later search maps the port', () => {
    const w = world()
    w.settings.held = true
    w.node.state = 'ready'
    const port = createPublishPort(w.deps)
    port.options()
    w.router.answer({ state: 'none' })
    port.options()
    w.router.answer({ state: 'none' })
    expect(w.node.recycles).toBe(1)
    w.router.answer({ state: 'mapped', port: LISTEN })
    expect(w.node.recycles).toBe(2)
    expect(port.options()).toEqual(LISTENING)
  })

  it('leaves a node that already runs the way the router\'s answer asks, and a node that is off, alone', () => {
    const mapped = world()
    mapped.settings.held = true
    mapped.node.state = 'ready'
    const a = createPublishPort(mapped.deps)
    a.options()
    mapped.router.answer({ state: 'mapped', port: LISTEN })
    expect(mapped.node.recycles).toBe(0)
    const off = world()
    off.settings.held = true
    const b = createPublishPort(off.deps)
    b.options()
    off.router.answer({ state: 'none' })
    expect(off.node.recycles).toBe(0)
  })

  it('restarts nothing for an answer that comes when nothing is wanted, and forgets the answer with the session', async () => {
    const w = world()
    w.settings.held = true
    w.node.state = 'ready'
    const port = createPublishPort(w.deps)
    port.options()
    w.router.answer({ state: 'none' })
    expect(port.options()).toEqual(PUNCHING)
    w.settings.held = false
    port.changed()
    expect(port.options()).toEqual({})
    expect(port.via()).toBe('none')
    w.settings.held = true
    expect(port.options()).toEqual(LISTENING)
  })

  it('says a hole can be punched only when the build can and the node does not follow a tunnel', () => {
    const w = world()
    const port = createPublishPort(w.deps)
    expect(port.punchable()).toBe(true)
    w.settings.punches = false
    expect(port.punchable()).toBe(false)
    w.settings.punches = true
    w.settings.tunnel = true
    expect(port.punchable()).toBe(false)
  })

  it('forgets the answer when publishing stops, and listens until the router has answered again', async () => {
    const w = world()
    w.settings.held = true
    const port = createPublishPort(w.deps)
    port.options()
    w.router.answer({ state: 'none' })
    await port.stop()
    expect(port.options()).toEqual(LISTENING)
  })

  it('never starts a build that does not punch to punch, and never restarts it for the router\'s answer', () => {
    const w = world()
    w.settings.held = true
    w.settings.punches = false
    w.node.state = 'ready'
    const port = createPublishPort(w.deps)
    port.options()
    w.router.answer({ state: 'none' })
    expect(port.options()).toEqual(LISTENING)
    expect(port.via()).toBe('port')
    expect(w.node.recycles).toBe(0)
  })

  it('says it uses no port while the node follows a tunnel, which neither listens nor punches', () => {
    const w = world()
    w.settings.held = true
    w.settings.tunnel = true
    const port = createPublishPort(w.deps)
    port.options()
    w.router.answer({ state: 'off' })
    expect(port.via()).toBe('none')
  })

  it('stops punching when the node comes to follow a tunnel after the router said it maps none: the next start listens as a tunnel\'s node must, and says it uses no port', () => {
    const w = world()
    w.settings.held = true
    w.node.state = 'ready'
    const port = createPublishPort(w.deps)
    port.options()
    w.router.answer({ state: 'none' })
    expect(port.options()).toEqual(PUNCHING)
    expect(port.via()).toBe('punch')
    w.settings.tunnel = true
    expect(port.punchable()).toBe(false)
    expect(port.options()).toEqual(LISTENING)
    expect(port.via()).toBe('none')
  })

  it('gives no way to punch while Open a port is off or announcing is off, whatever the router once said', () => {
    const w = world()
    w.settings.held = true
    const port = createPublishPort(w.deps)
    port.options()
    w.router.answer({ state: 'none' })
    w.settings.open = false
    expect(port.options()).toEqual({})
    w.settings.open = true
    w.settings.announcing = false
    expect(port.options()).toEqual({})
  })

  it('ends the grace of a yes that came to nothing without a node that punches left running', async () => {
    const w = world()
    const port = createPublishPort(w.deps)
    const said = port.yes()
    await Promise.resolve()
    w.router.answer({ state: 'none' })
    await said
    expect(port.options()).toEqual(PUNCHING)
    w.node.state = 'ready'
    w.clock.advance(YES_GRACE_MS + 2)
    expect(w.node.recycles).toBe(1)
    expect(port.options()).toEqual({})
    expect(port.via()).toBe('none')
  })

  it('says the port was mapped, punched or neither, for the report', async () => {
    const w = world()
    const port = createPublishPort(w.deps)
    expect(port.via()).toBe('none')
    w.settings.held = true
    port.options()
    expect(port.via()).toBe('port')
    w.router.answer({ state: 'none' })
    port.options()
    expect(port.via()).toBe('punch')
  })
})
