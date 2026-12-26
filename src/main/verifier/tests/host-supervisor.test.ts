import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import type { HostConfig } from '../../../protocols/verifier-host/protocol.js'
import { HostIdleError, HostSupervisor } from '../host-supervisor.js'
import type { HostProcess, SupervisorEvents } from '../host-supervisor.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

/** A request and the one reply it accepts: the supervisor's matching of replies to requests does not depend on which kind is asked. */
const ASK = { kind: 'name-forget', host: 'x.eth' } as const
const ANSWER = { forgotten: 1 } as const

const CONFIG: HostConfig = { port: 1, ccipDirect: false, dnsOverHttps: [] }

class FakeHost extends EventEmitter implements HostProcess {
  readonly sent: unknown[] = []
  killed = false
  postMessage (message: unknown): void { this.sent.push(message) }
  kill (): boolean { this.killed = true; return true }
  answer (message: unknown): void { this.emit('message', message) }
  crash (code = 1): void { this.emit('exit', code) }
}

function harness (): { supervisor: HostSupervisor, hosts: FakeHost[], timers: Array<{ ms: number, run: () => void }>, log: string[], clock: { now: number }, startings: { count: number } } {
  const hosts: FakeHost[] = []
  const timers: Array<{ ms: number, run: () => void }> = []
  const log: string[] = []
  const startings = { count: 0 }
  const clock = { now: 0 }
  const events: SupervisorEvents = {
    listening: (f) => log.push(`listening ${f}`),
    down: (r) => log.push(`down ${r}`),
    nameScheme: (h, s) => log.push(`scheme ${h} ${s}`),
    idle: () => log.push('idle'),
    starting: () => { startings.count += 1 }
  }
  const supervisor = new HostSupervisor({
    fork: () => { const h = new FakeHost(); hosts.push(h); return h },
    config: () => CONFIG,
    events,
    setTimer: (run, ms) => { timers.push({ run, ms }) },
    now: () => clock.now
  })
  return { supervisor, hosts, timers, log, clock, startings }
}

