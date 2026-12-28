// The time the host waited for a call reaches the router only for a call on a route: a direct call is asked with the function's own deadline, and a call on a tunnel with the time the route's pace
// stretched it to, which the router never lets past the longest a call may take.
import { describe, expect, it } from 'vitest'
import type { FromHost } from '../../../protocols/verifier-host/protocol.js'
import type { InternalCallOptions } from '../../standards/standard-router.js'
import { createGatherAnswerer } from '../gather-answerer.js'
import { createProtocolAnswerer } from '../protocol-answerer.js'

const ROW = 'https://arweave.example#arw-source'
const HANDLE = 'p0123456789ab'
const PROVIDER = 'integration:https://rows.example#rows'

const gatherCall = (deadlineMs: number, route?: 'nym'): Extract<FromHost, { type: 'gather-call' }> => ({
  type: 'gather-call', id: 1, row: ROW, onBehalfOf: 'load of bisq.eth', partition: 'space-a', deadlineMs,
  call: { fn: 'mount', recordType: 'arw', value: 'A'.repeat(43), partition: 'space-a' },
  ...(route === undefined ? {} : { route })
})
const protocolCall = (deadlineMs: number, route?: 'nym'): Extract<FromHost, { type: 'protocol-call' }> => ({
  type: 'protocol-call', id: 1, row: HANDLE, scheme: 'x', onBehalfOf: 'load of x://shop', partition: 'space-a', deadlineMs, call: { fn: 'canonical', name: 'shop' },
  ...(route === undefined ? {} : { route })
})

async function gatherOptions (message: Extract<FromHost, { type: 'gather-call' }>): Promise<InternalCallOptions> {
  let seen: InternalCallOptions | undefined
  const answerer = createGatherAnswerer({
    call: async (_principal, _code, _fn, _args, options) => { seen = options; return { mountId: 'm1' } },
    sourceOf: (row) => row === ROW ? { provider: PROVIDER, record: 'arw', state: 'on' } : undefined
  })
  await answerer.answer(message, 1)
  if (seen === undefined) throw new Error('the router was not asked')
  return seen
}

async function protocolOptions (message: Extract<FromHost, { type: 'protocol-call' }>): Promise<InternalCallOptions> {
  let seen: InternalCallOptions | undefined
  const answerer = createProtocolAnswerer({
    call: async (_principal, _code, _fn, _args, options) => { seen = options; return { name: 'shop', refusal: null } },
    providerOf: (handle, scheme) => handle === HANDLE && scheme === 'x' ? PROVIDER : undefined
  })
  await answerer.answer(message, 1)
  if (seen === undefined) throw new Error('the router was not asked')
  return seen
}

describe('the deadline a source that runs as a page is asked with', () => {
  it('is the function\'s own for a direct call: the router is told no deadline', async () => {
    expect('deadlineMs' in await gatherOptions(gatherCall(30_000))).toBe(false)
  })

  it('is the time the host waits for a call on a tunnel', async () => {
    expect(await gatherOptions(gatherCall(60_000, 'nym'))).toMatchObject({ tunnel: 'nym', deadlineMs: 60_000 })
  })
})

describe('the deadline a scheme row is asked with', () => {
  it('is the function\'s own for a direct call: the router is told no deadline', async () => {
    expect('deadlineMs' in await protocolOptions(protocolCall(30_000))).toBe(false)
  })

  it('is the time the host waits for a call on a tunnel', async () => {
    expect(await protocolOptions(protocolCall(60_000, 'nym'))).toMatchObject({ tunnel: 'nym', deadlineMs: 60_000 })
  })
})
