// The tunnel a gather call carries is checked and kept as a protocol call's is: main takes it only in a form a website can have, and passes it to the router as the call's tunnel, so a
// source that reads through a node reaches no node but the one on that tunnel and its own host is never handed a call in a tunnel.

import { describe, expect, it } from 'vitest'
import type { FromHost } from '../../../protocols/verifier-host/protocol.js'
import { createGatherAnswerer } from '../gather-answerer.js'
import { isFromHost } from '../host-messages.js'

type Message = Extract<FromHost, { type: 'gather-call' }>

const ROW = 'https://arweave.example#arw-source'
const PRINCIPAL = 'integration:https://arweave.example#arw-source'
const KEY = 'k'.repeat(43)

const mount: Message['call'] = { fn: 'mount', recordType: 'arw', value: 'A'.repeat(43), partition: KEY }
const read: Message['call'] = { fn: 'read', value: 'A'.repeat(43), mountId: 'm1', path: '/index.html', offset: 0, length: 1024 }
const report: Message['call'] = { fn: 'report', mountId: 'm1' }
const ask = (call: Message['call'], over: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ type: 'gather-call', id: 4, row: ROW, onBehalfOf: 'load of bisq.eth', partition: KEY, deadlineMs: 5_000, call, ...over })

describe('the tunnel of a gather call, as main checks it', () => {
  it.each(['nym', 'socks5', 'integration'])('accepts %s on every call of a load', (route) => {
    for (const call of [mount, read, report]) expect(isFromHost(ask(call, { route })), call.fn).toBe(true)
  })

  it('accepts a call with none, the direct route', () => {
    for (const call of [mount, read, report]) expect(isFromHost(ask(call)), call.fn).toBe(true)
  })

  it.each([
    ['direct, which a call names by leaving it out', 'direct'],
    ['a tunnel the browser has not', 'tor'],
    ['an empty word', ''],
    ['a number', 1],
    ['an object', { kind: 'nym' }],
    ['null', null]
  ])('refuses %s', (_what, route) => {
    for (const call of [mount, read, report]) expect(isFromHost(ask(call, { route })), call.fn).toBe(false)
  })
})

describe('the router is asked on the tunnel the call names', () => {
  function answering () {
    const tunnels: Array<{ readonly fn: string, readonly tunnel: unknown, readonly has: boolean }> = []
    const answerer = createGatherAnswerer({
      call: async (_principal, _code, fn, _args, options) => { tunnels.push({ fn, tunnel: options.tunnel, has: 'tunnel' in options }); return fn === 'mount' ? { mountId: 'm1' } : {} },
      sourceOf: () => ({ provider: PRINCIPAL, record: 'arw', state: 'on' })
    })
    return { answerer, tunnels }
  }
  const message = (call: Message['call'], route?: Message['route']): Message => ({ ...(ask(call) as unknown as Message), id: 1 + tunnelsSeen++, ...(route === undefined ? {} : { route }) })
  let tunnelsSeen = 0

  it('passes the tunnel of the mount, of each read and of the report as the tunnel of the call', async () => {
    const { answerer, tunnels } = answering()
    for (const call of [mount, read, report]) expect(await answerer.answer(message(call, 'nym'), 1), call.fn).toMatchObject({ ok: true })
    expect(tunnels).toEqual([{ fn: 'mount', tunnel: 'nym', has: true }, { fn: 'read', tunnel: 'nym', has: true }, { fn: 'report', tunnel: 'nym', has: true }])
  })

  it('names no tunnel for a call of the direct route', async () => {
    const { answerer, tunnels } = answering()
    for (const call of [mount, read, report]) await answerer.answer(message(call), 1)
    expect(tunnels).toEqual([{ fn: 'mount', tunnel: undefined, has: false }, { fn: 'read', tunnel: undefined, has: false }, { fn: 'report', tunnel: undefined, has: false }])
  })
})
