import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HostProcess } from '../../verifier/process-supervisor.js'
import { IDLE_LOCK_MS, REPLY_DEADLINE_MS, SignerSupervisor } from '../signer-supervisor.js'

class FakeHost extends EventEmitter implements HostProcess {
  readonly sent: Array<{ type: string, id?: number }> = []
  killed = false
  postMessage (message: unknown): void { this.sent.push(message as { type: string, id?: number }) }
  kill (): boolean { this.killed = true; return true }
}

type Timer = { ms: number, run: () => void }

function harness (): { supervisor: SignerSupervisor, hosts: FakeHost[], log: string[], timers: Timer[] } {
  const hosts: FakeHost[] = []
  const log: string[] = []
  const timers: Timer[] = []
  const supervisor = new SignerSupervisor({
    fork: () => { const host = new FakeHost(); hosts.push(host); return host },
    config: () => ({}),
    events: { starting: () => log.push('starting'), idle: () => log.push('idle'), down: (reason) => log.push(`down ${reason}`) },
    setTimer: (run, ms) => { timers.push({ run, ms }) }
  })
  return { supervisor, hosts, log, timers }
}

const job = { kind: 'get-key', scheme: 'secp256k1-ecdsa', path: 'm/0' } as const
const flush = async (): Promise<void> => { for (let i = 0; i < 6; i += 1) await Promise.resolve() }
const ready = async (host: FakeHost | undefined): Promise<void> => { host?.emit('message', { type: 'ready', sealed: true }); await flush() }
const deadlines = (timers: Timer[]): Timer[] => timers.filter((timer) => timer.ms === REPLY_DEADLINE_MS + 10_000 || timer.ms === REPLY_DEADLINE_MS)
const idles = (timers: Timer[]): Timer[] => timers.filter((timer) => timer.ms === IDLE_LOCK_MS)

afterEach(() => { vi.restoreAllMocks() })

