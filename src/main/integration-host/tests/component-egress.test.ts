import { describe, expect, it } from 'vitest'
import { INTEGRATION_HOST_EGRESS_CHANNEL } from '../../channels.js'
import { answerEgressAsks, holdsNetKind } from '../component-egress.js'

function registered (holds: () => boolean | Promise<boolean>, main: unknown): (event: { senderFrame: unknown }) => unknown {
  const handlers = new Map<string, (event: { senderFrame: unknown }) => unknown>()
  answerEgressAsks({ ipc: { handle: (channel, listener) => { handlers.set(channel, listener) } }, mainFrame: () => main }, holds)
  return handlers.get(INTEGRATION_HOST_EGRESS_CHANNEL) as (event: { senderFrame: unknown }) => unknown
}

describe('a component host asking whether its integration holds its network', () => {
  const frame = { id: 'main' }

  it('is told what the browser holds at the moment of the question, and not what it held before', async () => {
    let held = true
    const answer = registered(() => held, frame)
    expect(await answer({ senderFrame: frame })).toBe(true)
    held = false
    expect(await answer({ senderFrame: frame })).toBe(false)
  })

  it('waits for a record that answers later, and is told no when it says no', async () => {
    expect(await registered(async () => await Promise.resolve(true), frame)({ senderFrame: frame })).toBe(true)
    expect(await registered(async () => await Promise.resolve(false), frame)({ senderFrame: frame })).toBe(false)
  })

  it('is told no from a frame that is not the host\'s main frame, and once the document is gone', async () => {
    expect(await registered(() => true, frame)({ senderFrame: { id: 'child' } })).toBe(false)
    expect(await registered(() => true, null)({ senderFrame: null })).toBe(false)
    expect(await registered(() => true, frame)({ senderFrame: null })).toBe(false)
  })

  it('answers on its own channel only', () => {
    const handlers: string[] = []
    answerEgressAsks({ ipc: { handle: (channel) => { handlers.push(channel) } }, mainFrame: () => frame }, () => true)
    expect(handlers).toEqual([INTEGRATION_HOST_EGRESS_CHANNEL])
  })
})

describe('whether a principal holds any network capability', () => {
  it.each(['tcp.connect', 'tcp.listen.local', 'tcp.listen.network', 'udp.bind.local', 'udp.bind.network', 'udp.send', 'https.connect'] as const)('is yes for a grant of %s', async (capability) => {
    expect(await holdsNetKind(async () => [{ capability }])).toBe(true)
  })

  it('is no for grants that reach no network, for none at all, and for a record that cannot be read', async () => {
    expect(await holdsNetKind(async () => [{ capability: 'secrets' }, { capability: 'fs' }, { capability: 'web.embed' }])).toBe(false)
    expect(await holdsNetKind(async () => [])).toBe(false)
    expect(await holdsNetKind(async () => { throw new Error('no manifest registered for this origin') })).toBe(false)
  })
})
