import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { USE_LIMITS } from '../../../contracts/index.js'

// use.ts and control-call.ts import ipcRenderer from 'electron' at module scope, which plain Node cannot provide.
const invoke = vi.fn()
vi.mock('electron', () => ({ ipcRenderer: { invoke: (...args: unknown[]) => invoke(...args) } }))

import { NO_BUDGET } from '../../../main/channels.js'
const { useCallBridge, useRequestBridge, useStreamBridge } = await import('../use.js')
const { TIMEOUT_MS } = await import('../control-call.js')

type Sent = { id: string, method: string, payload: unknown, timeoutMs: number }

beforeEach(() => { invoke.mockReset() })
afterEach(() => { vi.useRealTimers() })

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

  it('keeps the list of functions with no deadline in the isolated world: the spec the main world builds a handle from does not carry it', async () => {
    invoke.mockResolvedValueOnce({ id: 'x', ok: true, result: [{ code: 'NOSTR_0_1', functions: ['signEvent'], streams: [], noDeadline: ['signEvent'] }] })

    await expect(useRequestBridge(['NOSTR_0_1'])).resolves.toEqual([{ code: 'NOSTR_0_1', functions: ['signEvent'], streams: [] }])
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

  it('sends no budget for a function its code said has no deadline, and the call lasts for as long as the Account takes', async () => {
    vi.useFakeTimers()
    invoke.mockResolvedValueOnce({ id: 'x', ok: true, result: [{ code: 'NOSTR_0_1', functions: ['getPublicKey', 'signEvent'], noDeadline: ['signEvent'] }] })
    await useRequestBridge(['NOSTR_0_1'])
    let answer: (value: unknown) => void = () => {}
    invoke.mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
    invoke.mockResolvedValueOnce({ id: 'x', ok: true, result: 'key' })
    const settled: unknown[] = []
    const signing = useCallBridge('NOSTR_0_1', 'signEvent', [{}]).then((value) => { settled.push(value) })
    const reading = useCallBridge('NOSTR_0_1', 'getPublicKey', [])

    await vi.advanceTimersByTimeAsync(6 * 60 * 60_000)
    expect(settled, 'six hours passed and nothing ended it').toEqual([])
    answer({ id: 'x', ok: true, result: 'sig' })
    await signing
    await reading
    expect(settled).toEqual(['sig'])
    expect(sent().filter(({ method }) => method === 'use.call').map(({ payload, timeoutMs }) => ({ fn: (payload as { fn: string }).fn, timeoutMs }))).toEqual([
      { fn: 'signEvent', timeoutMs: NO_BUDGET },
      { fn: 'getPublicKey', timeoutMs: TIMEOUT_MS.useCall }
    ])
  })

  it('still ends a call with a deadline at the page\'s budget, where the broker has not answered by then', async () => {
    vi.useFakeTimers()
    invoke.mockReturnValue(new Promise(() => {}))
    const failed = useCallBridge('BTC_0_1', 'balance', []).catch((error: { code: string }) => error.code)

    await vi.advanceTimersByTimeAsync(TIMEOUT_MS.useCall)
    expect(await failed).toBe('timeout')
  })

  it('takes a function that was given a deadline since back to the page\'s budget, and keeps what each code said apart', async () => {
    invoke.mockResolvedValueOnce({ id: 'x', ok: true, result: [{ code: 'A_0_1', functions: ['slow'], noDeadline: ['slow'] }, { code: 'B_0_1', functions: ['slow'] }] })
    await useRequestBridge(['A_0_1', 'B_0_1'])
    invoke.mockResolvedValue({ id: 'x', ok: true, result: 1 })
    await useCallBridge('A_0_1', 'slow', [])
    await useCallBridge('B_0_1', 'slow', [])
    invoke.mockResolvedValueOnce({ id: 'x', ok: true, result: [{ code: 'A_0_1', functions: ['slow'] }] })
    await useRequestBridge(['A_0_1'])
    await useCallBridge('A_0_1', 'slow', [])

    expect(sent().filter(({ method }) => method === 'use.call').map(({ timeoutMs }) => timeoutMs)).toEqual([NO_BUDGET, TIMEOUT_MS.useCall, TIMEOUT_MS.useCall])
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

  it('give no budget of the page\'s to a question or to a wallet shim: each waits for a person or an Account and ends when it is answered or the page leaves', () => {
    for (const budget of [TIMEOUT_MS.useAsk, TIMEOUT_MS.payAsk, TIMEOUT_MS.compat, TIMEOUT_MS.compatBitcoin]) expect(budget).toBe(NO_BUDGET)
  })

  it('keep the long polls and the stream reads, which wait on a clock of the browser\'s, on a finite budget', () => {
    for (const budget of [TIMEOUT_MS.compatEvents, TIMEOUT_MS.payStatus, TIMEOUT_MS.openUrl, TIMEOUT_MS.useStream, TIMEOUT_MS.useNext]) expect(Number.isFinite(budget)).toBe(true)
  })

  it('send the budget of the step on each envelope', async () => {
    invoke.mockResolvedValue({ id: 'x', ok: true, result: [] })

    await useRequestBridge(['BTC_0_1'])

    expect(sent()[0]?.timeoutMs).toBe(NO_BUDGET)
  })
})