describe('the signer supervisor', () => {
  it('forks nothing until something asks, then forks once, in the order start, unlock, request', async () => {
    const { supervisor, hosts, log } = harness()
    expect(hosts).toHaveLength(0)
    expect(log).toEqual([])
    const unlocked = supervisor.unlock('main', '00'.repeat(16))
    const key = supervisor.request('main', job)
    await flush()
    expect(hosts).toHaveLength(1)
    expect(log).toEqual(['starting'])
    expect(hosts[0]?.sent.map((message) => message.type)).toEqual(['start'])
    hosts[0]?.emit('message', { type: 'ready', sealed: true })
    await flush()
    expect(hosts[0]?.sent.map((message) => message.type)).toEqual(['start', 'unlock', 'request'])
    hosts[0]?.emit('message', { type: 'reply', id: 1, ok: true, result: { kind: 'get-key', publicKey: new Uint8Array(33) } })
    hosts[0]?.emit('message', { type: 'reply', id: 0, ok: true, result: { kind: 'unlock' } })
    expect(await unlocked).toEqual({ ok: true, result: { kind: 'unlock' } })
    expect(await key).toEqual({ ok: true, result: { kind: 'get-key', publicKey: new Uint8Array(33) } })
  })

  it('hands a refusal on with the signer\'s own word, and strips the message envelope', async () => {
    const { supervisor, hosts } = harness()
    const waiting = supervisor.request('main', job)
    await ready(hosts[0])
    hosts[0]?.emit('message', { type: 'reply', id: 0, ok: false, reason: 'failed', detail: 'bad-public-key' })
    expect(await waiting).toEqual({ ok: false, reason: 'failed', detail: 'bad-public-key' })
  })

  it('drops a malformed message and one with an unknown id, and logs the dropped one by its type alone', async () => {
    const { supervisor, hosts } = harness()
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const waiting = supervisor.request('main', job)
    await ready(hosts[0])
    hosts[0]?.emit('message', { type: 'reply', id: 0, ok: true, result: { kind: 'nip44', direction: 'decrypt', output: 'the plaintext as a string' } })
    hosts[0]?.emit('message', { type: 'reply', id: 99, ok: true, result: { kind: 'unlock' } })
    hosts[0]?.emit('message', { type: 'reply', id: 0, ok: false, reason: 'failed' })
    expect(await waiting).toEqual({ ok: false, reason: 'failed' })
    expect(JSON.stringify(error.mock.calls)).not.toContain('the plaintext')
    expect(error.mock.calls[0]).toEqual(['[account-signer] dropped a malformed message from the account signer:', 'reply'])
  })

  it('answers unavailable to what was waiting when the process dies, and a late reply from the old one resolves nothing', async () => {
    const { supervisor, hosts, log, timers } = harness()
    const waiting = supervisor.request('main', job)
    await ready(hosts[0])
    hosts[0]?.emit('exit', 1)
    expect(await waiting).toEqual({ ok: false, reason: 'unavailable' })
    expect(log).toEqual(['starting', 'down the account signer exited with code 1'])
    expect(await supervisor.request('main', job)).toEqual({ ok: false, reason: 'unavailable' })
    const backoff = timers.filter((timer) => timer.ms === 1000)
    expect(backoff).toHaveLength(1)
    backoff[0]?.run()
    expect(hosts).toHaveLength(2)

    const second = supervisor.request('main', job)
    await ready(hosts[1])
    expect(hosts[1]?.sent.at(-1)?.id).toBe(1)
    hosts[0]?.emit('message', { type: 'reply', id: 1, ok: true, result: { kind: 'unlock' } })
    hosts[1]?.emit('message', { type: 'reply', id: 1, ok: false, reason: 'locked' })
    expect(await second).toEqual({ ok: false, reason: 'locked' })
  })

  it('tells whoever listens each time a process is forked, so a restart reads as locked', async () => {
    const { supervisor, hosts, timers } = harness()
    const forks: string[] = []
    const stop = supervisor.onStarting(() => forks.push('forked'))
    void supervisor.request('main', job)
    await flush()
    hosts[0]?.emit('exit', 1)
    await flush()
    timers.find((timer) => timer.ms === 1000)?.run()
    expect(forks).toEqual(['forked', 'forked'])
    stop()
    hosts[1]?.emit('exit', 1)
    await flush()
    timers.filter((timer) => timer.ms === 2000)[0]?.run()
    expect(forks).toEqual(['forked', 'forked'])
  })

  it('ends a process that stays silent past the deadline and answers unavailable, naming the request by number and kind', async () => {
    const { supervisor, hosts, log, timers } = harness()
    const waiting = supervisor.request('main', { kind: 'nip44', direction: 'decrypt', path: 'm/0', peerPublicKey: new Uint8Array(32), payload: new TextEncoder().encode('the ciphertext') })
    await ready(hosts[0])
    const timer = deadlines(timers)[0]
    expect(timer?.ms).toBe(REPLY_DEADLINE_MS)
    timer?.run()
    expect(hosts[0]?.killed).toBe(true)
    hosts[0]?.emit('exit', null)
    expect(await waiting).toEqual({ ok: false, reason: 'unavailable' })
    expect(log.at(-1)).toBe('down the account signer stopped answering request 0 (nip44)')
  })

  it('gives a reply the same deadline whether or not it is the first, and ignores a deadline whose request was answered', async () => {
    const { supervisor, hosts, timers } = harness()
    const first = supervisor.request('main', job)
    await ready(hosts[0])
    hosts[0]?.emit('message', { type: 'reply', id: 0, ok: false, reason: 'locked' })
    await first
    const second = supervisor.request('main', job)
    await flush()
    expect(deadlines(timers).map((timer) => timer.ms)).toEqual([REPLY_DEADLINE_MS, REPLY_DEADLINE_MS])
    deadlines(timers)[0]?.run()
    expect(hosts[0]?.killed).toBe(false)
    hosts[0]?.emit('message', { type: 'reply', id: 1, ok: false, reason: 'locked' })
    await second
  })

  it('refuses to hold a seed for a process that reports it is not sealed', async () => {
    const { supervisor, hosts, log } = harness()
    const waiting = supervisor.unlock('main', '00'.repeat(16))
    await flush()
    expect(hosts[0]?.sent.map((message) => message.type)).toEqual(['start'])
    hosts[0]?.emit('message', { type: 'ready', sealed: false })
    await flush()
    expect(hosts[0]?.sent.map((message) => message.type)).not.toContain('unlock')
    expect(hosts[0]?.killed).toBe(true)
    hosts[0]?.emit('exit', null)
    expect(await waiting).toEqual({ ok: false, reason: 'unavailable' })
    expect(log.at(-1)).toBe('down the account signer started without its seal')
  })

  it('locks and exits after ten minutes with nothing pending, and forks a fresh process for the next request', async () => {
    const { supervisor, hosts, log, timers } = harness()
    const first = supervisor.request('main', job)
    await ready(hosts[0])
    hosts[0]?.emit('message', { type: 'reply', id: 0, ok: true, result: { kind: 'unlock' } })
    await first
    expect(idles(timers)).toHaveLength(2)
    idles(timers)[1]?.run()
    expect(hosts[0]?.sent.at(-1)).toEqual({ type: 'lock' })
    expect(hosts[0]?.killed).toBe(true)
    expect(log).toContain('idle')
    hosts[0]?.emit('exit', 0)
    expect(log.filter((line) => line.startsWith('down'))).toEqual([])

    const next = supervisor.request('main', job)
    await ready(hosts[1])
    expect(hosts).toHaveLength(2)
    expect(log.filter((line) => line === 'starting')).toHaveLength(2)
    hosts[1]?.emit('message', { type: 'reply', id: 1, ok: false, reason: 'locked' })
    await next
  })

  it('does not lock while a request is pending, and a request in flight cancels the timer of an earlier one', async () => {
    const { supervisor, hosts, timers } = harness()
    const first = supervisor.request('main', job)
    await ready(hosts[0])
    hosts[0]?.emit('message', { type: 'reply', id: 0, ok: false, reason: 'locked' })
    await first
    const stale = idles(timers)[1]
    const second = supervisor.request('main', job)
    await flush()
    stale?.run()
    expect(hosts[0]?.killed).toBe(false)
    hosts[0]?.emit('message', { type: 'reply', id: 1, ok: false, reason: 'locked' })
    await second
    expect(idles(timers)).toHaveLength(3)
    idles(timers)[2]?.run()
    expect(hosts[0]?.killed).toBe(true)
  })

  it('ends a process that never reports ready, without having sent it anything but its start', async () => {
    const { supervisor, hosts, log, timers } = harness()
    const waiting = supervisor.unlock('main', '00'.repeat(16))
    await flush()
    const boot = timers.find((timer) => timer.ms === 10_000)
    boot?.run()
    expect(hosts[0]?.killed).toBe(true)
    hosts[0]?.emit('exit', null)
    expect(await waiting).toEqual({ ok: false, reason: 'unavailable' })
    expect(hosts[0]?.sent.map((message) => message.type)).toEqual(['start'])
    expect(log.at(-1)).toBe('down the account signer did not report ready')
  })

  it('locks a process restarted after a crash when nothing asks for it, so it does not stay up empty', async () => {
    const { supervisor, hosts, timers } = harness()
    void supervisor.request('main', job)
    await ready(hosts[0])
    hosts[0]?.emit('exit', 1)
    await flush()
    timers.find((timer) => timer.ms === 1000)?.run()
    expect(hosts).toHaveLength(2)
    const idle = idles(timers).at(-1)
    idle?.run()
    expect(hosts[1]?.killed).toBe(true)
  })

  it('sends a lock and ends the process when the browser quits', async () => {
    const { supervisor, hosts } = harness()
    const waiting = supervisor.request('main', job)
    await flush()
    supervisor.stop()
    expect(hosts[0]?.sent.at(-1)).toEqual({ type: 'lock' })
    expect(hosts[0]?.killed).toBe(true)
    hosts[0]?.emit('exit', null)
    expect(await waiting).toEqual({ ok: false, reason: 'unavailable' })
    expect(await supervisor.request('main', job)).toEqual({ ok: false, reason: 'unavailable' })
    expect(hosts).toHaveLength(1)
  })
})