describe('HostSupervisor', () => {
  it('forks the host once and hands it its config', () => {
    const { supervisor, hosts } = harness()
    supervisor.start()
    supervisor.start()
    expect(hosts).toHaveLength(1)
    expect(hosts[0]?.sent).toEqual([{ type: 'start', config: CONFIG }])
  })

  it('says the host is starting on the first start and on every restart, before the process is forked', () => {
    const hosts: FakeHost[] = []
    const timers: Array<() => void> = []
    const log: string[] = []
    const supervisor = new HostSupervisor({
      fork: () => { log.push('fork'); const h = new FakeHost(); hosts.push(h); return h },
      config: () => CONFIG,
      events: { starting: () => log.push('starting'), listening: () => {}, down: () => log.push('down'), nameScheme: () => {} },
      setTimer: (run) => { timers.push(run) }
    })
    supervisor.start()
    hosts[0]?.crash()
    timers[0]?.()
    expect(log).toEqual(['starting', 'fork', 'down', 'starting', 'fork'])
  })

  it('passes on what the host reports', () => {
    const { supervisor, hosts, log } = harness()
    supervisor.start()
    hosts[0]?.answer({ type: 'listening', fingerprint: 'sha256/x' })
    hosts[0]?.answer({ type: 'name-scheme', host: 'swarm.eth', scheme: 'bzz' })
    hosts[0]?.answer({ type: 'name-scheme', host: 'swarm.eth', scheme: 'web3' }) // a scheme an integration serves
    hosts[0]?.answer({ type: 'name-scheme', host: 'swarm.eth', scheme: 'https' }) // a source with no scheme: the name is its own https URL
    hosts[0]?.answer({ type: 'name-scheme', host: 'swarm.eth', scheme: '' }) // its records were not found: the name is shown bare
    hosts[0]?.answer({ type: 'name-scheme', host: 'swarm.eth', scheme: 'gopher' }) // the browser keeps it
    hosts[0]?.answer({ type: 'name-scheme', host: 'example.com', scheme: 'bzz' }) // not a .eth name
    hosts[0]?.answer({ type: 'failed', stage: 'listen', message: 'EADDRINUSE' })
    expect(log).toEqual(['listening sha256/x', 'scheme swarm.eth bzz', 'scheme swarm.eth web3', 'scheme swarm.eth https', 'scheme swarm.eth ', 'down the verifier host could not listen on its port: EADDRINUSE'])
  })

  it('tells the events when a resolution starts and stops waiting on a code, and drops a wait on another code', () => {
    const waits: string[] = []
    const hosts: FakeHost[] = []
    const supervisor = new HostSupervisor({
      fork: () => { const h = new FakeHost(); hosts.push(h); return h },
      config: () => CONFIG,
      events: { listening: () => {}, down: () => {}, nameScheme: () => {}, codeWait: (w) => waits.push(`${w.state} ${String(w.id)} ${w.code} ${w.onBehalfOf}`) }
    })
    supervisor.start()
    hosts[0]?.answer({ type: 'code-wait', id: 1, code: 'NAMES_0_1', onBehalfOf: 'load of bisq.eth', state: 'start' })
    hosts[0]?.answer({ type: 'code-wait', id: 2, code: 'IPFS_0_1', onBehalfOf: 'load of bisq.eth', state: 'start' })
    hosts[0]?.answer({ type: 'code-wait', id: 1, code: 'NAMES_0_1', onBehalfOf: 'load of bisq.eth', state: 'end' })
    expect(waits).toEqual(['start 1 NAMES_0_1 load of bisq.eth', 'end 1 NAMES_0_1 load of bisq.eth'])
  })

  it('posts what main says to the host only while one is running', () => {
    const hosts: FakeHost[] = []
    const supervisor = new HostSupervisor({
      fork: () => { const h = new FakeHost(); hosts.push(h); return h },
      config: () => CONFIG,
      events: { listening: () => {}, down: () => {}, nameScheme: () => {} }
    })
    expect(supervisor.send({ type: 'name-schemes', schemes: {} })).toBe(false)
    supervisor.start()
    expect(supervisor.send({ type: 'name-schemes', schemes: {} })).toBe(true)
    expect(hosts[0]?.sent.at(-1)).toEqual({ type: 'name-schemes', schemes: {} })
  })

  it('forks no host for a start that was queued behind one still leaving when the host is put to sleep again', () => {
    const { supervisor, hosts } = harness()
    supervisor.start()
    supervisor.idle()
    supervisor.start()
    supervisor.idle()
    hosts[0]?.crash(0)
    expect(hosts).toHaveLength(1)
    supervisor.start()
    expect(hosts).toHaveLength(2)
  })

  it('says a host that reported it cannot serve is down once, not again when it exits', () => {
    const { supervisor, hosts, log, timers } = harness()
    supervisor.start()
    hosts[0]?.answer({ type: 'failed', stage: 'start', message: 'out of memory' })
    hosts[0]?.crash(1)
    expect(log.filter((line) => line.startsWith('down'))).toEqual(['down the verifier host could not start: out of memory'])
    expect(timers).toHaveLength(1)
  })

  it('logs a handler that throws instead of letting it out of the message callback, where it would end the browser', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const hosts: FakeHost[] = []
    const supervisor = new HostSupervisor({
      fork: () => { const h = new FakeHost(); hosts.push(h); return h },
      config: () => CONFIG,
      events: { starting: () => {}, listening: () => {}, down: () => {}, idle: () => {}, nameScheme: () => { throw new Error('ENOSPC') } },
      setTimer: () => {},
      now: () => 0
    })
    supervisor.start()
    expect(() => { hosts[0]?.answer({ type: 'name-scheme', host: 'swarm.eth', scheme: 'bzz' }) }).not.toThrow()
    expect(errors).toHaveBeenCalledWith(expect.stringContaining('name-scheme'), expect.any(Error))
    errors.mockRestore()
  })

  it('drops a message that is not one of the shapes the host may ever post, instead of acting on it', () => {
    const { supervisor, hosts, log } = harness()
    supervisor.start()
    hosts[0]?.answer({ type: 'listening', fingerprint: 42 }) // wrong type for the field
    hosts[0]?.answer({ type: 'checkpoint', root: `0x${'ab'.repeat(32)}`, timestamp: 5 }) // the host runs no light client, so it posts no checkpoint
    hosts[0]?.answer({ type: 'status', status: { state: 'off' } })
    hosts[0]?.answer({ type: 'name-scheme', host: 'swarm.eth', scheme: 5 }) // wrong type for the field
    hosts[0]?.answer({ type: 'ipns-sequence', key: 'k51', sequence: '7' }) // a message the host no longer posts
    hosts[0]?.answer({ type: 'something-else' })
    hosts[0]?.answer('just a string')
    expect(log).toEqual([])
  })

  it('rejects a reply whose value is not the shape its own request kind promises', async () => {
    const { supervisor, hosts } = harness()
    supervisor.start()
    const reply = supervisor.request(ASK)
    const sent = hosts[0]?.sent[1] as { id: number }
    // 'name-forget' promises a count of what was forgotten, never a SiteProvenance -- this looks like one, but for the wrong request.
    hosts[0]?.answer({ type: 'reply', id: sent.id, ok: true, value: { host: 'x.eth', resolver: 'ens', root: { identity: `cid:${'bafy'}` }, pointers: [], ddoc: { status: 'met', refusals: [] }, mountedAt: 1 } })
    await expect(reply).rejects.toThrow(/name-forget.*not one/)
  })

  it('says which pointer a refused reply held, by its kind and record type and never its value', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { supervisor, hosts } = harness()
    supervisor.start()
    const refused = async (pointer: unknown): Promise<void> => {
      const reply = supervisor.request({ kind: 'provenance', host: 'a.eth', partition: 'https://a.eth' })
      const sent = hosts[0]?.sent.at(-1) as { id: number }
      const step = { step: 'contenthash', name: 'a.eth', pointer, provenance: { via: 'address' } }
      hosts[0]?.answer({ type: 'reply', id: sent.id, ok: true, value: { host: 'a.eth', resolver: 'ens', pointers: [step], ddoc: { status: 'met', refusals: [] }, mountedAt: 1 } })
      await expect(reply).rejects.toThrow(/not one/)
    }
    await refused({ kind: 'content', type: 'ipfs', identity: 'cid:not-a-real-identity' })
    await refused({ kind: 'key\n', type: 'x'.repeat(40), key: 'k' })
    expect(errors.mock.calls.map((call) => call[0])).toEqual([
      '[verifier] dropped a malformed provenance reply from the host: its pointer of kind content, record type ipfs is not one a record type reads',
      '[verifier] dropped a malformed provenance reply from the host: its pointer of kind unreadable, record type unreadable is not one a record type reads'
    ])
    errors.mockRestore()
  })

  it('says which field of a refused mount reply was malformed when it is the version, and never its value', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { supervisor, hosts } = harness()
    supervisor.start()
    const refused = async (version: unknown): Promise<void> => {
      const reply = supervisor.request({ kind: 'provenance', host: 'a.eth', partition: 'https://a.eth' })
      const sent = hosts[0]?.sent.at(-1) as { id: number }
      hosts[0]?.answer({ type: 'reply', id: sent.id, ok: true, value: { host: 'a.eth', resolver: 'ens', version, pointers: [], ddoc: { status: 'met', refusals: [] }, mountedAt: 1 } })
      await expect(reply).rejects.toThrow(/not one/)
    }
    await refused('has a space and a secret value')
    await refused(42)
    expect(errors.mock.calls.map((call) => call[0])).toEqual([
      '[verifier] dropped a malformed provenance reply from the host: its version is not short printable text',
      '[verifier] dropped a malformed provenance reply from the host: its version is not short printable text'
    ])
    expect(JSON.stringify(errors.mock.calls)).not.toMatch(/secret|42/)
    errors.mockRestore()
  })

  it('names no field of a refused reply of a kind that carries no version, even when it holds a stray version key', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { supervisor, hosts } = harness()
    supervisor.start()
    const reply = supervisor.request(ASK)
    const sent = hosts[0]?.sent[1] as { id: number }
    // 'name-forget' promises a count; the reply is dropped for that, and its `version` key (not text) is no reason it gave.
    hosts[0]?.answer({ type: 'reply', id: sent.id, ok: true, value: { forgotten: 'many', version: 42 } })
    await expect(reply).rejects.toThrow(/name-forget.*not one/)
    expect(errors.mock.calls.map((call) => call[0])).toEqual(['[verifier] dropped a malformed name-forget reply from the host'])
    errors.mockRestore()
  })

  it('matches replies to requests', async () => {
    const { supervisor, hosts } = harness()
    supervisor.start()
    const reply = supervisor.request(ASK)
    const sent = hosts[0]?.sent[1] as { id: number }
    hosts[0]?.answer({ type: 'reply', id: sent.id, ok: true, value: ANSWER })
    expect(await reply).toEqual(ANSWER)
  })

  it('rejects a request the host never answers, when its deadline passes', async () => {
    const { supervisor, timers } = harness()
    supervisor.start()
    const reply = supervisor.request(ASK, 100)
    timers.find((t) => t.ms === 100)?.run()
    await expect(reply).rejects.toThrow(/did not answer name-forget within 100 ms/)
  })

  describe('a request nobody waits for any more', () => {
    const cancelsSent = (host: FakeHost | undefined): unknown[] => (host?.sent ?? []).filter((message) => (message as { type?: string }).type === 'cancel')

    it('tells the host to stop it when its caller gives up, and stays open until the host says the work has ended', async () => {
      const { supervisor, hosts } = harness()
      supervisor.start()
      const left = new AbortController()
      const reply = supervisor.request(ASK, 60_000, left.signal)
      const settled = vi.fn()
      reply.then(settled, settled)
      const sent = hosts[0]?.sent[1] as { id: number }
      expect(cancelsSent(hosts[0])).toEqual([])
      left.abort()
      expect(cancelsSent(hosts[0])).toEqual([{ type: 'cancel', id: sent.id }])
      await Promise.resolve()
      expect(settled).not.toHaveBeenCalled()
      hosts[0]?.answer({ type: 'reply', id: sent.id, ok: false, message: 'the request was cancelled' })
      await expect(reply).rejects.toThrow('the request was cancelled')
    })

    it('tells the host once, however many times the caller gives up and the deadline passes', async () => {
      const { supervisor, hosts, timers } = harness()
      supervisor.start()
      const left = new AbortController()
      const reply = supervisor.request(ASK, 100, left.signal)
      left.abort()
      timers.find((t) => t.ms === 100)?.run()
      await expect(reply).rejects.toThrow(/did not answer/)
      expect(cancelsSent(hosts[0])).toHaveLength(1)
    })

    it('sends nothing for a caller that had already given up before the request was made', async () => {
      const { supervisor, hosts } = harness()
      supervisor.start()
      const left = new AbortController()
      left.abort()
      await expect(supervisor.request(ASK, 60_000, left.signal)).rejects.toThrow()
      expect(hosts[0]?.sent).toEqual([{ type: 'start', config: CONFIG }])
    })

    it('tells the host to stop a request whose deadline passed, and drops the reply that comes after', async () => {
      const { supervisor, hosts, timers } = harness()
      supervisor.start()
      const reply = supervisor.request(ASK, 100)
      const sent = hosts[0]?.sent[1] as { id: number }
      timers.find((t) => t.ms === 100)?.run()
      await expect(reply).rejects.toThrow(/did not answer/)
      expect(cancelsSent(hosts[0])).toEqual([{ type: 'cancel', id: sent.id }])
      expect(() => { hosts[0]?.answer({ type: 'reply', id: sent.id, ok: true, value: ANSWER }) }).not.toThrow()
    })

    it('sends no cancel for a caller that gives up after the answer', async () => {
      const { supervisor, hosts } = harness()
      supervisor.start()
      const left = new AbortController()
      const reply = supervisor.request(ASK, 60_000, left.signal)
      const sent = hosts[0]?.sent[1] as { id: number }
      hosts[0]?.answer({ type: 'reply', id: sent.id, ok: true, value: ANSWER })
      expect(await reply).toEqual(ANSWER)
      left.abort()
      expect(cancelsSent(hosts[0])).toEqual([])
    })

    it('sends nothing to a host that exited before the caller gave up', async () => {
      const { supervisor, hosts } = harness()
      supervisor.start()
      const left = new AbortController()
      const reply = supervisor.request(ASK, 60_000, left.signal)
      hosts[0]?.crash(9)
      await expect(reply).rejects.toThrow(/exited with code 9/)
      left.abort()
      expect(cancelsSent(hosts[0])).toEqual([])
    })
  })

  it('rejects a request while the host is down, and every pending one when it exits', async () => {
    const { supervisor, hosts } = harness()
    await expect(supervisor.request(ASK)).rejects.toThrow(/not running/)
    supervisor.start()
    const reply = supervisor.request({ kind: 'provenance', host: 'a.eth', partition: 'https://a.eth' })
    hosts[0]?.crash(9)
    await expect(reply).rejects.toThrow(/exited with code 9/)
  })

  it('rejects a request in flight with the typed idle error when the host is put to sleep, and with a plain one when it exits', async () => {
    const { supervisor, hosts } = harness()
    supervisor.start()
    const slept = supervisor.request(ASK)
    supervisor.idle()
    const idled = await slept.then(() => undefined, (error: unknown) => error)
    expect(idled).toBeInstanceOf(HostIdleError)
    expect((idled as HostIdleError).message).toBe('the verifier host is idle')
    expect((idled as HostIdleError).forgetting).toBe(false)
    supervisor.start()
    hosts[0]?.crash(0)
    const crashed = supervisor.request(ASK)
    hosts[1]?.crash(9)
    const failed = await crashed.then(() => undefined, (error: unknown) => error)
    expect(failed).not.toBeInstanceOf(HostIdleError)
    expect((failed as Error).message).toMatch(/exited with code 9/)
  })

  it('says a sleep the person asked for to clear what the host held as one, so no read starts the host again to answer', async () => {
    const { supervisor } = harness()
    supervisor.start()
    const reply = supervisor.request(ASK)
    supervisor.idle({ forgetting: true })
    const error = await reply.then(() => undefined, (e: unknown) => e)
    expect(error).toBeInstanceOf(HostIdleError)
    expect((error as HostIdleError).forgetting).toBe(true)
    await expect(supervisor.request(ASK)).rejects.toMatchObject({ name: 'HostIdleError', forgetting: true })
  })

  it('answers a request that finds the host asleep, between the caller\'s wait for it and the send, as the sleep it is, until the host is forked again', async () => {
    const { supervisor, hosts } = harness()
    await expect(supervisor.request(ASK)).rejects.not.toBeInstanceOf(HostIdleError)
    supervisor.start()
    supervisor.idle()
    const asleep = await supervisor.request(ASK).then(() => undefined, (e: unknown) => e)
    expect(asleep).toBeInstanceOf(HostIdleError)
    expect((asleep as HostIdleError).message).toMatch(/not running/)
    hosts[0]?.crash(0)
    supervisor.start()
    const reply = supervisor.request(ASK)
    const sent = hosts[1]?.sent[1] as { id: number }
    hosts[1]?.answer({ type: 'reply', id: sent.id, ok: true, value: ANSWER })
    expect(await reply).toEqual(ANSWER)
    hosts[1]?.crash(3)
    await expect(supervisor.request(ASK)).rejects.not.toBeInstanceOf(HostIdleError)
  })

  it('restarts after a crash, backing off, and resets the backoff after a stable run', () => {
    const { supervisor, hosts, timers, log, clock } = harness()
    supervisor.start()
    hosts[0]?.crash()
    expect(log).toContain('down the verifier host exited with code 1')
    expect(timers.at(-1)?.ms).toBe(1000)
    timers.at(-1)?.run()
    expect(hosts).toHaveLength(2)
    hosts[1]?.crash()
    expect(timers.at(-1)?.ms).toBe(2000)
    timers.at(-1)?.run()
    clock.now = 120_000
    hosts[2]?.crash()
    expect(timers.at(-1)?.ms).toBe(1000)
  })

  it('kills a host that could not serve, keeps its reason, and restarts it', () => {
    const { supervisor, hosts, timers, log } = harness()
    supervisor.start()
    hosts[0]?.answer({ type: 'failed', stage: 'listen', message: 'EADDRINUSE' })
    expect(hosts[0]?.killed).toBe(true)
    hosts[0]?.crash(0)
    expect(log.at(-1)).toBe('down the verifier host could not listen on its port: EADDRINUSE')
    timers.at(-1)?.run()
    expect(hosts).toHaveLength(2)
  })

  it('leaves a crashed host to its backoff: a start() while the restart waits forks nothing', () => {
    const { supervisor, hosts, timers } = harness()
    supervisor.start()
    hosts[0]?.crash()
    expect(timers).toHaveLength(1)
    supervisor.start()
    supervisor.start()
    expect(hosts).toHaveLength(1)
    timers[0]?.run()
    expect(hosts).toHaveLength(2)
  })

  it('does not restart once stopped', () => {
    const { supervisor, hosts, timers } = harness()
    supervisor.start()
    supervisor.stop()
    expect(hosts[0]?.killed).toBe(true)
    hosts[0]?.crash()
    expect(timers).toHaveLength(0)
  })

  it('an async config posts once it resolves, and request() waits for it rather than racing ahead', async () => {
    const hosts: FakeHost[] = []
    let resolveConfig!: (config: HostConfig) => void
    const supervisor = new HostSupervisor({
      fork: () => { const h = new FakeHost(); hosts.push(h); return h },
      config: async () => await new Promise<HostConfig>((resolve) => { resolveConfig = resolve }),
      events: { listening: () => {}, down: () => {}, nameScheme: () => {} }
    })
    supervisor.start()
    expect(hosts[0]?.sent).toEqual([]) // nothing posted yet -- the config hasn't resolved
    const reply = supervisor.request(ASK)
    resolveConfig(CONFIG)
    // A few microtask turns: the config promise resolving, its own async
    // wrapper unwrapping that, and this class's .then() running in turn.
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(hosts[0]?.sent).toEqual([{ type: 'start', config: CONFIG }, { type: 'request', id: expect.any(Number), request: ASK }])
    const sent = hosts[0]?.sent[1] as { id: number }
    hosts[0]?.answer({ type: 'reply', id: sent.id, ok: true, value: ANSWER })
    expect(await reply).toEqual(ANSWER)
  })

  it('an async config that rejects kills the host without posting start, then restarts it once it exits', async () => {
    const hosts: FakeHost[] = []
    const log: string[] = []
    const timers: Array<{ ms: number, run: () => void }> = []
    let rejectOnce = true
    const supervisor = new HostSupervisor({
      fork: () => { const h = new FakeHost(); hosts.push(h); return h },
      config: async () => {
        if (!rejectOnce) return CONFIG
        rejectOnce = false
        throw new Error('the verifier store is corrupt')
      },
      events: { listening: () => {}, down: (r) => log.push(r), nameScheme: () => {} },
      setTimer: (run, ms) => { timers.push({ run, ms }) }
    })
    supervisor.start()
    const pending = supervisor.request(ASK, 60_000)
    await Promise.resolve()
    await Promise.resolve()
    expect(hosts[0]?.sent.filter((m) => (m as { type: string }).type === 'start')).toEqual([])
    expect(hosts[0]?.killed).toBe(true)
    expect(log.at(-1)).toMatch(/could not be prepared.*the verifier store is corrupt/)

    hosts[0]?.crash(0) // what kill() leads to
    await expect(pending).rejects.toThrow(/could not be prepared/)
    expect(timers.filter((t) => t.ms === 1_000)).toHaveLength(1) // the backoff restart
    timers.find((t) => t.ms === 1_000)?.run()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(hosts).toHaveLength(2)
    expect(hosts[1]?.sent).toEqual([{ type: 'start', config: CONFIG }])
    hosts[1]?.crash(3)
    expect(log.at(-1)).toBe('the verifier host exited with code 3') // the first host's failure did not stick
  })

  describe('idle', () => {
    it('kills the host without calling it down, rejects what is pending, and does not restart', async () => {
      const { supervisor, hosts, timers, log } = harness()
      supervisor.start()
      const reply = supervisor.request(ASK)
      supervisor.idle()
      expect(hosts[0]?.killed).toBe(true)
      expect(log).toContain('idle')
      hosts[0]?.crash(0)
      await expect(reply).rejects.toThrow(/idle/)
      expect(log.some((line) => line.startsWith('down'))).toBe(false)
      expect(timers.filter((t) => t.ms === 1000)).toHaveLength(0)
      await expect(supervisor.request(ASK)).rejects.toThrow(/not running/)
    })

    it('lets a later start fork a fresh host, and says it is starting', () => {
      const { supervisor, hosts, startings } = harness()
      supervisor.start()
      supervisor.idle()
      hosts[0]?.crash(0)
      startings.count = 0
      supervisor.start()
      expect(hosts).toHaveLength(2)
      expect(startings.count).toBe(1)
      expect(hosts[1]?.sent).toEqual([{ type: 'start', config: CONFIG }])
    })

    it('forks the fresh host only once the old one has exited, so they never share the port', () => {
      const { supervisor, hosts } = harness()
      supervisor.start()
      supervisor.idle()
      supervisor.start()
      expect(hosts).toHaveLength(1)
      hosts[0]?.crash(0)
      expect(hosts).toHaveLength(2)
    })

    it('ignores what the old host still says after it was put to sleep', () => {
      const { supervisor, hosts, log } = harness()
      supervisor.start()
      supervisor.idle()
      log.length = 0
      hosts[0]?.answer({ type: 'listening', fingerprint: 'sha256/old=' })
      expect(log).toEqual([])
    })

    it('does not count as a crash: the next crash backs off from the start', () => {
      const { supervisor, hosts, timers } = harness()
      supervisor.start()
      hosts[0]?.crash()
      timers.at(-1)?.run()
      hosts[1]?.crash()
      expect(timers.at(-1)?.ms).toBe(2000)
      timers.at(-1)?.run()
      supervisor.idle()
      hosts[2]?.crash(0)
      supervisor.start()
      hosts[3]?.crash()
      expect(timers.at(-1)?.ms).toBe(1000)
    })

    it('cancels a restart that was waiting out its backoff', () => {
      const { supervisor, hosts, timers, log } = harness()
      supervisor.start()
      hosts[0]?.crash()
      supervisor.idle()
      expect(log).toContain('idle')
      timers.at(-1)?.run()
      expect(hosts).toHaveLength(1)
    })

    it('does nothing when the host was never started, and never undoes stop', () => {
      const { supervisor, hosts, log } = harness()
      supervisor.idle()
      expect(log).toEqual([])
      supervisor.start()
      supervisor.stop()
      supervisor.idle()
      hosts[0]?.crash()
      supervisor.start()
      expect(hosts).toHaveLength(1)
    })

    it('a config that was still being prepared posts nothing to the host that was put to sleep', async () => {
      const hosts: FakeHost[] = []
      let resolveConfig!: (config: HostConfig) => void
      const supervisor = new HostSupervisor({
        fork: () => { const h = new FakeHost(); hosts.push(h); return h },
        config: async () => await new Promise<HostConfig>((resolve) => { resolveConfig = resolve }),
        events: { listening: () => {}, down: () => {}, nameScheme: () => {} }
      })
      supervisor.start()
      supervisor.idle()
      resolveConfig(CONFIG)
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
      expect(hosts[0]?.sent).toEqual([])
    })
  })
})

