import { describe, expect, it, vi } from 'vitest'
import { watchAppRequests, watchedAppRequests } from '../app-request-watch.js'
import type { AppRequestWatcher } from '../app-request-watch.js'

const ORIGIN = 'https://app.eth'
const ask = (path = '/a.js', signal?: AbortSignal): Request => new Request(`${ORIGIN}${path}`, signal === undefined ? {} : { signal })

/** What a watcher heard, in order. */
function watcher (): AppRequestWatcher & { readonly heard: unknown[][] } {
  const heard: unknown[][] = []
  const ids = new Map<string, number>()
  const nameOf = (id: string): number => { if (!ids.has(id)) ids.set(id, ids.size + 1); return ids.get(id) as number }
  return {
    heard,
    asked: (id, request) => { heard.push(['asked', nameOf(id), new URL(request.url).pathname]) },
    received: (id, total) => { heard.push(['received', nameOf(id), total]) },
    ended: (id, how) => { heard.push(['ended', nameOf(id), how]) }
  }
}

describe('watching what an app\'s handler is asked', () => {
  it('passes an answer on as it is while nobody watches the origin', async () => {
    const response = new Response('x')
    const stop = watchAppRequests('https://other.eth', watcher())
    expect(await watchedAppRequests(ORIGIN, async () => response)(ask())).toBe(response)
    stop()
  })

  it('tells of a request, its bytes as they are read and its end with the body, and changes nothing the page gets', async () => {
    const seen = watcher()
    const stop = watchAppRequests(ORIGIN, seen)
    const chunks = [new Uint8Array(3), new Uint8Array(4)]
    const handler = watchedAppRequests(ORIGIN, async () => new Response(new ReadableStream({ pull (controller) { const next = chunks.shift(); if (next === undefined) controller.close(); else controller.enqueue(next) } }), { status: 206, headers: { 'content-type': 'text/javascript', 'content-range': 'bytes 0-6/9' } }))
    const answer = await handler(ask())
    expect(seen.heard[0]).toEqual(['asked', 1, '/a.js'])
    expect(seen.heard.some(([what]) => what === 'ended')).toBe(false)
    expect((await answer.arrayBuffer()).byteLength).toBe(7)
    expect([answer.status, answer.headers.get('content-type'), answer.headers.get('content-range')]).toEqual([206, 'text/javascript', 'bytes 0-6/9'])
    expect(seen.heard.slice(1)).toEqual([['received', 1, 3], ['received', 1, 7], ['ended', 1, { status: 206 }]])
    stop()
  })

  it('tells of an answer with no body, a network error and a handler that throws at once', async () => {
    const seen = watcher()
    const stop = watchAppRequests(ORIGIN, seen)
    await watchedAppRequests(ORIGIN, async () => new Response(null, { status: 204 }))(ask('/none'))
    const error = Response.error()
    expect(await watchedAppRequests(ORIGIN, async () => error)(ask('/error'))).toBe(error)
    await expect(watchedAppRequests(ORIGIN, async () => { throw new Error('broken') })(ask('/throws'))).rejects.toThrow('broken')
    expect(seen.heard.filter(([what]) => what === 'ended')).toEqual([['ended', 1, { status: 204 }], ['ended', 2, 'failed'], ['ended', 3, 'failed']])
    stop()
  })

  it('tells a body the page let go of from one that broke', async () => {
    const seen = watcher()
    const stop = watchAppRequests(ORIGIN, seen)
    const cancelled = vi.fn()
    const left = await watchedAppRequests(ORIGIN, async () => new Response(new ReadableStream({ pull (controller) { controller.enqueue(new Uint8Array(1)) }, cancel: cancelled })))(ask('/left'))
    await left.body?.cancel('gone')
    expect(cancelled).toHaveBeenCalledWith('gone')
    const broken = await watchedAppRequests(ORIGIN, async () => new Response(new ReadableStream({ pull () { throw new Error('cut') } })))(ask('/broken'))
    await expect(broken.arrayBuffer()).rejects.toThrow('cut')
    expect(seen.heard.filter(([what]) => what === 'ended')).toEqual([['ended', 1, 'dropped'], ['ended', 2, 'failed']])
    stop()
  })

  it('hears nothing more once stopped, and a watcher that throws never reaches the page', async () => {
    const seen = watcher()
    const stop = watchAppRequests(ORIGIN, seen)
    stop()
    await watchedAppRequests(ORIGIN, async () => new Response('x'))(ask())
    expect(seen.heard).toEqual([])
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    const off = watchAppRequests(ORIGIN, { asked: () => { throw new Error('mine') }, received: () => {}, ended: () => {} })
    expect(await (await watchedAppRequests(ORIGIN, async () => new Response('fine'))(ask())).text()).toBe('fine')
    expect(said).toHaveBeenCalled()
    off()
    said.mockRestore()
  })
})
