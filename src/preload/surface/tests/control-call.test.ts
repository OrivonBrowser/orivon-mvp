import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// control-call.ts imports ipcRenderer from 'electron' at module scope, which
// plain Node cannot provide -- the same mock surface/tests/orivon.test.ts uses.
const invoke = vi.fn()
vi.mock('electron', () => ({ ipcRenderer: { invoke: (...args: unknown[]) => invoke(...args) } }))

const { call, reserveRequestId, sendCancel, TIMEOUT_MS } = await import('../control-call.js')
const { LIMITS } = await import('../../../contracts/index.js')
const { LARGE_AT_ONCE, OWN_AT_ONCE } = await import('../../../shared/file-turns.js')

beforeEach(() => { invoke.mockReset() })

describe('call() -- an argument the IPC layer cannot send', () => {
  it('rejects \'invalid\' and says why, instead of an opaque internal failure', async () => {
    invoke.mockRejectedValue(new Error('An object could not be cloned.'))
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(call('fs.writeFile', { data: () => {} }, 1_000)).rejects.toMatchObject({
      name: 'OrivonError',
      code: 'invalid',
      message: expect.stringMatching(/fs\.writeFile.*could not be cloned/)
    })
    consoleError.mockRestore()
  })

  it('keeps any other transport failure \'internal\'', async () => {
    invoke.mockRejectedValue(new Error("Error invoking remote method 'orivon:control': boom"))
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(call('app.manifest', {}, 1_000)).rejects.toMatchObject({ code: 'internal' })
    consoleError.mockRestore()
  })
})

describe('call() -- a refusal thrown rather than rejected', () => {
  it('takes the same path', async () => {
    invoke.mockImplementation(() => { throw new Error('An object could not be cloned.') })
    await expect(call('fs.writeFile', {}, 1_000)).rejects.toMatchObject({ code: 'invalid' })
  })
})

describe('call() -- a call the page can abandon', () => {
  it('sends net.cancel naming the pending request when the page abandons it', async () => {
    invoke.mockResolvedValue({ id: 'x', ok: true, result: undefined })
    let abandon!: () => void

    await call('net.connect', { host: 'x.example', port: 1 }, 1_000, (listener) => { abandon = listener })
    abandon()

    const [first, second] = invoke.mock.calls.map((args) => args[1] as { id: string, method: string, payload: unknown })
    expect(second?.method).toBe('net.cancel')
    expect(second?.payload).toEqual({ requestId: first?.id })
  })

  it('sends no cancel unless the page abandons it', async () => {
    invoke.mockResolvedValue({ id: 'x', ok: true, result: undefined })

    await call('net.connect', { host: 'x.example', port: 1 }, 1_000, () => {})

    expect(invoke).toHaveBeenCalledOnce()
  })

  it('survives a cancel the transport refuses', async () => {
    invoke.mockResolvedValueOnce({ id: 'x', ok: true, result: undefined }).mockRejectedValue(new Error('boom'))
    let abandon!: () => void
    await call('net.connect', {}, 1_000, (listener) => { abandon = listener })

    expect(() => { abandon() }).not.toThrow()
  })
})

