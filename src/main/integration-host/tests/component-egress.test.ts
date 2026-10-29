import { describe, expect, it } from 'vitest'
import { INTEGRATION_HOST_EGRESS_CHANNEL } from '../../channels.js'
import { answerEgressAsks } from '../component-egress.js'

function registered (holds: () => boolean, main: unknown): (event: { senderFrame: unknown }) => unknown {
  const handlers = new Map<string, (event: { senderFrame: unknown }) => unknown>()
  answerEgressAsks({ ipc: { handle: (channel, listener) => { handlers.set(channel, listener) } }, mainFrame: () => main }, holds)
  return handlers.get(INTEGRATION_HOST_EGRESS_CHANNEL) as (event: { senderFrame: unknown }) => unknown
}

describe('a component host asking whether its integration holds its network', () => {
  const frame = { id: 'main' }

  it('is told what the browser holds at the moment of the question, and not what it held before', () => {
    let held = true
    const answer = registered(() => held, frame)
    expect(answer({ senderFrame: frame })).toBe(true)
    held = false
    expect(answer({ senderFrame: frame })).toBe(false)
  })

  it('is told no from a frame that is not the host\'s main frame, and once the document is gone', () => {
    expect(registered(() => true, frame)({ senderFrame: { id: 'child' } })).toBe(false)
    expect(registered(() => true, null)({ senderFrame: null })).toBe(false)
    expect(registered(() => true, frame)({ senderFrame: null })).toBe(false)
  })

  it('answers on its own channel only', () => {
    const handlers: string[] = []
    answerEgressAsks({ ipc: { handle: (channel) => { handlers.push(channel) } }, mainFrame: () => frame }, () => true)
    expect(handlers).toEqual([INTEGRATION_HOST_EGRESS_CHANNEL])
  })
})