describe('HostSupervisor, for the requests the host hands the shell', () => {
  function relaying (): { supervisor: HostSupervisor, hosts: FakeHost[], heard: unknown[], abandoned: { count: number } } {
    const hosts: FakeHost[] = []
    const heard: unknown[] = []
    const abandoned = { count: 0 }
    const supervisor = new HostSupervisor({
      fork: () => { const h = new FakeHost(); hosts.push(h); return h },
      config: () => CONFIG,
      events: { listening: () => {}, down: () => {}, nameScheme: () => {}, relay: (message) => heard.push(message), abandoned: () => { abandoned.count += 1 } }
    })
    return { supervisor, hosts, heard, abandoned }
  }

  it('passes on a request, an abort and an acknowledgement, and drops one that is malformed', () => {
    const { supervisor, hosts, heard } = relaying()
    supervisor.start()
    const request = { type: 'relay-request', id: 1, method: 'GET', url: 'https://kept.example/app.js', headers: [['range', 'bytes=0-1']] }
    hosts[0]?.answer(request)
    hosts[0]?.answer({ type: 'relay-wrote', id: 1, bytes: 10 })
    hosts[0]?.answer({ type: 'relay-abort', id: 1 })
    hosts[0]?.answer({ type: 'relay-request', id: 'one', method: 'GET', url: 'https://kept.example/', headers: [] })
    expect(heard).toEqual([request, { type: 'relay-wrote', id: 1, bytes: 10 }, { type: 'relay-abort', id: 1 }])
  })

  it('says the requests it passed on are waiting for nothing when the host exits, and when it is put to sleep', () => {
    const { supervisor, hosts, abandoned } = relaying()
    supervisor.start()
    hosts[0]?.crash(1)
    expect(abandoned.count).toBe(1)
    supervisor.stop()
    const second = relaying()
    second.supervisor.start()
    second.supervisor.idle()
    expect(second.abandoned.count).toBe(1)
  })

  it('posts the shell\'s answers and the set of hosts it serves to the running host, and to no host when none runs', () => {
    const { supervisor, hosts } = relaying()
    expect(supervisor.send({ type: 'relay-end', id: 1 })).toBe(false)
    supervisor.start()
    expect(supervisor.send({ type: 'shell-serves', origins: ['https://kept.example'] })).toBe(true)
    expect(hosts[0]?.sent.at(-1)).toEqual({ type: 'shell-serves', origins: ['https://kept.example'] })
  })
})

