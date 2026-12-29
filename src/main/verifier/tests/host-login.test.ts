// The verifier host is forked with `respondToAuthRequestsFromMainProcess`, so the proxy sign-in its own requests meet is raised in main, as the application's
// `login` event with no web contents, the request's details naming the process (`pid`) and the proxy's challenge. The arguments are the ones the probe
// measured in Electron 44. Main answers it for the host's process alone, and for the front the host's requests are pointed at alone.

import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import type { RouteChallengeSource } from '../../route/lookup-session.js'
import { createHostLogin } from '../host-login.js'
import type { ForkedHost } from '../host-login.js'

const HOST_PID = 4_242
const FRONT_PORT = 41_000
const source: RouteChallengeSource = (info) => info.isProxy && info.host === '127.0.0.1' && info.port === FRONT_PORT ? { username: 'orivon', password: 'front-secret' } : undefined
const info = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({ isProxy: true, scheme: 'basic', host: '127.0.0.1', port: FRONT_PORT, realm: 'orivon-route', ...overrides })
/** The details of a request: from the host's process when no pid is given, and from whatever `pid` is when one is, `undefined` included. */
const details = (...given: [] | [unknown]): Record<string, unknown> => ({ url: 'https://gateway.example/', pid: given.length === 0 ? HOST_PID : given[0], isRequestForNavigation: false, firstAuthAttempt: true, isMainFrame: false })

/** A process as `utilityProcess.fork` returns it: no pid until it spawns, none again once it has exited. */
function child (pid: number): ForkedHost & { spawn: () => void, exit: () => void } {
  const events = new EventEmitter()
  let current: number | undefined
  return {
    get pid () { return current },
    once: (event, listener) => events.once(event, listener),
    spawn: () => { current = pid; events.emit('spawn') },
    exit: () => { current = undefined; events.emit('exit') }
  }
}

function rig (): { login: ReturnType<typeof createHostLogin>, host: ReturnType<typeof child>, ask: (contents: unknown, details: unknown, info: unknown) => { handled: boolean, answer: ReturnType<typeof vi.fn> } } {
  const login = createHostLogin(source)
  const host = child(HOST_PID)
  login.forked(host)
  host.spawn()
  return { login, host, ask: (contents, given, asked) => { const answer = vi.fn(); return { handled: login.answer(contents, given, asked, answer), answer } } }
}

describe('a sign-in the verifier host\'s request meets', () => {
  it('is answered with the front\'s credentials when it comes from the host\'s process, with no web contents, and names the front\'s own port on this computer', () => {
    const { ask } = rig()
    const { handled, answer } = ask(null, details(), info())
    expect(handled).toBe(true)
    expect(answer).toHaveBeenCalledExactlyOnceWith('orivon', 'front-secret')
  })

  it('is cancelled, and still taken, when it names any other port, host or kind of challenge, so that no other listener answers it', () => {
    const { ask } = rig()
    for (const other of [info({ port: FRONT_PORT + 1 }), info({ host: 'proxy.example' }), info({ isProxy: false }), info({ host: '::1' })]) {
      const { handled, answer } = ask(null, details(), other)
      expect(handled).toBe(true)
      expect(answer).toHaveBeenCalledExactlyOnceWith()
    }
  })

  it('leaves a proxy it has nothing for to the other listeners while the host leaves by the system\'s settings, and never a server', () => {
    let system = true
    const login = createHostLogin(source, () => system)
    const host = child(HOST_PID)
    login.forked(host)
    host.spawn()
    const ask = (asked: unknown): { handled: boolean, answer: ReturnType<typeof vi.fn> } => { const answer = vi.fn(); return { handled: login.answer(null, details(), asked, answer), answer } }
    const proxy = ask(info({ host: 'proxy.example', port: 3128, realm: 'Accounts' }))
    expect(proxy.handled).toBe(false)
    expect(proxy.answer).not.toHaveBeenCalled()
    const server = ask(info({ isProxy: false, host: 'gateway.example' }))
    expect(server.handled).toBe(true)
    expect(server.answer).toHaveBeenCalledExactlyOnceWith()
    system = false
    const tunnelled = ask(info({ host: 'proxy.example' }))
    expect(tunnelled.handled).toBe(true)
    expect(tunnelled.answer).toHaveBeenCalledExactlyOnceWith()
  })

  it('is left to the other listeners when it comes from a page, or from a process that is not the host', () => {
    const { ask } = rig()
    const page = ask({ id: 7 }, details(), info())
    expect(page.handled).toBe(false)
    expect(page.answer).not.toHaveBeenCalled()
    for (const pid of [HOST_PID + 1, 0, undefined, '4242', null]) {
      const other = ask(null, details(pid), info())
      expect(other.handled, String(pid)).toBe(false)
      expect(other.answer).not.toHaveBeenCalled()
    }
  })

  it('is cancelled when the details or the challenge are not the shape Electron raises', () => {
    const { ask } = rig()
    for (const asked of [undefined, null, 'info', { isProxy: 'yes', host: '127.0.0.1', port: FRONT_PORT }, { isProxy: true, host: 1, port: FRONT_PORT }, { isProxy: true, host: '127.0.0.1', port: '41000' }]) {
      const { handled, answer } = ask(null, details(), asked)
      expect(handled).toBe(true)
      expect(answer).toHaveBeenCalledExactlyOnceWith()
    }
    for (const given of [undefined, null, 'details', {}, { pid: '4242' }]) expect(ask(null, given, info()).handled).toBe(false)
  })

  it('is the host\'s only from the moment its process has spawned until it exits, and again for the process that replaces it', () => {
    const login = createHostLogin(source)
    const first = child(HOST_PID)
    login.forked(first)
    const asked = (pid: number): boolean => login.answer(null, details(pid), info(), vi.fn())
    expect(asked(HOST_PID)).toBe(false)
    first.spawn()
    expect(asked(HOST_PID)).toBe(true)
    first.exit()
    expect(asked(HOST_PID)).toBe(false)
    const second = child(HOST_PID + 1)
    login.forked(second)
    second.spawn()
    expect(asked(HOST_PID)).toBe(false)
    expect(asked(HOST_PID + 1)).toBe(true)
  })

  it('takes the pid of a process that has spawned already when it is handed over', () => {
    const login = createHostLogin(source)
    const host = child(HOST_PID)
    host.spawn()
    login.forked(host)
    expect(login.answer(null, details(), info(), vi.fn())).toBe(true)
  })

  it('never hands the credentials to anything but the callback', () => {
    const seen: unknown[] = []
    const login = createHostLogin((asked) => { seen.push(asked); return source(asked) })
    const host = child(HOST_PID)
    login.forked(host)
    host.spawn()
    const callback = vi.fn()
    const args: unknown[] = [null, details(), info(), callback]
    login.answer(...args as Parameters<typeof login.answer>)
    expect(JSON.stringify(args.slice(0, 3))).not.toContain('front-secret')
    expect(seen).toHaveLength(1)
  })
})
