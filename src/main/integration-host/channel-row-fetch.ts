// A document's read of the server of a row another integration brought (`row-fetch`), answered while the call that serves the row is in flight. The browser holds the one fetch for it
// (`CallRow.endpoint.fetch`, made by `main/verifier/row-endpoint.ts`: one origin, a path, a read, the owning integration's principal, the call's route) and the document says a path
// and nothing else: it never names an address, a scheme or an origin, so a document cannot reach any server but the row's, nor read for a call that carries none. A read is
// bound to the call by `serving`, ends with it, and its answer is read to the end within `ROW_FETCH.bodyBytes` before anything is sent back, since a document gets data and not a stream of the browser's.
import type { CallRow, OrivonErrorCode } from '../../contracts/index.js'
import { ROW_FETCH, replyCodeOf } from '../../integrations/host-protocol.js'
import type { FromIntegration, RowAsk, ToIntegration } from '../../integrations/host-protocol.js'

type RowFetch = Extract<FromIntegration, { type: 'row-fetch' }>

/** The row as the call message carries it to the document: the id, the integration's own word or the name and origin of the server another integration declared, and never the fetch. */
export function rowAskOf (row: CallRow): RowAsk {
  return { id: row.id, ...(row.own === undefined ? {} : { own: row.own }), ...(row.endpoint === undefined ? {} : { endpoint: { name: row.endpoint.name, origin: row.endpoint.origin } }) }
}

/** The answer headers a document is given: what names the bytes. Anything else a server says stays here. */
const ANSWERED_HEADERS: readonly string[] = ['content-type', 'content-range', 'accept-ranges', 'etag']

/** The code a failed read is reported as: the error's own when it carries one, a refusal of the fence or of a redirect as `denied`, a tunnel that carried nothing as `unreachable`, a call that ended as `closed`. */
function codeOf (error: unknown, signal: AbortSignal): OrivonErrorCode {
  if (signal.aborted) return 'closed'
  const named = typeof error === 'object' && error !== null ? error as { code?: unknown, name?: unknown } : {}
  if (typeof named.code === 'string') return replyCodeOf(named.code)
  if (named.name === 'EgressRefused' || named.name === 'RedirectRefused') return 'denied'
  if (named.name === 'TunnelUnavailable') return 'unreachable'
  return 'unavailable'
}

async function untilAborted<T> (work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    // Still observed: a rejection nobody takes ends the process.
    work.catch(() => {})
    throw Object.assign(new Error('the call ended'), { code: 'closed' })
  }
  let wake: () => void = () => {}
  const ended = new Promise<never>((_resolve, reject) => {
    wake = () => { reject(Object.assign(new Error('the call ended'), { code: 'closed' })) }
    signal.addEventListener('abort', wake, { once: true })
  })
  try {
    return await Promise.race([work, ended])
  } finally {
    signal.removeEventListener('abort', wake)
  }
}

/** The body of `response`, read to its end, or `limit` once it is longer than a document may be handed. */
async function bodyOf (response: Response, signal: AbortSignal): Promise<Uint8Array> {
  if (response.body === null) return new Uint8Array(0)
  const reader = response.body.getReader()
  const stop = (): void => { reader.cancel().catch(() => {}) }
  signal.addEventListener('abort', stop, { once: true })
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (signal.aborted) throw Object.assign(new Error('the call ended'), { code: 'closed' })
      if (done) break
      total += value.byteLength
      if (total > ROW_FETCH.bodyBytes) {
        stop()
        throw Object.assign(new Error('the answer is longer than a reader may be handed'), { code: 'limit' })
      }
      chunks.push(value)
    }
  } finally {
    signal.removeEventListener('abort', stop)
  }
  const whole = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) { whole.set(chunk, at); at += chunk.byteLength }
  return whole
}

export interface RowFetchDeps {
  readonly send: (message: ToIntegration) => boolean
  /** What the call `serving` of this host carries while it is in flight: the fetch of its row's server, the signal that fires when it ends and the moment it must be over. Undefined for a call that is not in flight. */
  readonly callOf: (serving: number) => { readonly endpoint: CallRow['endpoint'], readonly ended: AbortSignal, readonly deadlineAt: number } | undefined
  /** One of the requests the document may make in a burst. */
  readonly takeToken: () => boolean
  readonly strike: (reason: string) => void
  /** Fires when the host is gone. */
  readonly closing: AbortSignal
  readonly now: () => number
}

export interface RowFetches {
  /** Answers one `row-fetch`. Never throws. */
  readonly handle: (message: RowFetch) => void
}

export function createRowFetches (deps: RowFetchDeps): RowFetches {
  const open = new Set<number>()
  const perCall = new Map<number, number>()
  const refuse = (id: number, code: OrivonErrorCode): void => { deps.send({ type: 'row-fetched', id, ok: false, code }) }

  async function run (message: RowFetch, held: NonNullable<ReturnType<RowFetchDeps['callOf']>> & { readonly endpoint: NonNullable<CallRow['endpoint']> }): Promise<void> {
    const limit = Number.isFinite(held.deadlineAt) ? [AbortSignal.timeout(Math.max(0, held.deadlineAt - deps.now()))] : []
    const signal = AbortSignal.any([held.ended, deps.closing, ...limit])
    try {
      const response = await untilAborted(held.endpoint.fetch(message.path, { method: message.method ?? 'GET', ...(message.headers === undefined ? {} : { headers: message.headers }) }), signal)
      const head = message.method === 'HEAD'
      // A HEAD's answer is its headers: whatever body came is let go of, so it holds no connection.
      if (head) await response.body?.cancel().catch(() => undefined)
      const body = head ? new Uint8Array(0) : await bodyOf(response, signal)
      const headers: Array<[string, string]> = []
      for (const name of ANSWERED_HEADERS) {
        const value = response.headers.get(name)
        if (value !== null && value.length <= ROW_FETCH.headerChars) headers.push([name, value])
      }
      deps.send({ type: 'row-fetched', id: message.id, ok: true, status: response.status, statusText: response.statusText.slice(0, 128), headers, body })
    } catch (error) {
      refuse(message.id, codeOf(error, signal))
    }
  }

  return {
    handle: (message) => {
      if (open.has(message.id)) {
        deps.strike('a read with the id of one still in flight')
        refuse(message.id, 'invalid')
        return
      }
      const held = deps.callOf(message.serving)
      // A read is made only inside a call that carries a server: a document has no other way to one.
      if (held?.endpoint === undefined) {
        refuse(message.id, 'denied')
        return
      }
      const count = perCall.get(message.serving) ?? 0
      if (count >= ROW_FETCH.inFlightPerCall || !deps.takeToken()) {
        refuse(message.id, 'limit')
        return
      }
      open.add(message.id)
      perCall.set(message.serving, count + 1)
      run(message, { ...held, endpoint: held.endpoint }).catch(() => { refuse(message.id, 'unavailable') }).finally(() => {
        open.delete(message.id)
        const left = (perCall.get(message.serving) ?? 1) - 1
        if (left > 0) perCall.set(message.serving, left)
        else perCall.delete(message.serving)
      })
    }
  }
}
