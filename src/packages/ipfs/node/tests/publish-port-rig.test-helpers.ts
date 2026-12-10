// What the publish port's tests share: a router the test answers by hand, a node that counts what it is asked, and a clock the test advances.

import type { MappingState } from '../../../../protocols/ipfs-node/reach.js'
import type { PortMapper } from '../../../../main/network/port-mapper.js'
import type { PublishPortDeps } from '../publish-port.js'
import { PUNCH_PORTS, createPunchPort } from '../punch-port.js'

export const LISTEN = 49_152 + 8000
export const PUNCH = 52_000

/** A router the test answers by hand: `open` resolves when the test says what the router did (`answer`, or `refuse` when the grant is not held), and `check` is answered at once as `checkWith` says, or as the router stands. */
function router (): { mapper: PortMapper, opened: number[], checked: number[], answer: (state: MappingState) => void, refuse: () => void, checkWith: { reply: MappingState | 'denied' | undefined }, listeners: Set<() => void>, current: () => MappingState } {
  let current: MappingState = { state: 'off' }
  let denied = false
  let settle: ((state: MappingState) => void) | undefined
  const opened: number[] = []
  const checked: number[] = []
  const checkWith: { reply: MappingState | 'denied' | undefined } = { reply: undefined }
  const listeners = new Set<() => void>()
  const set = (state: MappingState): void => { current = state; for (const listener of [...listeners]) listener() }
  const mapper: PortMapper = {
    open: async (port) => {
      opened.push(port)
      set({ state: 'searching' })
      return await new Promise<MappingState>((resolve) => { settle = resolve })
    },
    check: async (port) => {
      checked.push(port)
      if (checkWith.reply === 'denied') { denied = true; set({ state: 'off' }) } else { denied = false; if (checkWith.reply !== undefined) set(checkWith.reply) }
      return current
    },
    denied: () => denied,
    close: async () => { set({ state: 'off' }) },
    state: () => current,
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  }
  return {
    mapper,
    opened,
    checked,
    checkWith,
    listeners,
    current: () => current,
    answer: (state) => { denied = false; set(state); settle?.(state); settle = undefined },
    refuse: () => { denied = true; set({ state: 'off' }); settle?.(current); settle = undefined }
  }
}

export function world (over: Partial<PublishPortDeps> = {}): { deps: PublishPortDeps, router: ReturnType<typeof router>, settings: { open: boolean, announcing: boolean, held: boolean, tunnel: boolean, punches: boolean }, node: { state: string, restarts: number, ensures: number, recycles: number }, clock: { now: number, timers: Array<{ at: number, run: () => void }>, advance: (ms: number) => void } } {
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
    punch: createPunchPort({ binds: () => true, random: () => (PUNCH - 49_152) / PUNCH_PORTS }),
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

export const LISTENING = { publishPort: String(LISTEN), punchPort: String(PUNCH) }
export const PUNCHING = { ...LISTENING, publishPunch: '1' }
