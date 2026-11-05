import { beforeEach, describe, expect, it, vi } from 'vitest'
import { USE_LIMITS } from '../../../contracts/index.js'

// use.ts and control-call.ts import ipcRenderer from 'electron' at module scope, which plain Node cannot provide.
const invoke = vi.fn()
vi.mock('electron', () => ({ ipcRenderer: { invoke: (...args: unknown[]) => invoke(...args) } }))

import { COMPAT_ASK_MS } from '../../../broker/transport/dispatch/compat.js'
const { useCallBridge, useRequestBridge, useStreamBridge } = await import('../use.js')
const { TIMEOUT_MS } = await import('../control-call.js')

type Sent = { id: string, method: string, payload: unknown, timeoutMs: number }

beforeEach(() => { invoke.mockReset() })

function sent (): Sent[] { return invoke.mock.calls.map((args) => args[1] as Sent) }

describe('useRequestBridge', () => {
  it('sends use.request with the codes alone when no groups were named, and the groups when they were', async () => {
    invoke.mockResolvedValue({ id: 'x', ok: true, result: [null] })

    await useRequestBridge(['BTC_0_1'])
    await useRequestBridge(['BTC_0_1'], ['read'])

    expect(sent().map(({ method, payload }) => ({ method, payload }))).toEqual([
      { method: 'use.request', payload: { codes: ['BTC_0_1'] } },
      { method: 'use.request', payload: { codes: ['BTC_0_1'], groups: ['read'] } }
    ])
  })

  it('resolves the broker\'s answer unchanged and throws its failure as an OrivonError', async () => {
    invoke.mockResolvedValueOnce({ id: 'x', ok: true, result: [{ code: 'BTC_0_1', functions: ['balance'] }, null] })
    await expect(useRequestBridge(['BTC_0_1', 'ETH_0_1'])).resolves.toEqual([{ code: 'BTC_0_1', functions: ['balance'] }, null])

    invoke.mockResolvedValueOnce({ id: 'x', ok: false, code: 'denied', message: 'the request was declined' })
    await expect(useRequestBridge(['BTC_0_1'])).rejects.toMatchObject({ name: 'OrivonError', code: 'denied' })
  })
})

describe('useCallBridge', () => {
  it('sends use.call with the code, the function and the arguments, and nothing that names an origin or a deadline', async () => {
    invoke.mockResolvedValue({ id: 'x', ok: true, result: 7 })

    await expect(useCallBridge('BTC_0_1', 'balance', ['addr', 2])).resolves.toBe(7)

    const [request] = sent()
    expect(request?.method).toBe('use.call')
    expect(request?.payload).toEqual({ code: 'BTC_0_1', fn: 'balance', args: ['addr', 2] })
    expect(request?.timeoutMs).toBe(TIMEOUT_MS.useCall)
  })

  it('sends use.cancel, not net.cancel, naming the pending call when the page abandons it', async () => {
    invoke.mockResolvedValue({ id: 'x', ok: true, result: undefined })
    let abandon!: () => void

    await useCallBridge('BTC_0_1', 'balance', [], (listener) => { abandon = listener })
    abandon()

    const [first, second] = sent()
    expect(second?.method).toBe('use.cancel')
    expect(second?.payload).toEqual({ requestId: first?.id })
  })

  it('sends no cancel when nothing is abandoned', async () => {
    invoke.mockResolvedValue({ id: 'x', ok: true, result: undefined })

    await useCallBridge('BTC_0_1', 'balance', [])

    expect(invoke).toHaveBeenCalledOnce()
  })
})

describe('useStreamBridge', () => {
  it('starts use.stream at once, with the code, the function and the arguments, and sends no read until one is asked for', async () => {
    invoke.mockResolvedValue({ id: 'x', ok: true, result: undefined })

    useStreamBridge('BTC_0_1', 'watch', [3])
    await Promise.resolve()

    expect(sent().map(({ method, payload }) => ({ method, payload }))).toEqual([{ method: 'use.stream', payload: { code: 'BTC_0_1', fn: 'watch', args: [3] } }])
    expect(sent()[0]?.timeoutMs).toBe(TIMEOUT_MS.useStream)
  })

  it('reads with use.next naming the stream by the id of the request that opened it, after the stream opened', async () => {
    invoke.mockResolvedValueOnce({ id: 'x', ok: true, result: undefined })
    invoke.mockResolvedValueOnce({ id: 'x', ok: true, result: { done: false, value: 6 } })
    const source = useStreamBridge('BTC_0_1', 'watch', [])

    await expect(source.next()).resolves.toEqual({ done: false, value: 6 })

    const [opened, read] = sent()
    expect(read?.method).toBe('use.next')
    expect(read?.payload).toEqual({ requestId: opened?.id })
    expect(read?.timeoutMs).toBe(TIMEOUT_MS.useNext)
  })

  it('tells the first read why the stream did not open, with no read sent, and raises no unhandled rejection for one nobody reads', async () => {
    invoke.mockResolvedValue({ id: 'x', ok: false, code: 'denied', message: 'not granted' })
    const unread = useStreamBridge('BTC_0_1', 'watch', [])
    const read = useStreamBridge('BTC_0_1', 'watch', [])

    await expect(read.next()).rejects.toMatchObject({ name: 'OrivonError', code: 'denied' })
    await new Promise<void>((resolve) => { setTimeout(resolve, 5) })

    expect(sent().filter(({ method }) => method === 'use.next')).toEqual([])
    expect(unread).toBeDefined()
  })

  it('sends use.cancel naming the request that opened the stream', async () => {
    invoke.mockResolvedValue({ id: 'x', ok: true, result: undefined })
    const source = useStreamBridge('BTC_0_1', 'watch', [])

    source.cancel()

    const [opened, cancelled] = sent()
    expect(cancelled?.method).toBe('use.cancel')
    expect(cancelled?.payload).toEqual({ requestId: opened?.id })
  })
})

describe('the timeouts of use', () => {
  it('put a stream\'s open and its reads above the longest wait for an item, so the broker\'s answer is the one the page sees', () => {
    expect(TIMEOUT_MS.useStream).toBeGreaterThan(USE_LIMITS.streamIdleMs)
    expect(TIMEOUT_MS.useNext).toBeGreaterThan(USE_LIMITS.streamIdleMs)
  })

  it('put a handle call above the broker\'s deadline for it, so the broker\'s answer is the one the page sees', () => {
    expect(TIMEOUT_MS.useCall).toBeGreaterThan(USE_LIMITS.maxCallMs)
  })

  it('size a shim\'s budget above its question, a signature and a broadcast together', () => {
    const BROADCAST_MS = 30_000
    expect(TIMEOUT_MS.compat).toBeGreaterThan(COMPAT_ASK_MS + USE_LIMITS.maxCallMs + BROADCAST_MS)
  })

  it('size a joined Nostr request\'s budget above two questions and a signature', () => {
    expect(TIMEOUT_MS.compat).toBeGreaterThan(2 * COMPAT_ASK_MS + TIMEOUT_MS.useCall)
  })

  it('keep the question about a standard above the question about a capability', () => {
    expect(TIMEOUT_MS.useAsk).toBeGreaterThan(TIMEOUT_MS.grant)
  })

  it('send the budget of the step on each envelope', async () => {
    invoke.mockResolvedValue({ id: 'x', ok: true, result: [] })

    await useRequestBridge(['BTC_0_1'])

    expect(sent()[0]?.timeoutMs).toBe(TIMEOUT_MS.useAsk)
  })
})
