import { describe, expect, it } from 'vitest'
import { parseFromIntegration } from '../../integrations/host-protocol.js'
import { createHostRuntime } from '../integration-host-surface.js'
import type { ChannelEnd, HostDispatch, HostPull, HostRuntime } from '../integration-host-surface.js'

const CODE = 'ETH_NET_0_1_READONLY'

interface FakeEnd extends ChannelEnd { sent: unknown[], arrive: (data: unknown) => void }

function end (): FakeEnd {
  const port: FakeEnd = {
    sent: [], onmessage: null,
    start: () => {}, close: () => {},
    postMessage: (message) => { port.sent.push(message) },
    arrive: (data) => { port.onmessage?.({ data }) }
  }
  return port
}

const noPull: HostPull = async () => await Promise.resolve(null)
const settle = async (): Promise<void> => { await new Promise<void>((resolve) => { setImmediate(resolve) }) }

function connected (dispatch: HostDispatch = async () => await Promise.resolve({ ok: true, value: 1 }), pull: HostPull = noPull): { runtime: HostRuntime, port: FakeEnd } {
  const port = end()
  const runtime = createHostRuntime({ [CODE]: ['chainId'] })
  runtime.bridge.provide(CODE, ['chainId'], dispatch, () => {}, pull)
  runtime.accept(port)
  return { runtime, port }
}

const posted = (port: FakeEnd, type: string): Array<Record<string, unknown>> => port.sent.filter((message): message is Record<string, unknown> => (message as { type?: unknown }).type === type)

describe('what the document says of how the integration stands', () => {
  it('sends a report with its words, cleaned and cut to eighty characters, and a clearing with none', () => {
    const { runtime, port } = connected()
    runtime.bridge.condition('vaults', '  the  operators\n disagree ')
    runtime.bridge.condition('vaults', 'w'.repeat(500))
    runtime.bridge.condition('vaults', undefined)
    expect(posted(port, 'condition')).toEqual([
      { type: 'condition', id: 'vaults', words: 'the operators disagree' },
      { type: 'condition', id: 'vaults', words: `${'w'.repeat(79)}\u2026` },
      { type: 'condition', id: 'vaults' }
    ])
  })

  it('sends a report with standing: true as a standing one, and no other option as one', () => {
    const { runtime, port } = connected()
    runtime.bridge.condition('client', 'it could not start', true)
    runtime.bridge.condition('client', 'plain', undefined)
    runtime.bridge.condition('client', 'plain', false)
    runtime.bridge.condition('client', undefined, true)
    expect(posted(port, 'condition')).toEqual([
      { type: 'condition', id: 'client', words: 'it could not start', standing: true },
      { type: 'condition', id: 'client', words: 'plain' },
      { type: 'condition', id: 'client', words: 'plain' },
      { type: 'condition', id: 'client' }
    ])
    for (const message of posted(port, 'condition')) expect(parseFromIntegration(message), JSON.stringify(message)).toMatchObject({ ok: true })
  })

  it('sends words that are no text, or are empty once cleaned, as the empty text, and an id that cannot be one not at all', () => {
    const { runtime, port } = connected()
    runtime.bridge.condition('vaults', 7)
    runtime.bridge.condition('vaults', '\u202e\n')
    runtime.bridge.condition(7, 'words')
    runtime.bridge.condition('x'.repeat(65), 'words')
    expect(posted(port, 'condition')).toEqual([{ type: 'condition', id: 'vaults', words: '' }, { type: 'condition', id: 'vaults', words: '' }])
  })

  it('makes every message the browser reads without a refusal, so an honest report is never a strike', () => {
    const { runtime, port } = connected()
    runtime.bridge.condition('Bad Id', 'words')
    runtime.bridge.condition('vaults', '<b>bold</b>')
    runtime.bridge.condition('vaults', 7)
    runtime.bridge.condition('vaults', undefined)
    for (const message of posted(port, 'condition')) expect(parseFromIntegration(message), JSON.stringify(message)).toMatchObject({ ok: true })
  })

  it('never throws: a report made before the browser connects is held with the other requests, and one the queue cannot hold is dropped', () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    expect(() => { for (let report = 0; report < 200; report++) runtime.bridge.condition('vaults', 'down') }).not.toThrow()
    const port = end()
    runtime.accept(port)
    expect(posted(port, 'condition').length).toBeGreaterThan(0)
    expect(posted(port, 'condition').length).toBeLessThan(200)
  })
})

describe('what the document sends of a call the function declined', () => {
  const call = { type: 'call', id: 1, code: CODE, fn: 'chainId', args: [], depth: 1, deadlineAt: Date.now() + 60_000 }

  it('replies invalid with the mark, and the reason as the detail, for a dispatch that says it refused', async () => {
    const { port } = connected(async () => await Promise.resolve({ ok: false, code: 'invalid', refused: true, message: 'the explorer rejected the transaction' }))
    port.arrive(call)
    await settle()
    expect(posted(port, 'reply')).toEqual([{ type: 'reply', id: 1, ok: false, code: 'invalid', refused: true, detail: 'the explorer rejected the transaction' }])
    expect(parseFromIntegration(posted(port, 'reply')[0])).toMatchObject({ ok: true, message: { refused: true } })
  })

  it('replies with the code alone when it did not, whatever else the dispatch claims', async () => {
    const { port } = connected(async () => await Promise.resolve({ ok: false, code: 'invalid', refused: 'yes', message: 'plain' }))
    port.arrive(call)
    await settle()
    expect(posted(port, 'reply')).toEqual([{ type: 'reply', id: 1, ok: false, code: 'invalid', detail: 'plain' }])
  })

  it('answers the read of a stream with the mark when the iterator refused', async () => {
    const { port } = connected(async () => await Promise.resolve({ ok: true, stream: true }), async () => await Promise.resolve({ ok: false, code: 'invalid', refused: true }))
    port.arrive(call)
    await settle()
    port.arrive({ type: 'pull', id: 1 })
    await settle()
    expect(posted(port, 'step')).toEqual([{ type: 'step', id: 1, ok: false, code: 'invalid', refused: true }])
  })
})