describe('HostSupervisor, for the questions the host asks about the addresses of a name', () => {
  it('passes on a question with its number and name, and drops a malformed one', () => {
    const hosts: FakeHost[] = []
    const heard: Array<[number, string]> = []
    const supervisor = new HostSupervisor({
      fork: () => { const h = new FakeHost(); hosts.push(h); return h },
      config: () => CONFIG,
      events: { listening: () => {}, down: () => {}, nameScheme: () => {}, addressLookup: (id, host) => heard.push([id, host]) }
    })
    supervisor.start()
    hosts[0]?.answer({ type: 'address-lookup', id: 1, host: 'gateway.example' })
    hosts[0]?.answer({ type: 'address-lookup', id: 'one', host: 'gateway.example' })
    hosts[0]?.answer({ type: 'address-lookup', id: 2 })
    expect(heard).toEqual([[1, 'gateway.example']])
  })

  it('passes on a question about a reader\'s word with its number and row, and drops a malformed one', () => {
    const hosts: FakeHost[] = []
    const heard: Array<[number, string]> = []
    const supervisor = new HostSupervisor({
      fork: () => { const h = new FakeHost(); hosts.push(h); return h },
      config: () => CONFIG,
      events: { listening: () => {}, down: () => {}, nameScheme: () => {}, readerWord: (id, row) => heard.push([id, row]) }
    })
    supervisor.start()
    hosts[0]?.answer({ type: 'reader-word', id: 1, row: 'https://reader.example#ipfs@ipfs' })
    hosts[0]?.answer({ type: 'reader-word', id: 'one', row: 'https://reader.example#ipfs@ipfs' })
    hosts[0]?.answer({ type: 'reader-word', id: 2 })
    expect(heard).toEqual([[1, 'https://reader.example#ipfs@ipfs']])
  })
})

describe('HostSupervisor: a host told to leave before it has spawned', () => {
  /** Electron's: `kill()` does nothing and answers false until the process has a pid. */
  const unspawned = (host: FakeHost): { spawn: () => void } => {
    let spawned = false
    host.kill = () => { if (spawned) host.killed = true; return spawned }
    return { spawn: () => { spawned = true; host.emit('spawn') } }
  }

  it('is killed when it spawns after sleeping, so a later start forks a fresh one', () => {
    const { supervisor, hosts } = harness()
    supervisor.start()
    const first = hosts[0] as FakeHost
    const process = unspawned(first)
    supervisor.idle()
    supervisor.start()
    process.spawn()
    expect(first.killed).toBe(true)
    first.crash(0)
    expect(hosts).toHaveLength(2)
  })

  it('is killed when it spawns after it said it cannot serve, and restarts on its exit', () => {
    const { supervisor, hosts, timers } = harness()
    supervisor.start()
    const first = hosts[0] as FakeHost
    const process = unspawned(first)
    first.answer({ type: 'failed', stage: 'start', message: 'no' })
    process.spawn()
    expect(first.killed).toBe(true)
    first.crash(0)
    expect(timers).toHaveLength(1)
  })
})
