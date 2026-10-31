import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import type { HostProcess } from '../../../verifier/process-supervisor.js'
import { DecoderHostSupervisor, IDLE_AFTER_MS } from '../decoder-host-supervisor.js'

class FakeHost extends EventEmitter implements HostProcess {
  readonly sent: Array<{ type: string, id?: number }> = []
  killed = false
  postMessage (message: unknown): void { this.sent.push(message as { type: string, id?: number }) }
  kill (): boolean { this.killed = true; return true }
}

function harness (): { supervisor: DecoderHostSupervisor, hosts: FakeHost[], log: string[], timers: Array<{ ms: number, run: () => void }> } {
  const hosts: FakeHost[] = []
  const log: string[] = []
  const timers: Array<{ ms: number, run: () => void }> = []
  const supervisor = new DecoderHostSupervisor({
    fork: () => { const host = new FakeHost(); hosts.push(host); return host },
    config: () => ({}),
    events: { starting: () => log.push('starting'), idle: () => log.push('idle'), down: (reason) => log.push(`down ${reason}`) },
    setTimer: (run, ms) => { timers.push({ run, ms }) }
  })
  return { supervisor, hosts, log, timers }
}

const job = { module: new Uint8Array(1), export: 'decode', payload: new Uint8Array(1) }
const idleTimers = (timers: Array<{ ms: number, run: () => void }>): Array<{ ms: number, run: () => void }> => timers.filter((timer) => timer.ms === IDLE_AFTER_MS)

describe('DecoderHostSupervisor', () => {
  it('forks nothing until a decode asks, then forks once and sends the request', async () => {
    const { supervisor, hosts } = harness()
    expect(hosts).toHaveLength(0)
    const first = supervisor.request(job)
    const second = supervisor.request(job)
    await Promise.resolve()
    expect(hosts).toHaveLength(1)
    expect(hosts[0]?.sent.map((message) => message.type)).toEqual(['start', 'decode', 'decode'])
    hosts[0]?.emit('message', { type: 'result', id: 1, ok: true, lines: ['b'] })
    hosts[0]?.emit('message', { type: 'result', id: 0, ok: false, reason: 'timeout' })
    expect(await first).toEqual({ ok: false, reason: 'timeout' })
    expect(await second).toEqual({ ok: true, lines: ['b'] })
  })

  it('answers unavailable to what was waiting when the host dies, and restarts it on the backoff', async () => {
    const { supervisor, hosts, log, timers } = harness()
    const waiting = supervisor.request(job)
    await Promise.resolve()
    hosts[0]?.emit('exit', 1)
    expect(await waiting).toEqual({ ok: false, reason: 'unavailable' })
    expect(log).toEqual(['starting', 'down the decoder host exited with code 1'])
    expect(await supervisor.request(job)).toEqual({ ok: false, reason: 'unavailable' })
    const backoff = timers.filter((timer) => timer.ms === 1000)
    expect(backoff).toHaveLength(1)
    backoff[0]?.run()
    expect(hosts).toHaveLength(2)
  })

  it('drops a malformed message from the host', async () => {
    const { supervisor, hosts } = harness()
    const waiting = supervisor.request(job)
    await Promise.resolve()
    hosts[0]?.emit('message', { type: 'result', id: 0, ok: true, lines: [7] })
    hosts[0]?.emit('message', { type: 'result', id: 0, ok: false, reason: 'busy' })
    expect(await waiting).toEqual({ ok: false, reason: 'busy' })
  })

  it('kills a host that stays silent past the deadline, and answers unavailable', async () => {
    const { supervisor, hosts, timers } = harness()
    const waiting = supervisor.request(job)
    await Promise.resolve()
    const silence = timers.find((timer) => timer.ms > 250 && timer.ms < IDLE_AFTER_MS)
    silence?.run()
    expect(hosts[0]?.killed).toBe(true)
    hosts[0]?.emit('exit', null)
    expect(await waiting).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('sends the host to sleep when idle, and forks a fresh one for the next decode', async () => {
    const { supervisor, hosts, log, timers } = harness()
    const first = supervisor.request(job)
    await Promise.resolve()
    hosts[0]?.emit('message', { type: 'result', id: 0, ok: true, lines: ['a'] })
    await first
    const armed = idleTimers(timers)
    armed[0]?.run()
    expect(log).not.toContain('idle')
    armed.at(-1)?.run()
    expect(log).toContain('idle')
    expect(hosts[0]?.killed).toBe(true)
    hosts[0]?.emit('exit', 0)
    void supervisor.request(job)
    await Promise.resolve()
    expect(hosts).toHaveLength(2)
  })

  it('serves a decode that arrives while the idled-out host is still exiting', async () => {
    const { supervisor, hosts, timers } = harness()
    const first = supervisor.request(job)
    await Promise.resolve()
    hosts[0]?.emit('message', { type: 'result', id: 0, ok: true, lines: ['a'] })
    await first
    idleTimers(timers).at(-1)?.run()
    const next = supervisor.request(job)
    await Promise.resolve()
    expect(hosts).toHaveLength(1)
    hosts[0]?.emit('exit', 0)
    await new Promise((resolve) => setImmediate(resolve))
    expect(hosts).toHaveLength(2)
    hosts[1]?.emit('message', { type: 'result', id: 1, ok: true, lines: ['b'] })
    expect(await next).toEqual({ ok: true, lines: ['b'] })
  })

  it('gives a host that has not said ready more time before its silence counts', async () => {
    const { supervisor, hosts, timers } = harness()
    void supervisor.request(job)
    await Promise.resolve()
    const cold = timers.find((timer) => timer.ms > 2_250 && timer.ms < IDLE_AFTER_MS)
    expect(cold?.ms).toBeGreaterThan(5_000)
    hosts[0]?.emit('message', { type: 'ready' })
    void supervisor.request(job)
    await Promise.resolve()
    expect(timers.at(-1)?.ms).toBe(2_250)
  })

  it('does not sleep while a decode waits', async () => {
    const { supervisor, hosts, log, timers } = harness()
    void supervisor.request(job)
    await Promise.resolve()
    idleTimers(timers).at(-1)?.run()
    expect(log).not.toContain('idle')
    expect(hosts[0]?.killed).toBe(false)
  })

  it('answers unavailable once stopped', async () => {
    const { supervisor } = harness()
    supervisor.stop()
    expect(await supervisor.request(job)).toEqual({ ok: false, reason: 'unavailable' })
  })
})
