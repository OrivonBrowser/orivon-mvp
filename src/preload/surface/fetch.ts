// `orivon.fetch`'s page-facing bridge closure, split out of ./orivon.ts as ./net.ts is. `fetch.open` answers the head of a read; when
// the read has a body, its port arrives separately on PORT_CHANNEL under the descriptor's id, exactly as a socket's does, and this
// file wraps its read half in the closures ./main-world-fetch.ts builds the page's `Response` body from. The port stays here.

import { call, TIMEOUT_MS } from './control-call.js'
import type { OnAbandon } from './control-call.js'
import type { MainWorldFetchBridge, MainWorldFetchHead, MainWorldFetchPayload } from './main-world-bridges.js'
import { socketBridge } from './net.js'
import { createSocketPort } from '../ports/socket.js'
import type { OrivonErrorCode } from '../../contracts/errors.js'
import { toOrivonError } from '../orivon-error.js'

/**
 * What `fetch.open`'s reply carries. Repeated here, not imported from the broker, for the reason ./socket-bridge-result.ts's
 * `SocketDescriptor` is: a preload may not import `src/broker/`.
 */
interface FetchDescriptor {
  /** Names the body's port; present only when `hasBody`. */
  readonly id?: string
  readonly status: number
  readonly statusText: string
  readonly headers: ReadonlyArray<readonly [string, string]>
  readonly url: string
  readonly redirected: boolean
  readonly checked: boolean
  readonly hasBody: boolean
}

const noop = (): void => {}

/** The head the main world builds a `Response` from: the descriptor's fields, copied, with the id left behind. */
function headOf (descriptor: FetchDescriptor): MainWorldFetchHead {
  const answered = typeof descriptor === 'object' && descriptor !== null &&
    typeof descriptor.status === 'number' && typeof descriptor.statusText === 'string' && Array.isArray(descriptor.headers) &&
    typeof descriptor.url === 'string' && typeof descriptor.redirected === 'boolean' && typeof descriptor.checked === 'boolean' && typeof descriptor.hasBody === 'boolean'
  if (!answered) throw toOrivonError('internal', { message: 'orivon.fetch: the browser answered with something else' })
  const headers: Array<readonly [string, string]> = []
  for (const pair of descriptor.headers) if (Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string') headers.push([pair[0], pair[1]])
  return { status: descriptor.status, statusText: descriptor.statusText, headers, url: descriptor.url, redirected: descriptor.redirected, checked: descriptor.checked, hasBody: descriptor.hasBody }
}

/**
 * The one `orivon.fetch` closure handed into the main world. Sends `fetch.open`, which answers once the head has arrived (the broker's
 * `LIMITS.fetchHeadMs` bounds it), then waits for the body's port and wraps its read half. A read with no body, a HEAD one, answers
 * the head alone.
 *
 * What the port sends before the main world has registered its listeners is held and replayed in order, so the first bytes of a body
 * and its end are never lost to the turn between this answer and the stream being built. A port that fails to arrive in time is
 * closed by `../ports/socket-bridge.ts`, which ends the browser's read as `cancel` does.
 */
export async function fetchOpen (payload: MainWorldFetchPayload, onAbandon?: OnAbandon): Promise<MainWorldFetchBridge> {
  const descriptor = await call<FetchDescriptor>('fetch.open', payload, TIMEOUT_MS.fetch, onAbandon)
  const head = headOf(descriptor)
  if (!head.hasBody) return { head, onData: noop, onReadEnd: noop, reportConsumed: noop, cancel: noop }
  if (typeof descriptor.id !== 'string') throw toOrivonError('internal', { message: 'orivon.fetch: the browser sent a body with no port to read it from' })

  const port = createSocketPort({ handleId: descriptor.id, port: await socketBridge.waitForPort(descriptor.id) })
  let dataListener: ((chunk: Uint8Array) => void) | undefined
  let endListener: ((code: OrivonErrorCode | undefined, platformCode?: string) => void) | undefined
  const early: Uint8Array[] = []
  let ended: { code: OrivonErrorCode | undefined, platformCode?: string } | undefined
  port.onData((chunk) => { if (dataListener === undefined) early.push(chunk); else dataListener(chunk) })
  port.onReadEnd((code, platformCode) => {
    if (endListener === undefined) ended = platformCode === undefined ? { code } : { code, platformCode }
    else endListener(code, platformCode)
    // Nothing more arrives after the end: the local listener and the port go with it.
    port.dispose()
  })

  return {
    head,
    onData: (listener) => {
      dataListener = listener
      for (const chunk of early.splice(0)) listener(chunk)
    },
    onReadEnd: (listener) => {
      endListener = listener
      if (ended !== undefined) listener(ended.code, ended.platformCode)
    },
    reportConsumed: port.reportConsumed,
    cancel: () => { port.dispose() }
  }
}
