// `orivon.use`'s bridge closures, in the isolated world: one `use.request` round trip and one `use.call` round trip. The
// handles the page holds are built from the first's answer in the main world (./main-world-socket.ts), which checks every
// name again, because this answer is plain data the main process composed and nothing here has vetted it.

import { CONTROL_CHANNEL, NO_BUDGET } from '../../main/channels.js'
import { call, reserveRequestId, sendCancel, TIMEOUT_MS } from './control-call.js'
import type { OnAbandon } from './control-call.js'
import type { MainWorldCodeSpec } from './main-world-bridges.js'
import type { StreamSource } from './main-world-code-stream.js'

/** What `use.request` answered for one code: the spec the main world builds a handle from, and the names the browser said declare no deadline. */
interface AnsweredSpec extends MainWorldCodeSpec {
  readonly noDeadline?: readonly string[]
}

/**
 * The functions each code has that declare no deadline, as the browser last said, per code. Held here in the isolated world: the main world's
 * handle calls through `useCallBridge`, which reads it, and the page can reach neither the map nor the budget a call carries.
 */
const unbounded = new Map<string, Set<string>>()

function remember (spec: AnsweredSpec): MainWorldCodeSpec {
  const { noDeadline, ...visible } = spec
  const names = unbounded.get(spec.code) ?? new Set<string>()
  for (const name of spec.functions) {
    if (noDeadline?.includes(name) === true) names.add(name)
    else names.delete(name)
  }
  unbounded.set(spec.code, names)
  return visible
}

/**
 * One entry per code asked, in order; null when the person granted none of its groups or nothing provides it. With `ask` false the browser opens no
 * question and answers from what the site already holds, so a null may also be a code nobody has been asked about yet. The question carries no budget
 * of the page's: it ends when the person answers or the page leaves.
 */
export async function useRequestBridge (codes: readonly string[], groups?: readonly string[], ask = true): Promise<ReadonlyArray<MainWorldCodeSpec | null>> {
  const payload = { codes, ...(groups === undefined ? {} : { groups }), ...(ask ? {} : { ask: false }) }
  const specs = await call<ReadonlyArray<AnsweredSpec | null>>('use.request', payload, TIMEOUT_MS.useAsk)
  return Array.isArray(specs) ? specs.map((spec) => spec === null || typeof spec !== 'object' ? null : remember(spec)) : specs
}

/**
 * One function of one granted code. The page names no origin and no deadline: the browser derives the first from the
 * frame and sets the second from the standard. A function the standard gives no deadline, an Account's, carries no budget of the
 * page's either (`NO_BUDGET`), so the call lasts for as long as its Account takes; the browser still ends it when the page withdraws it
 * or the grant is taken back. Any other function keeps `useCall`'s budget, which is over the longest deadline the browser sets. `onAbandon`
 * registers the withdrawal of the pending call, which sends `use.cancel` for it (./control-call.ts's `call`).
 */
export async function useCallBridge (code: string, fn: string, args: readonly unknown[], onAbandon?: OnAbandon): Promise<unknown> {
  const budget = unbounded.get(code)?.has(fn) === true ? NO_BUDGET : TIMEOUT_MS.useCall
  return await call('use.call', { code, fn, args }, budget, onAbandon)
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