describe('the ids of requests', () => {
  const idsSent = (): string[] => invoke.mock.calls.map((args) => (args[1] as { id: string }).id)

  it('are never sent twice, whatever mix of calls, streams and cancels the page makes', async () => {
    invoke.mockResolvedValue({ id: 'x', ok: true, result: undefined })
    for (let round = 0; round < 25; round++) {
      let abandon!: () => void
      await call('use.call', {}, 1_000, (listener) => { abandon = listener })
      abandon()
      await call('use.stream', {}, 1_000, undefined, reserveRequestId())
      sendCancel('orivon:control', 'use.cancel', 'r1')
      await call('use.next', { requestId: 'r1' }, 1_000)
    }

    const ids = idsSent()
    expect(ids).toHaveLength(125)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('may be named only once, and only if they were reserved: a second request under one is refused here and never sent', async () => {
    invoke.mockResolvedValue({ id: 'x', ok: true, result: undefined })
    const id = reserveRequestId()

    await call('use.stream', {}, 1_000, undefined, id)
    await expect(call('use.stream', {}, 1_000, undefined, id)).rejects.toMatchObject({ name: 'OrivonError', code: 'invalid' })
    await expect(call('use.call', {}, 1_000, undefined, 'r-never-reserved')).rejects.toMatchObject({ name: 'OrivonError', code: 'invalid' })

    expect(idsSent()).toEqual([id])
  })
})

describe('the timeout of fetch.open', () => {
  it('sits above the broker\'s wait for a head, so the broker\'s own timeout is the answer the page sees', () => {
    expect(TIMEOUT_MS.fetch).toBeGreaterThan(LIMITS.fetchHeadMs)
  })
})

describe('call() -- file calls take turns in the page', () => {
  type Reply = { id: string, ok: true, result: unknown }
  /** Every call sent so far, with what answers it. */
  let sent: Array<{ method: string, path: unknown, answer: () => void }> = []

  beforeEach(() => {
    sent = []
    invoke.mockImplementation(async (_channel: string, envelope: { id: string, method: string, payload: { path?: unknown } }) =>
      await new Promise<Reply>((resolve) => { sent.push({ method: envelope.method, path: envelope.payload.path, answer: () => { resolve({ id: envelope.id, ok: true, result: envelope.payload.path }) } }) }))
  })
  afterEach(() => { vi.useRealTimers() })

  const settled = async (): Promise<void> => { await new Promise<void>((resolve) => { setImmediate(resolve) }) }
  /** Answers what has been sent until nothing more is. */
  const answerAll = async (): Promise<void> => {
    for (let next = 0; next < sent.length; next += 1) {
      sent[next]?.answer()
      await settled()
    }
  }

  it('sends a call with a free turn at once, and the one past the bound only when another is answered', async () => {
    const calls = Array.from({ length: OWN_AT_ONCE + 1 }, async (_, at) => await call('fs.stat', { path: String(at) }, 15_000))
    expect(sent).toHaveLength(OWN_AT_ONCE)
    sent[3]?.answer()
    await settled()
    expect(sent).toHaveLength(OWN_AT_ONCE + 1)
    await answerAll()
    await Promise.all(calls)
  })

  it('answers five thousand calls started at once, sent in the order they were made', async () => {
    const calls = Array.from({ length: 5_000 }, async (_, at) => await call('fs.stat', { path: at }, 15_000))
    await answerAll()
    expect(await Promise.all(calls)).toEqual(Array.from({ length: 5_000 }, (_, at) => at))
    expect(sent.map((one) => one.path)).toEqual(Array.from({ length: 5_000 }, (_, at) => at))
  })

  it('counts a call\'s time limit from when it is sent, not from when it was made', async () => {
    vi.useFakeTimers()
    const held = Array.from({ length: OWN_AT_ONCE }, async () => await call('fs.stat', { path: 'held' }, 15_000))
    let waited = 'waiting'
    const last = call('fs.stat', { path: 'last' }, 15_000).then(() => { waited = 'answered' }, (error: { code: string }) => { waited = error.code })
    await vi.advanceTimersByTimeAsync(14_000)
    for (const one of sent.slice(0, OWN_AT_ONCE)) one.answer()
    await vi.advanceTimersByTimeAsync(14_000)
    expect(waited).toBe('waiting')
    sent[OWN_AT_ONCE]?.answer()
    await vi.advanceTimersByTimeAsync(0)
    await Promise.all([...held, last])
    expect(waited).toBe('answered')
  })

  it('hands on the turn of a call that timed out', async () => {
    vi.useFakeTimers()
    const stuck = Array.from({ length: OWN_AT_ONCE }, async () => await call('fs.stat', { path: 'stuck' }, 1_000).catch((error: { code: string }) => error.code))
    const next = call('fs.stat', { path: 'next' }, 1_000)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await Promise.all(stuck)).toEqual(Array.from({ length: OWN_AT_ONCE }, () => 'timeout'))
    sent[OWN_AT_ONCE]?.answer()
    await expect(next).resolves.toBe('next')
  })

  it('runs listings and whole-file calls two at a time, and lets small calls and a dialog\'s pick go past them', async () => {
    const large = Array.from({ length: LARGE_AT_ONCE + 1 }, async () => await call('fs.readFile', { path: 'big' }, 15_000))
    const small = call('fs.stat', { path: 'small' }, 15_000)
    const pick = call('fs.userSelected', {}, 15_000)
    expect(sent.map((one) => one.method)).toEqual(['fs.readFile', 'fs.readFile', 'fs.stat', 'fs.userSelected'])
    await answerAll()
    await Promise.all([...large, small, pick])
  })
})
