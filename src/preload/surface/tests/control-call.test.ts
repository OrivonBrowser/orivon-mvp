import { beforeEach, describe, expect, it, vi } from 'vitest'

// control-call.ts imports ipcRenderer from 'electron' at module scope, which
// plain Node cannot provide -- the same mock surface/tests/orivon.test.ts uses.
const invoke = vi.fn()
vi.mock('electron', () => ({ ipcRenderer: { invoke: (...args: unknown[]) => invoke(...args) } }))

const { call, reserveRequestId, sendCancel, TIMEOUT_MS } = await import('../control-call.js')
const { LIMITS } = await import('../../../contracts/index.js')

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
