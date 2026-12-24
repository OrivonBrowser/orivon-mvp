// The requests an app's own handler answers, for whoever is showing a person how the app loads: the browser's network events never report a
// request a protocol handler answers. An origin nobody watches costs nothing, and its answers are passed on as they are.
import type { AppRequestHandler } from '../serve/serve.js'

/** How one request ended: answered in full with `status`, dropped by the page, or failed. */
export type AppRequestEnd = { readonly status: number } | 'dropped' | 'failed'

export interface AppRequestWatcher {
  /** `id` is the request's own, for the two calls below. */
  readonly asked: (id: string, request: Request) => void
  /** The bytes of the answer so far, in all. */
  readonly received: (id: string, total: number) => void
  readonly ended: (id: string, how: AppRequestEnd) => void
}

const watchers = new Map<string, Set<AppRequestWatcher>>()
let nextId = 1

/** Tells `watcher` of every request the handler of `origin` (as the URL parser spells it) is asked from now on. Returns the way to stop. */
export function watchAppRequests (origin: string, watcher: AppRequestWatcher): () => void {
  const set = watchers.get(origin) ?? new Set()
  watchers.set(origin, set)
  set.add(watcher)
  return () => {
    set.delete(watcher)
    if (set.size === 0 && watchers.get(origin) === set) watchers.delete(origin)
  }
}

/** `response` with its body counted as it is read: the end is the body's, not the answer's. */
function counted (response: Response, received: (total: number) => void, tellEnd: (how: AppRequestEnd) => void): Response {
  let over = false
  /** Once: a body let go of ends its read as well. */
  const ended = (how: AppRequestEnd): void => {
    if (over) return
    over = true
    tellEnd(how)
  }
  if (response.type === 'error') { ended('failed'); return response }
  const reader = response.body?.getReader()
  if (reader === undefined) { ended({ status: response.status }); return response }
  let total = 0
  const body = new ReadableStream<Uint8Array>({
    async pull (controller) {
      try {
        const next = await reader.read()
        if (next.done) {
          ended({ status: response.status })
          controller.close()
          return
        }
        total += next.value.byteLength
        received(total)
        controller.enqueue(next.value)
      } catch (error) {
        ended('failed')
        controller.error(error)
      }
    },
    async cancel (reason) {
      ended('dropped')
      await reader.cancel(reason)
    }
  })
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers })
}

/** `handler`, telling the watchers of `origin` of what it is asked while there are any. */
export function watchedAppRequests (origin: string, handler: AppRequestHandler): AppRequestHandler {
  return async (request) => {
    const listening = watchers.get(origin)
    if (listening === undefined) return await handler(request)
    const heard = [...listening]
    const id = `app-${String(nextId++)}`
    /** A watcher's fault is its own: the page's answer does not wait on it. */
    const tell = (call: (watcher: AppRequestWatcher) => void): void => {
      for (const watcher of heard) {
        try { call(watcher) } catch (error) { console.error('[loader] a watcher of an app\'s requests failed:', error) }
      }
    }
    tell((watcher) => { watcher.asked(id, request) })
    try {
      return counted(await handler(request), (total) => { tell((watcher) => { watcher.received(id, total) }) }, (how) => { tell((watcher) => { watcher.ended(id, how) }) })
    } catch (error) {
      tell((watcher) => { watcher.ended(id, request.signal.aborted ? 'dropped' : 'failed') })
      throw error
    }
  }
}
