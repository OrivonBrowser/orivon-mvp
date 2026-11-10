// `orivon.use`'s bridge closures, in the isolated world: one `use.request` round trip and one `use.call` round trip. The
// handles the page holds are built from the first's answer in the main world (./main-world-socket.ts), which checks every
// name again, because this answer is plain data the main process composed and nothing here has vetted it.

import { CONTROL_CHANNEL } from '../../main/channels.js'
import { call, reserveRequestId, sendCancel, TIMEOUT_MS } from './control-call.js'
import type { OnAbandon } from './control-call.js'
import type { MainWorldCodeSpec } from './main-world-bridges.js'
import type { StreamSource } from './main-world-code-stream.js'

/**
 * One entry per code asked, in order; null when the person granted none of its groups or nothing provides it. With `ask` false the browser opens no
 * question and answers from what the site already holds, so a null may also be a code nobody has been asked about yet.
 */
export async function useRequestBridge (codes: readonly string[], groups?: readonly string[], ask = true): Promise<ReadonlyArray<MainWorldCodeSpec | null>> {
  const payload = { codes, ...(groups === undefined ? {} : { groups }), ...(ask ? {} : { ask: false }) }
  return await call('use.request', payload, TIMEOUT_MS.useAsk)
}

/**
 * One function of one granted code. The page names no origin and no deadline: the browser derives the first from the
 * frame and sets the second from the standard. `onAbandon` registers the withdrawal of the pending call, which sends
 * `use.cancel` for it (./control-call.ts's `call`).
 */
export async function useCallBridge (code: string, fn: string, args: readonly unknown[], onAbandon?: OnAbandon): Promise<unknown> {
  return await call('use.call', { code, fn, args }, TIMEOUT_MS.useCall, onAbandon)
}

/**
 * One function of one granted code that streams its result (`use.stream`), as the closures a `CodeStream` is built from in the main world
 * (./main-world-code-stream.ts). The request that opens the stream starts at once; each read (`use.next`) waits for it and asks for one item,
 * so the browser reads its provider only as fast as the page reads. `cancel` ends the stream, a request still waiting for its first item included.
 */
export function useStreamBridge (code: string, fn: string, args: readonly unknown[]): StreamSource {
  const requestId = reserveRequestId()
  const opened = call<undefined>('use.stream', { code, fn, args }, TIMEOUT_MS.useStream, undefined, requestId)
  // A failure to open is told to the first read, and an unread one raises no unhandled rejection.
  opened.catch(() => {})
  return {
    next: async () => {
      await opened
      return await call<{ done: boolean, value: unknown }>('use.next', { requestId }, TIMEOUT_MS.useNext)
    },
    cancel: () => { sendCancel(CONTROL_CHANNEL, 'use.cancel', requestId) }
  }
}
