import { describe, expect, it } from 'vitest'
import type { OrivonRouterPort, RouterMapping } from '../../../../contracts/index.js'
import { REASKS, routerMapper } from '../router-port.js'

/** A router the test answers in turn, and a timer it fires by hand. */
function rig (answers: Array<RouterMapping | Error>): { router: OrivonRouterPort, opened: number[], closed: number[], timers: Array<() => void>, deps: { setTimer: (callback: () => void) => unknown, clearTimer: (timer: unknown) => void } } {
  const opened: number[] = []
  const closed: number[] = []
  const timers: Array<() => void> = []
  const router: OrivonRouterPort = {
    open: async (port) => {
      opened.push(port)
      const next = answers.shift() ?? { state: 'searching' }
      if (next instanceof Error) throw next
      return next
    },
    close: async (port) => { closed.push(port) }
  }
  return { router, opened, closed, timers, deps: { setTimer: (callback) => { timers.push(callback); return callback }, clearTimer: (timer) => { const at = timers.indexOf(timer as () => void); if (at >= 0) timers.splice(at, 1) } } }
}

describe('the router as the publishing decision asks it', () => {
  it('asks for the port and tells what the router said, to those who listen', async () => {
    const r = rig([{ state: 'mapped', port: 51_000 }])
    const mapper = routerMapper({ router: r.router, ...r.deps })
    const seen: string[] = []
    mapper.onChange(() => { seen.push(mapper.state().state) })
    expect(await mapper.open(51_000)).toEqual({ state: 'mapped', port: 51_000 })
    expect(r.opened).toEqual([51_000])
    expect(mapper.state()).toEqual({ state: 'mapped', port: 51_000 })
    expect(seen).toEqual(['searching', 'mapped'])
  })

  it('answers off, and says nothing of the grant, when no grant covers the port', async () => {
    const lines: string[] = []
    const denied = Object.assign(new Error('denied'), { code: 'denied' })
    const mapper = routerMapper({ router: rig([denied]).router, log: (line) => lines.push(line) })
    expect(await mapper.open(51_000)).toEqual({ state: 'off' })
    expect(lines).toEqual(['[ipfs-node] the router was not asked for the port: no grant covers it'])
  })

  it('answers off when the host has no router', async () => {
    expect(await routerMapper({ router: undefined }).open(51_000)).toEqual({ state: 'off' })
  })

  it('asks again while the router has not answered, a bounded number of times, and takes a late answer', async () => {
    const r = rig([{ state: 'searching' }, { state: 'searching' }, { state: 'none' }])
    const mapper = routerMapper({ router: r.router, ...r.deps })
    expect(await mapper.open(51_000)).toEqual({ state: 'searching' })
    expect(r.timers).toHaveLength(1)
    r.timers.shift()?.()
    await new Promise((resolve) => setTimeout(resolve, 0))
    r.timers.shift()?.()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mapper.state()).toEqual({ state: 'none' })
    expect(r.timers).toHaveLength(0)
    expect(r.opened).toHaveLength(3)
    expect(REASKS).toBeGreaterThan(1)
  })

  it('lets go of the port at close, and drops an answer that comes after it', async () => {
    const r = rig([{ state: 'mapped', port: 51_000 }])
    const mapper = routerMapper({ router: r.router, ...r.deps })
    await mapper.open(51_000)
    await mapper.close()
    expect(r.closed).toEqual([51_000])
    expect(mapper.state()).toEqual({ state: 'off' })
    await mapper.close()
    expect(r.closed).toEqual([51_000])
  })
})

describe('the grant the person takes back, read by asking', () => {
  const denial = (): Error => Object.assign(new Error('denied'), { code: 'denied' })

  it('reads no port after a denied answer, until an ask is answered', async () => {
    const mapper = routerMapper({ router: rig([denial(), { state: 'none' }, denial(), { state: 'mapped', port: 51_000 }]).router, log: () => {} })
    expect(mapper.denied()).toBe(false)
    expect(await mapper.open(51_000)).toEqual({ state: 'off' })
    expect(mapper.denied()).toBe(true)
    // An answer of any state is an answered ask: the grant is held again.
    expect(await mapper.open(51_000)).toEqual({ state: 'none' })
    expect(mapper.denied()).toBe(false)
    expect(await mapper.check(51_000)).toEqual({ state: 'off' })
    expect(mapper.denied()).toBe(true)
    expect(await mapper.check(51_000)).toEqual({ state: 'mapped', port: 51_000 })
    expect(mapper.denied()).toBe(false)
  })

  it('does not call a router that failed in some other way, or a host with no router, a denial', async () => {
    const failed = routerMapper({ router: rig([new Error('the router is gone')]).router, log: () => {} })
    await failed.open(51_000)
    expect(failed.denied()).toBe(false)
    const none = routerMapper({ router: undefined })
    await none.open(51_000)
    expect(none.denied()).toBe(false)
  })

  it('asks a port it holds again with no searching between, and tells a listener nothing when the answer is the one it holds', async () => {
    const r = rig([{ state: 'mapped', port: 51_000 }, { state: 'mapped', port: 51_000 }])
    const mapper = routerMapper({ router: r.router, ...r.deps })
    await mapper.open(51_000)
    const seen: string[] = []
    mapper.onChange(() => { seen.push(mapper.state().state) })
    expect(await mapper.check(51_000)).toEqual({ state: 'mapped', port: 51_000 })
    expect(r.opened).toEqual([51_000, 51_000])
    expect(seen).toEqual([])
  })

  it('tells a listener the grant was taken back, once, as the port going off, and still lets go of the port at close', async () => {
    const r = rig([{ state: 'mapped', port: 51_000 }, denial()])
    const mapper = routerMapper({ router: r.router, ...r.deps, log: () => {} })
    await mapper.open(51_000)
    const seen: string[] = []
    mapper.onChange(() => { seen.push(mapper.state().state) })
    expect(await mapper.check(51_000)).toEqual({ state: 'off' })
    expect(seen).toEqual(['off'])
    expect(mapper.denied()).toBe(true)
    await mapper.close()
    expect(r.closed).toEqual([51_000])
  })

  it('lets no ask that was on its way when the grant went land after the check that read it: the denial stays, and the stale answer changes nothing', async () => {
    const waiting: Array<(answer: RouterMapping | Error) => void> = []
    const router: OrivonRouterPort = {
      open: async () => await new Promise<RouterMapping>((resolve, reject) => { waiting.push((answer) => { if (answer instanceof Error) reject(answer); else resolve(answer) }) }),
      close: async () => {}
    }
    const mapper = routerMapper({ router, log: () => {} })
    const stale = mapper.open(51_000)
    const checked = mapper.check(51_000)
    waiting[1]?.(denial())
    expect(await checked).toEqual({ state: 'off' })
    expect(mapper.denied()).toBe(true)
    waiting[0]?.({ state: 'mapped', port: 51_000 })
    expect(await stale).toEqual({ state: 'off' })
    expect(mapper.state()).toEqual({ state: 'off' })
    expect(mapper.denied()).toBe(true)
  })
})
