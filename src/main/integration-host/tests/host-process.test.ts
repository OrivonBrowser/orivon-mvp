import { describe, expect, it } from 'vitest'
import { HostSupervisor } from '../host-process.js'
import type { HostOpened } from '../host-process.js'
import { adapterRig } from './host-fakes.js'

const settle = async (): Promise<void> => { await new Promise<void>((resolve) => { setImmediate(resolve) }) }

describe('the host process adapter', () => {
  it('holds messages for a document that has no channel yet and sends them in order once it has one', async () => {
    const { adapter, port, host, open } = adapterRig()
    adapter.postMessage({ type: 'a' })
    adapter.postMessage({ type: 'b' })
    expect(port.sent).toEqual([])
    open()
    expect(await adapter.opened).toEqual({ ok: true })
    expect(host.delivered).toEqual(['port2'])
    expect(port.started).toBe(true)
    expect(port.sent).toEqual([{ type: 'a' }, { type: 'b' }])
    adapter.postMessage({ type: 'c' })
    expect(port.sent).toHaveLength(3)
    expect(adapter.port).toBe(port)
    expect(adapter.pid).toBe(1234)
  })

  it('drops the start message the supervisor greets every process with, because a document starts itself', async () => {
    const { adapter, port, open } = adapterRig()
    adapter.postMessage({ type: 'start', config: {} })
    open()
    await adapter.opened
    adapter.postMessage({ type: 'start', config: {} })
    expect(port.sent).toEqual([])
  })

  it('bounds what it holds for a document that never comes up', async () => {
    const { adapter, port, open } = adapterRig()
    for (let index = 0; index < 100; index += 1) adapter.postMessage({ type: 'x', index })
    open()
    await adapter.opened
    expect(port.sent).toHaveLength(64)
    expect(port.sent[0]).toEqual({ type: 'x', index: 36 })
  })

  it('drops a message that brings a port, and closes the port', async () => {
    const { adapter, port, open } = adapterRig()
    const heard: unknown[] = []
    adapter.on('message', (message) => { heard.push(message) })
    open()
    await adapter.opened
    const brought = { closes: 0, close () { brought.closes += 1 } }
    port.arrive({ type: 'ready', provides: [] }, [brought])
    port.arrive({ type: 'ready', provides: [] }, [])
    expect(heard).toEqual([{ type: 'ready', provides: [] }])
    expect(brought.closes).toBe(1)
  })

  it('hands what the document sends to its listeners and nothing after the exit', async () => {
    const { adapter, port, host, open } = adapterRig()
    const heard: unknown[] = []
    adapter.on('message', (message) => { heard.push(message) })
    open()
    await adapter.opened
    port.arrive({ type: 'ready' })
    host.gone(0)
    port.arrive({ type: 'late' })
    expect(heard).toEqual([{ type: 'ready' }])
  })

  it('reports exactly one exit, with the renderer\'s code, closes the view and the channel, and drops what comes after', async () => {
    const { adapter, port, host, open } = adapterRig()
    const exits: number[] = []
    adapter.on('exit', (code) => { exits.push(code) })
    open()
    await adapter.opened
    host.gone(9)
    host.gone(0)
    expect(exits).toEqual([9])
    expect(adapter.exited).toBe(true)
    expect(port.closed).toBe(true)
    expect(host.closes.count).toBe(1)
    expect(adapter.port).toBeUndefined()
    adapter.postMessage({ type: 'late' })
    expect(port.sent).toEqual([])
    expect(adapter.kill()).toBe(false)
  })

  it('closes the view on kill and reports the exit when the view is destroyed', async () => {
    const { adapter, host, open } = adapterRig()
    const exits: number[] = []
    adapter.on('exit', (code) => { exits.push(code) })
    open()
    await adapter.opened
    host.destroyOnClose = false
    expect(adapter.kill()).toBe(true)
    expect(host.closes.count).toBe(1)
    expect(exits).toEqual([])
    host.gone(0)
    expect(exits).toEqual([0])
    expect(adapter.kill()).toBe(false)
  })

  it('closes a host that opens after it was killed, and says it never opened', async () => {
    const { adapter, host, port, open } = adapterRig()
    const exits: number[] = []
    adapter.on('exit', (code) => { exits.push(code) })
    expect(adapter.kill()).toBe(true)
    open()
    expect(await adapter.opened).toEqual({ ok: false, reason: 'the host was stopped before it opened' })
    expect(host.delivered).toEqual([])
    expect(port.started).toBe(false)
    expect(host.closes.count).toBeGreaterThanOrEqual(1)
    expect(exits).toEqual([0])
  })

  it('exits with a failure, once, when the host cannot be opened', async () => {
    const { adapter, logs, fail } = adapterRig()
    const exits: number[] = []
    adapter.on('exit', (code) => { exits.push(code) })
    fail(new Error('the session could not be confined'))
    expect(await adapter.opened).toEqual({ ok: false, reason: 'the session could not be confined' })
    expect(exits).toEqual([1])
    expect(adapter.exited).toBe(true)
    expect(logs[0]).toContain('the session could not be confined')
  })

  it('says why it never opened to whatever hears its exit, and nothing for a host that did', async () => {
    const failed = adapterRig()
    const heard: Array<string | undefined> = []
    failed.adapter.on('exit', () => { heard.push(failed.adapter.openFailure) })
    expect(failed.adapter.openFailure).toBeUndefined()
    failed.fail(new Error('the session could not be confined'))
    await failed.adapter.opened
    expect(heard).toEqual(['the session could not be confined'])
    const up = adapterRig()
    up.open()
    await up.adapter.opened
    up.adapter.kill()
    expect(up.adapter.openFailure).toBeUndefined()
  })
})

