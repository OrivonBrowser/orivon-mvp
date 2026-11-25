import { describe, expect, it, vi } from 'vitest'
import { guardedBody } from '../read-body.js'
import type { BodyEnds } from '../read-body.js'

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

function ends (overrides: Partial<BodyEnds> & { controller?: AbortController } = {}): BodyEnds & { controller: AbortController, stopped: number, done: ReturnType<typeof vi.fn> } {
  const controller = overrides.controller ?? new AbortController()
  const done = vi.fn()
  const state = { stopped: 0 }
  return Object.defineProperty({
    idleMs: 1_000, signal: controller.signal, pageLeft: () => false, stop: () => { state.stopped += 1; controller.abort() }, done, controller, ...overrides
  }, 'stopped', { get: () => state.stopped }) as BodyEnds & { controller: AbortController, stopped: number, done: ReturnType<typeof vi.fn> }
}

describe('the body a page reads', () => {
  it('is the bytes of the stream, in order, then its end, and the end is told once', async () => {
    const control = ends()
    const reader = guardedBody(new ReadableStream<Uint8Array>({ start (controller) { controller.enqueue(bytes('a')); controller.enqueue(bytes('b')); controller.close() } }), control).getReader()
    expect(Buffer.from((await reader.read()).value ?? []).toString()).toBe('a')
    expect(Buffer.from((await reader.read()).value ?? []).toString()).toBe('b')
    expect((await reader.read()).done).toBe(true)
    expect(control.done).toHaveBeenCalledTimes(1)
  })

  it('is read from the stream only as the page asks', async () => {
    let pulls = 0
    const body = guardedBody(new ReadableStream<Uint8Array>({ pull (controller) { pulls += 1; controller.enqueue(bytes('x')) } }, { highWaterMark: 0 }), ends())
    await new Promise((resolve) => { setTimeout(resolve, 10) })
    expect(pulls).toBe(0)
    await body.getReader().read()
    expect(pulls).toBe(1)
  })

  it('errors reset when the stream fails, closed when the page had left, and timeout after silence from the peer', async () => {
    const failing = (): ReadableStream<Uint8Array> => new ReadableStream<Uint8Array>({ start (controller) { controller.error(new Error('broken')) } })
    await expect(guardedBody(failing(), ends()).getReader().read()).rejects.toMatchObject({ code: 'reset' })
    await expect(guardedBody(failing(), ends({ pageLeft: () => true })).getReader().read()).rejects.toMatchObject({ code: 'closed' })
    const quiet = ends({ idleMs: 20 })
    await expect(guardedBody(new ReadableStream<Uint8Array>({ start () { /* nothing */ } }), quiet).getReader().read()).rejects.toMatchObject({ code: 'timeout' })
    expect(quiet.stopped).toBe(1)
    expect(quiet.done).toHaveBeenCalledTimes(1)
  })

  it('counts the silence only while the page waits: a page that does not read is not a peer that is silent', async () => {
    const control = ends({ idleMs: 20 })
    const body = guardedBody(new ReadableStream<Uint8Array>({ pull (controller) { controller.enqueue(bytes('x')) } }, { highWaterMark: 0 }), control)
    const reader = body.getReader()
    await reader.read()
    await new Promise((resolve) => { setTimeout(resolve, 60) })
    expect(control.stopped).toBe(0)
    expect((await reader.read()).value).toBeDefined()
  })

  it('errors closed at once when the read is ended while the page waits, and stops reading the stream', async () => {
    const control = ends({ pageLeft: () => true })
    const cancelled = vi.fn()
    const reader = guardedBody(new ReadableStream<Uint8Array>({ start () { /* nothing */ }, cancel: cancelled }), control).getReader()
    const waiting = reader.read()
    control.controller.abort()
    await expect(waiting).rejects.toMatchObject({ code: 'closed' })
    await vi.waitFor(() => { expect(cancelled).toHaveBeenCalled() })
  })

  it('ends the request and the stream when the page cancels it', async () => {
    const control = ends()
    const cancelled = vi.fn()
    const body = guardedBody(new ReadableStream<Uint8Array>({ start () { /* nothing */ }, cancel: cancelled }), control)
    await body.cancel()
    expect(control.stopped).toBe(1)
    expect(control.done).toHaveBeenCalledTimes(1)
    expect(cancelled).toHaveBeenCalled()
  })

  it('is already errored when the read had ended before the body was made', async () => {
    const control = ends({ pageLeft: () => true })
    control.controller.abort()
    await expect(guardedBody(new ReadableStream<Uint8Array>({ start () { /* nothing */ } }), control).getReader().read()).rejects.toMatchObject({ code: 'closed' })
  })
})
