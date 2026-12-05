import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_ETH_PROVIDERS } from '../../../protocols/verifier-host/protocol.js'
import type { ToHost } from '../../../protocols/verifier-host/protocol.js'
import { createCodeCallAnswerer } from '../code-call-answerer.js'
import type { CodeCall } from '../code-call-answerer.js'
import type { NamesRoute } from '../name-resolvers.js'

// A name resolver that proves its answer through its own reads of an Ethereum node rests on that node: the host is told which nodes the reads went through, by the handle main gives each.
const NODE = 'integration:https://nodes.example#node'
const OTHER = 'integration:https://other.example#node'
const RESOLVER: NamesRoute = { provider: 'integration:https://names.example#names', namespace: '.eth', code: 'NAMES_0_2' }
const handleOf = (provider: string): string => `n${createHash('sha256').update(provider).digest('hex').slice(0, 12)}`

type Reply = Extract<ToHost, { type: 'code-reply' }>
type Options = { readThrough?: (provider: string) => void }

const resolve = (change: Partial<CodeCall> = {}): CodeCall => ({ id: 1, code: 'NAMES_0_2', fn: 'resolve', args: ['vitalik.eth'], deadlineMs: 20_000, onBehalfOf: 'load of vitalik.eth', provider: 'r1', ...change })

function setup (callInternal: (options: Options) => Promise<unknown>) {
  const replies: Reply[] = []
  const replied: Array<{ readonly name: string, readonly row: string, readonly handles: readonly string[] }> = []
  const router = { callInternal: vi.fn(async (...args: unknown[]) => await callInternal(args[4] as Options)) }
  const answerer = createCodeCallAnswerer({
    router: () => router as never,
    providerOf: (handle) => handle === 'h1' ? NODE : undefined,
    resolverOf: (handle) => handle === 'r1' ? RESOLVER : undefined,
    handleOf,
    hasGroup: () => true,
    reply: (message) => { replies.push(message) },
    replied: (name, row, handles) => { replied.push({ name, row, handles }) }
  })
  return { answerer, router, replies, replied }
}

const settled = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }
const answer = { ownerDefault: null, records: [] }

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('what the host is told of the nodes a name resolver\'s reads went through', () => {
  it('is the handle of each provider the resolver\'s reads were answered through, once, beside its answer', async () => {
    const { answerer, replies } = setup(async (options) => { options.readThrough?.(NODE); options.readThrough?.(NODE); options.readThrough?.(OTHER); return answer })
    answerer.answer(resolve())
    await settled()
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: true, value: answer, provedBy: [handleOf(NODE), handleOf(OTHER)] }])
  })

  it('is left out when no read went through a provider', async () => {
    const { answerer, replies } = setup(async () => answer)
    answerer.answer(resolve())
    await settled()
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: true, value: answer }])
  })

  it('names a handle for a provider the list main last sent does not hold, which the evidence reads as a node nobody rated', async () => {
    const { answerer, replies } = setup(async (options) => { options.readThrough?.('integration:https://gone.example#node'); return answer })
    answerer.answer(resolve())
    await settled()
    expect(replies[0]).toMatchObject({ provedBy: [handleOf('integration:https://gone.example#node')] })
  })

  it('stays within the nodes a list may hold, the providers past it named as one nobody can name', async () => {
    const { answerer, replies } = setup(async (options) => { for (let at = 0; at < MAX_ETH_PROVIDERS + 5; at++) options.readThrough?.(`integration:https://many.example#n${String(at)}`); return answer })
    answerer.answer(resolve())
    await settled()
    const named = (replies[0] as Extract<Reply, { ok: true }>).provedBy ?? []
    expect(named).toHaveLength(MAX_ETH_PROVIDERS)
    expect(named.at(-1)).toBe('nunnamed')
  })

  it('is no word of a call that failed, and a note made after the call ended changes nothing', async () => {
    let late: ((provider: string) => void) | undefined
    const { answerer, replies } = setup(async (options) => { late = options.readThrough; options.readThrough?.(NODE); throw Object.assign(new Error('down'), { code: 'unavailable' }) })
    answerer.answer(resolve())
    await settled()
    late?.(OTHER)
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: false, code: 'unavailable' }])
  })

  it('is asked of the call to a resolver alone: a call to an Ethereum node carries no report', async () => {
    const seen: Options[] = []
    const { answerer, replies } = setup(async (options) => { seen.push(options); options.readThrough?.(NODE); return { value: 1, proven: true } })
    answerer.answer(resolve({ code: 'ETH_NET_0_1_READONLY', fn: 'getBlock', args: ['latest'], provider: 'h1', onBehalfOf: 'load of vitalik.eth' }))
    await settled()
    expect(seen[0]).not.toHaveProperty('readThrough')
    expect(replies).toEqual([{ type: 'code-reply', id: 1, ok: true, value: 1, proven: true }])
  })
})

describe('what main keeps of the providers it named in a reply to a name resolver', () => {
  it('is the name the call asked about, the row it asked and the handles of the reply, told before the reply is sent', async () => {
    const { answerer, replies, replied } = setup(async (options) => { options.readThrough?.(NODE); return answer })
    answerer.answer(resolve())
    await settled()
    expect(replied).toEqual([{ name: 'vitalik.eth', row: 'r1', handles: [handleOf(NODE)] }])
    expect(replies).toHaveLength(1)
  })

  it('is the row alone for a reply that names no provider, and nothing for a call that fails and a call to an Ethereum node', async () => {
    const none = setup(async () => answer)
    none.answerer.answer(resolve())
    await settled()
    const failing = setup(async (options) => { options.readThrough?.(NODE); throw Object.assign(new Error('no'), { code: 'unavailable' }) })
    failing.answerer.answer(resolve())
    await settled()
    const node = setup(async () => ({ value: '0x1', proven: true }))
    node.answerer.answer({ id: 2, code: 'ETH_NET_0_1_READONLY', fn: 'getBlockNumber', args: [], deadlineMs: 5_000, onBehalfOf: 'load of vitalik.eth', provider: 'h1' })
    await settled()
    expect(none.replied).toEqual([{ name: 'vitalik.eth', row: 'r1', handles: [] }])
    expect([failing.replied, node.replied]).toEqual([[], []])
    expect(node.replies).toHaveLength(1)
  })

  it('is nothing for a call the host stopped waiting for, since no reply was sent', async () => {
    let release: () => void = () => {}
    const { answerer, replies, replied } = setup(async (options) => { options.readThrough?.(NODE); await new Promise<void>((resolveHeld) => { release = resolveHeld }); return answer })
    answerer.answer(resolve())
    await settled()
    answerer.cancel(1)
    release()
    await settled()
    expect(replies).toEqual([])
    expect(replied).toEqual([])
  })
})