describe('a host that is opened before its script has run', () => {
  const opening = () => {
    let settle: (up: HostOpened) => void = () => {}
    const rig = adapterRig(new Promise<HostOpened>((resolve) => { settle = resolve }))
    let opened: HostOpened | undefined
    void rig.adapter.opened.then((how) => { opened = how })
    return { ...rig, settle: (up: HostOpened) => { settle(up) }, read: () => opened }
  }

  it('is up when the script has run, and holds its channel before', async () => {
    const made = opening()
    made.adapter.postMessage({ type: 'a' })
    made.open()
    await settle()
    expect([made.read(), made.port.sent]).toEqual([undefined, [{ type: 'a' }]])
    made.settle({ ok: true })
    await settle()
    expect(made.read()).toEqual({ ok: true })
  })

  it('never opened when the script never ran, and says why to whatever hears its exit', async () => {
    const made = opening()
    const heard: unknown[] = []
    made.adapter.on('exit', (code) => { heard.push([code, made.adapter.openFailure]) })
    made.open()
    await settle()
    made.settle({ ok: false, reason: 'no script' })
    queueMicrotask(() => { made.host.gone(1) })
    await settle()
    expect([made.read(), heard]).toEqual([{ ok: false, reason: 'no script' }, [[1, 'no script']]])
  })

  it('is no failure when it was stopped before the script had run', async () => {
    const made = opening()
    made.open()
    await settle()
    made.adapter.kill()
    made.settle({ ok: false, reason: 'it was ended' })
    await settle()
    expect([made.read()?.ok, made.adapter.openFailure]).toEqual([false, undefined])
  })
})

describe('the host supervisor over the adapter', () => {
  it('starts one host, ends it for good on stop, and never starts it again', async () => {
    const rig = adapterRig()
    rig.open()
    const timers: Array<() => void> = []
    const downs: Array<[string, boolean]> = []
    const supervisor = new HostSupervisor({
      fork: () => rig.adapter,
      config: () => ({}),
      events: { down: (reason, restarting) => { downs.push([reason, restarting]) } },
      setTimer: (callback) => { timers.push(callback); return 0 }
    })
    supervisor.start()
    await rig.adapter.opened
    expect(supervisor.processInfo()?.pid).toBe(1234)
    supervisor.stop()
    await settle()
    expect(rig.adapter.exited).toBe(true)
    expect(supervisor.processInfo()).toBeUndefined()
    expect(downs).toEqual([['the integration host exited with code 0', false]])
    expect(timers).toEqual([])
    supervisor.start()
    expect(supervisor.processInfo()).toBeUndefined()
  })

  it('starts a host that crashed again on the backoff, and not before', async () => {
    const first = adapterRig()
    const second = adapterRig()
    first.open()
    second.open()
    const adapters = [first.adapter, second.adapter]
    const timers: Array<() => void> = []
    const supervisor = new HostSupervisor({
      fork: () => adapters.shift()!,
      config: () => ({}),
      events: { down: () => {} },
      setTimer: (callback) => { timers.push(callback); return 0 }
    })
    supervisor.start()
    await first.adapter.opened
    first.host.gone(139)
    expect(supervisor.restarting).toBe(true)
    supervisor.start()
    expect(adapters).toHaveLength(1)
    timers[0]?.()
    await second.adapter.opened
    expect(supervisor.processInfo()?.pid).toBe(1234)
  })
})
