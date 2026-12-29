import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// control-call.ts imports ipcRenderer from 'electron' at module scope, which
// plain Node cannot provide -- the same mock surface/tests/orivon.test.ts uses.
const invoke = vi.fn()
vi.mock('electron', () => ({ ipcRenderer: { invoke: (...args: unknown[]) => invoke(...args) } }))

const { call, reserveRequestId, sendCancel, TIMEOUT_MS } = await import('../control-call.js')
const { LIMITS } = await import('../../../contracts/index.js')
const { LARGE_AT_ONCE, OWN_AT_ONCE } = await import('../../../shared/file-turns.js')
const { EAGER_WRITE_BYTES, EAGER_WRITES } = await import('../control-call.js')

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

  it('waits for a file as long as the browser takes to answer', async () => {
    vi.useFakeTimers()
    let came = 'waiting'
    const one = call('fs.stat', { path: 'slow' }, TIMEOUT_MS.fs).then(() => { came = 'answered' }, (error: { code: string }) => { came = error.code })
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(came).toBe('waiting')
    sent[0]?.answer()
    await one
    expect(came).toBe('answered')
  })

  it('fails a call whose answer was lost once the browser says that it does not have it, and no other', async () => {
    vi.useFakeTimers()
    // A module of its own: the timer that asks is armed once for all calls, by another test's clock in the shared one.
    vi.resetModules()
    const fresh = await import('../control-call.js')
    const outcome = async (path: string): Promise<string> => await fresh.call('fs.stat', { path }, TIMEOUT_MS.fs).then(() => 'answered', (error: { code: string }) => error.code)
    const [kept, lost] = [outcome('kept'), outcome('lost')]
    const ids = invoke.mock.calls.slice(-2).map(([, envelope]) => (envelope as { id: string }).id)
    invoke.mockImplementationOnce(async (_channel: string, envelope: { id: string }) => ({ id: envelope.id, ok: true, result: [ids[1]] }))
    await vi.advanceTimersByTimeAsync(15_000)
    expect(invoke.mock.calls.at(-1)?.[1]).toMatchObject({ method: 'fs.alive', payload: { requestIds: ids } })
    expect(await lost).toBe('internal')
    sent[0]?.answer()
    expect(await kept).toBe('answered')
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

describe('call() -- a whole-file write is sent in the turn it was asked', () => {
  type Sent = { method: string, path: unknown, answer: () => void }
  let sent: Sent[] = []

  beforeEach(() => {
    sent = []
    invoke.mockImplementation(async (_channel: string, envelope: { id: string, method: string, payload: { path?: unknown } }) =>
      await new Promise((resolve) => { sent.push({ method: envelope.method, path: envelope.payload.path, answer: () => { resolve({ id: envelope.id, ok: true }) } }) }))
  })

  const settled = async (): Promise<void> => { await new Promise<void>((resolve) => { setImmediate(resolve) }) }
  const answerAll = async (): Promise<void> => {
    for (let next = 0; next < sent.length; next += 1) {
      sent[next]?.answer()
      await settled()
    }
  }
  const write = async (path: string, data = new Uint8Array(1)): Promise<void> => { await call('fs.writeFile', { path, data }, 15_000) }
  const paths = (): unknown[] => sent.map((one) => one.path)

  it('sends every one at once, in the order asked, for a page that will not return to its event loop', async () => {
    const calls = ['a', 'b', 'a', 'c', 'd'].map(async (path) => await write(path))
    expect(paths()).toEqual(['a', 'b', 'a', 'c', 'd'])
    await answerAll()
    await Promise.all(calls)
  })

  it('holds back what is past the number sent at once, and sends it as earlier ones are answered', async () => {
    const calls = Array.from({ length: EAGER_WRITES + 3 }, async (_, at) => await write(String(at)))
    expect(sent).toHaveLength(EAGER_WRITES)
    await answerAll()
    await Promise.all(calls)
    expect(paths()).toEqual(Array.from({ length: EAGER_WRITES + 3 }, (_, at) => String(at)))
  })

  it('holds back what is past the bytes sent at once, counting the buffer a view keeps alive', async () => {
    const view = new Uint8Array(1)
    Object.defineProperty(view, 'buffer', { value: { byteLength: EAGER_WRITE_BYTES / 2 } })
    const calls = [write('a', view), write('b', view), write('c'), write('d')]
    expect(paths()).toEqual(['a', 'b'])
    await answerAll()
    await Promise.all(calls)
    expect(paths()).toEqual(['a', 'b', 'c', 'd'])
  })

  it('sends a write alone whatever its size', async () => {
    const huge = new Uint8Array(1)
    Object.defineProperty(huge, 'buffer', { value: { byteLength: EAGER_WRITE_BYTES * 2 } })
    const one = write('a', huge)
    expect(paths()).toEqual(['a'])
    await answerAll()
    await one
  })

  it('does not let a write overtake a call that is waiting for its turn', async () => {
    const stats = Array.from({ length: OWN_AT_ONCE + 1 }, async (_, at) => await call('fs.stat', { path: `s${at}` }, 15_000))
    const last = write('a')
    expect(paths()).toHaveLength(OWN_AT_ONCE)
    await answerAll()
    await Promise.all([...stats, last])
    expect(paths().slice(OWN_AT_ONCE)).toEqual([`s${OWN_AT_ONCE}`, 'a'])
  })

  it('keeps reads waiting in the page while writes sent past their turns are unanswered', async () => {
    const writes = ['a', 'b', 'c'].map(async (path) => await write(path))
    const read = call('fs.readFile', { path: 'r' }, 15_000)
    const stat = call('fs.stat', { path: 's' }, 15_000)
    expect(paths()).toEqual(['a', 'b', 'c', 's'])
    sent[0]?.answer()
    await settled()
    expect(paths()).not.toContain('r')
    await answerAll()
    await Promise.all([...writes, read, stat])
    expect(paths()).toContain('r')
  })
})
