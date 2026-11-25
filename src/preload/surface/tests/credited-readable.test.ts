import { describe, expect, it, vi } from 'vitest'
import { installStreamBuilders } from '../main-world-streams.js'
import type { CreditedReadPort, StreamBuilders } from '../main-world-streams.js'
import type { OrivonErrorCode } from '../../../contracts/errors.js'
import { LIMITS } from './main-world-socket.test-helpers.js'

// `creditedReadable` (main-world-streams.ts): the ReadableStream over a port's read half that a socket and the body of an
// `orivon.fetch` read are both built from. The socket's own behaviour through it is held by main-world-socket*.test.ts.

function toOrivonError (code: OrivonErrorCode, options: { message?: string, platformCode?: string } = {}): Error & { code: OrivonErrorCode, platformCode?: string } {
  const error = new Error(options.message ?? `orivon: ${code}`) as Error & { code: OrivonErrorCode, platformCode?: string }
  error.name = 'OrivonError'
  error.code = code
  if (options.platformCode !== undefined) error.platformCode = options.platformCode
  return error
}

function builders (): StreamBuilders {
  const target: Record<PropertyKey, unknown> = {}
  installStreamBuilders(target)
  const make = Reflect.getOwnPropertyDescriptor(target, Symbol.for('orivon.stream-builders'))?.value as (helpers: unknown, limits: unknown) => StreamBuilders
  return make({ toOrivonError, callRevived: async (p: Promise<unknown>) => await p, pageClosed: async (p: Promise<void>) => await p }, LIMITS)
}

/** A port the test feeds by hand, and what the stream reported back to it. */
function fakePort (): CreditedReadPort & { data: (chunk: Uint8Array) => void, end: (code?: OrivonErrorCode, platformCode?: string) => void, credited: number[] } {
  let onData: (chunk: Uint8Array) => void = () => {}
  let onEnd: (code: OrivonErrorCode | undefined, platformCode?: string) => void = () => {}
  const credited: number[] = []
  return {
    onData: (cb) => { onData = cb },
    onReadEnd: (cb) => { onEnd = cb },
    reportConsumed: (n) => { credited.push(n) },
    data: (chunk) => { onData(chunk) },
    end: (code, platformCode) => { onEnd(code, platformCode) },
    credited
  }
}

describe('creditedReadable', () => {
  it('gives the chunks in order and ends cleanly when the read ends', async () => {
    const port = fakePort()
    const { readable } = builders().creditedReadable(port, LIMITS)
    port.data(new Uint8Array([1, 2]))
    port.data(new Uint8Array([3]))
    port.end()

    const reader = readable.getReader()
    expect(await reader.read()).toEqual({ done: false, value: new Uint8Array([1, 2]) })
    expect(await reader.read()).toEqual({ done: false, value: new Uint8Array([3]) })
    expect((await reader.read()).done).toBe(true)
  })

  it('credits the peer for the bytes the consumer has taken, never for those still queued', async () => {
    const port = fakePort()
    const { readable } = builders().creditedReadable(port, LIMITS)
    const total = (): number => port.credited.reduce((a, b) => a + b, 0)
    port.data(new Uint8Array(40))
    port.data(new Uint8Array(60))
    expect(total()).toBe(0)

    const reader = readable.getReader()
    await reader.read()
    expect(total()).toBeLessThanOrEqual(40)
    await reader.read()
    await Promise.resolve()

    expect(total()).toBe(100)
  })

  it('errors the stream with the code and platform code of an abrupt end, and runs the error hook once', async () => {
    const port = fakePort()
    const onError = vi.fn()
    const onSettled = vi.fn()
    const { readable } = builders().creditedReadable(port, LIMITS, { onError, onSettled })

    port.end('reset', 'ECONNRESET')

    await expect(readable.getReader().read()).rejects.toMatchObject({ code: 'reset', platformCode: 'ECONNRESET' })
    expect(onError).toHaveBeenCalledOnce()
    expect(onError.mock.calls[0]?.[0]).toMatchObject({ code: 'reset' })
    expect(onSettled).toHaveBeenCalledOnce()
  })

  it('runs the cancel hook when the consumer cancels, drops what arrives later and credits it at once', async () => {
    const port = fakePort()
    const onCancel = vi.fn()
    const onSettled = vi.fn()
    const { readable } = builders().creditedReadable(port, LIMITS, { onCancel, onSettled })

    await readable.cancel()
    port.data(new Uint8Array(7))
    port.end()

    expect(onCancel).toHaveBeenCalledOnce()
    expect(onSettled).toHaveBeenCalledOnce()
    expect(port.credited).toEqual([7])
  })

  it('settles once however many ways the stream ends: close, fail and a read end after them change nothing', async () => {
    const port = fakePort()
    const onSettled = vi.fn()
    const read = builders().creditedReadable(port, LIMITS, { onSettled })

    read.fail(toOrivonError('closed'))
    read.close()
    read.fail(toOrivonError('timeout'))

    await expect(read.readable.getReader().read()).rejects.toMatchObject({ code: 'closed' })
    expect(onSettled).toHaveBeenCalledOnce()
  })

  it('close() ends a stream the page asked to close, and keeps the chunks already queued', async () => {
    const port = fakePort()
    const read = builders().creditedReadable(port, LIMITS)
    port.data(new Uint8Array([9]))

    read.close()

    const reader = read.readable.getReader()
    expect((await reader.read()).value).toEqual(new Uint8Array([9]))
    expect((await reader.read()).done).toBe(true)
  })

  it('is built from the stream constructors saved at install, not from whatever a page put in their place', () => {
    const make = builders()
    const OriginalReadableStream = globalThis.ReadableStream
    // @ts-expect-error -- a page's replacement, restored in `finally`
    globalThis.ReadableStream = class { constructor () { throw new Error('the page\'s stream') } }
    try {
      expect(make.creditedReadable(fakePort(), LIMITS).readable).toBeInstanceOf(OriginalReadableStream)
    } finally {
      globalThis.ReadableStream = OriginalReadableStream
    }
  })
})
