// A mount that is made before the sender has a listener waits for it (`retired-spaces.ts`): the protocol and the gather answerers both await what `host-asks.ts` hands them, so the row is asked only once the sender
// has recorded the space (the provider asks the recorder they give it, which the stub of the router does as a provider does before it asks its host), and a sender that refuses the keep answers the mount `unavailable` as a refusal and never as an unhandled rejection. `host-asks.test.ts` sets a listener before each case, so none of it sees this.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FromHost, ToHost } from '../../../protocols/verifier-host/protocol.js'
import { partitionOnRoute, partitionStoreKey } from '../../../protocols/verifier-host/partition-key.js'
import type { StandardsService } from '../../standards/standards-service.js'
import { createHostAsks } from '../host-asks.js'
import { retiredSpaces } from '../retired-spaces.js'

const SALT = 'cd'.repeat(32)
const PAGE = 'https://hash.bzz.orivon'
const HANDLE = 'p0123456789ab'
const ROW = 'https://arweave.example#arw-source'
const KEY = partitionStoreKey(SALT, partitionOnRoute('direct', PAGE))

afterEach(() => { retiredSpaces.listenHanded(undefined) })

function asking () {
  const asks = createHostAsks({ mountSpace: (origin) => `stamp(${origin})`, partitionSalt: () => SALT, inFlight: () => true })
  const calls: string[] = []
  asks.standardsFrom(() => ({ router: { callInternal: async (_principal: string, _code: string, fn: string, _args: unknown, options?: { hostAsked?: (route: undefined) => void | Promise<void> }) => { await options?.hostAsked?.(undefined); calls.push(fn); return { mountId: 'm1' } } } }) as unknown as StandardsService)
  asks.protocolRowsFrom((handle, scheme) => handle === HANDLE && scheme === 'fixproto' ? 'integration:https://reader.example#reader' : undefined)
  asks.sourcesFrom((row) => row === ROW ? { provider: 'integration:https://arweave.example#arw-source', record: 'arw', state: 'on' } : undefined)
  asks.hostStarting()
  const replies: ToHost[] = []
  return { events: asks.events((reply) => { replies.push(reply) }), replies, calls }
}

const protocolMount: Extract<FromHost, { type: 'protocol-call' }> = {
  type: 'protocol-call', id: 5, row: HANDLE, scheme: 'fixproto', onBehalfOf: 'load of fixproto://hello', partition: KEY, deadlineMs: 1000,
  call: { fn: 'mount', name: 'hello', partition: KEY }, origin: PAGE
}
const gatherMount: Extract<FromHost, { type: 'gather-call' }> = {
  type: 'gather-call', id: 6, row: ROW, onBehalfOf: 'load of bisq.eth', partition: KEY, deadlineMs: 1000,
  call: { fn: 'mount', recordType: 'arw', value: 'A'.repeat(43), partition: KEY }, origin: PAGE
}

describe('a mount made before anyone listens for what is handed', () => {
  it('does not ask the row or the source until the first listener has recorded the space, and then goes on with it', async () => {
    const { events, replies, calls } = asking()
    events.protocolCall(protocolMount)
    events.gatherCall(gatherMount)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(calls).toEqual([])
    expect(replies).toEqual([])
    const told: string[] = []
    retiredSpaces.listenHanded((_principal, space) => { told.push(space) })
    await vi.waitFor(() => { expect(replies).toHaveLength(2) })
    expect(told).toEqual([`stamp(${PAGE})`, `stamp(${PAGE})`])
    expect(calls).toEqual(['mount', 'mount'])
    expect(replies).toEqual(expect.arrayContaining([{ type: 'protocol-reply', id: 5, ok: true, value: { mountId: 'm1' } }, { type: 'gather-reply', id: 6, ok: true, value: { mountId: 'm1' } }]))
  })

  it('answers `unavailable`, and asks nobody, when the first listener refuses the keep, and leaves no rejection unhandled', async () => {
    const unhandled: unknown[] = []
    const watch = (reason: unknown): void => { unhandled.push(reason) }
    process.on('unhandledRejection', watch)
    try {
      const { events, replies, calls } = asking()
      events.protocolCall(protocolMount)
      events.gatherCall(gatherMount)
      retiredSpaces.listenHanded(() => { throw new Error('the integration holds as much for this site as it may') })
      await vi.waitFor(() => { expect(replies).toHaveLength(2) })
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(replies).toEqual(expect.arrayContaining([{ type: 'protocol-reply', id: 5, ok: false, code: 'unavailable' }, { type: 'gather-reply', id: 6, ok: false, code: 'unavailable' }]))
      expect(calls).toEqual([])
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', watch)
    }
  })
})
