// The sign-in a session is given in advance for the bridge: one request to the host the bridge refuses itself, made in that session, whose
// challenge is answered like a tab's; a request that fails is no failure of the one who primes.

import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import type { Net, Session } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { BRIDGE_PRIMING_HOST } from '../bridge/bridge-opener.js'
import { createBridgePrimer } from '../bridge-priming.js'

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

function refusal () {
  const stream = Readable.from([Buffer.from('refused')]) as Readable & { statusCode: number, headers: Record<string, string> }
  stream.statusCode = 403
  stream.headers = {}
  return stream
}

const SESSION = { name: 'a tab\'s' } as unknown as Session

describe('the bridge\'s sign-in given to a session', () => {
  it('is one request to the priming host in that session, whose challenge is answered with what the answer function gives', async () => {
    const given = vi.fn()
    const { net, made } = fakeNet((request) => {
      request.emit('login', { isProxy: true, host: '127.0.0.1', port: 4040 }, given)
      request.emit('response', refusal())
    })
    await createBridgePrimer(net, (_info, callback) => { callback('orivon', 'secret') })(SESSION)
    expect(made).toHaveLength(1)
    expect(made[0]).toMatchObject({ url: `http://${BRIDGE_PRIMING_HOST}/`, session: SESSION })
    expect(given.mock.calls).toEqual([['orivon', 'secret']])
  })

  it('does not reject when the request fails', async () => {
    const { net } = fakeNet((request) => { request.emit('error', new Error('connection refused')) })
    await expect(createBridgePrimer(net, (_info, callback) => { callback() })(SESSION)).resolves.toBeUndefined()
  })
})
