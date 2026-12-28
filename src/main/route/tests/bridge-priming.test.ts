// The bridge's sign-in given to a session: one request to the priming host in that session, whose challenge is answered like a tab's, made after the
// session's setting was sent and before requests of main's own are let through; counted as done or failed; and made again whenever the setting is.

import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import type { Net, Session } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { BRIDGE_PRIMING_HOST } from '../bridge/bridge-opener.js'
import { createBridgePriming } from '../bridge-priming.js'
import { createPrimingGate } from '../priming-gate.js'
import type { SystemProxyConfig } from '../system-follow.js'

interface FakeRequest extends EventEmitter { end: () => void, abort: () => void, setHeader: (name: string, value: string) => void, write: (chunk: Buffer) => void }

function fakeNet (act: (request: FakeRequest) => void) {
  const made: Array<Record<string, unknown>> = []
  const net = {
    request: (given: Record<string, unknown>) => {
      made.push(given)
      const request = new EventEmitter() as FakeRequest
      request.setHeader = () => {}
      request.write = () => {}
      request.end = () => { queueMicrotask(() => { act(request) }) }
      request.abort = () => { request.emit('error', new Error('aborted')) }
      return request
    }
  } as unknown as Pick<Net, 'request'>
  return { net, made }
}

function answered (status: number) {
  const stream = Readable.from([Buffer.from('refused')]) as Readable & { statusCode: number, headers: Record<string, string> }
  stream.statusCode = status
  stream.headers = {}
  return stream
}

const SESSION = { name: 'a tab\'s' } as unknown as Session
const BRIDGE: SystemProxyConfig = { mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:4040', proxyBypassRules: '<-loopback>' }
const OTHER: SystemProxyConfig = { mode: 'system' }

/** A gate that only records when the session was entered and left. */
function gateOf (log: string[]) {
  const real = createPrimingGate<Session>({ install: () => () => {} })
  return {
    whenOpen: real.whenOpen,
    enter: (session: Session) => { log.push('enter'); const leave = real.enter(session); return () => { log.push('leave'); leave() } }
  }
}

describe('the bridge\'s sign-in given to a session', () => {
  it('is one request to the priming host in that session, whose challenge is answered with what the answer function gives', async () => {
    const given = vi.fn()
    const { net, made } = fakeNet((request) => {
      request.emit('login', { isProxy: true, host: '127.0.0.1', port: 4040 }, given)
      request.emit('response', answered(403))
    })
    const log: string[] = []
    await createBridgePriming({ net, answer: (_info, callback) => { callback('orivon', 'secret') }, isBridge: (config) => config === BRIDGE, gate: gateOf(log) }).around(SESSION, BRIDGE, async () => { log.push('change') })
    expect(made).toHaveLength(1)
    expect(made[0]).toMatchObject({ url: `http://${BRIDGE_PRIMING_HOST}/`, session: SESSION })
    expect(given.mock.calls).toEqual([['orivon', 'secret']])
  })

  it('enters the gate before the change, primes after it, and leaves once the priming ended', async () => {
    const log: string[] = []
    const { net } = fakeNet((request) => { log.push('request'); request.emit('response', answered(403)) })
    await createBridgePriming({ net, answer: (_info, callback) => { callback() }, isBridge: () => true, gate: gateOf(log) }).around(SESSION, BRIDGE, async () => { log.push('change') })
    expect(log).toEqual(['enter', 'change', 'request', 'leave'])
  })

  it('gives a config that is not the bridge\'s nothing: the change is run and no request is made', async () => {
    const log: string[] = []
    const { net, made } = fakeNet(() => {})
    await createBridgePriming({ net, answer: (_info, callback) => { callback() }, isBridge: (config) => config === BRIDGE, gate: gateOf(log) }).around(SESSION, OTHER, async () => { log.push('change') })
    expect(log).toEqual(['change'])
    expect(made).toEqual([])
  })

  it('counts a priming that got its answer as done, and one whose challenge was not answered or that failed as failed', async () => {
    const told: boolean[] = []
    const run = async (act: (request: FakeRequest) => void): Promise<void> => {
      const { net } = fakeNet(act)
      await createBridgePriming({ net, answer: (_info, callback) => { callback() }, isBridge: () => true, gate: gateOf([]), primed: (ok) => { told.push(ok) } }).around(SESSION, BRIDGE, async () => {})
    }
    await run((request) => { request.emit('response', answered(403)) })
    await run((request) => { request.emit('response', answered(407)) })
    await run((request) => { request.emit('error', new Error('connection refused')) })
    expect(told).toEqual([true, false, false])
  })

  it('does not reject when the request fails, and the gate is left', async () => {
    const log: string[] = []
    const { net } = fakeNet((request) => { request.emit('error', new Error('connection refused')) })
    await expect(createBridgePriming({ net, answer: (_info, callback) => { callback() }, isBridge: () => true, gate: gateOf(log) }).around(SESSION, BRIDGE, async () => {})).resolves.toBeUndefined()
    expect(log).toEqual(['enter', 'leave'])
  })

  it('rejects as the change does, primes nothing, and leaves the gate', async () => {
    const log: string[] = []
    const { net, made } = fakeNet(() => {})
    await expect(createBridgePriming({ net, answer: (_info, callback) => { callback() }, isBridge: () => true, gate: gateOf(log) }).around(SESSION, BRIDGE, async () => { throw new Error('the call failed') })).rejects.toThrow('the call failed')
    expect(made).toEqual([])
    expect(log).toEqual(['enter', 'leave'])
  })

  it('primes again each time the setting is sent again, as after the network service restarted', async () => {
    const { net, made } = fakeNet((request) => { request.emit('response', answered(403)) })
    const priming = createBridgePriming({ net, answer: (_info, callback) => { callback() }, isBridge: () => true, gate: gateOf([]) })
    await priming.around(SESSION, BRIDGE, async () => {})
    await priming.around(SESSION, BRIDGE, async () => {})
    expect(made).toHaveLength(2)
  })
})
