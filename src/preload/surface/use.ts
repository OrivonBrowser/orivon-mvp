// `orivon.use`'s bridge closures, in the isolated world: one `use.request` round trip and one `use.call` round trip. The
// handles the page holds are built from the first's answer in the main world (./main-world-socket.ts), which checks every
// name again, because this answer is plain data the main process composed and nothing here has vetted it.

import { call, TIMEOUT_MS } from './control-call.js'
import type { OnAbandon } from './control-call.js'
import type { MainWorldCodeSpec } from './main-world-bridges.js'

/** One entry per code asked, in order; null when the person granted none of its groups or nothing provides it. */
export async function useRequestBridge (codes: readonly string[], groups?: readonly string[]): Promise<ReadonlyArray<MainWorldCodeSpec | null>> {
  return await call('use.request', groups === undefined ? { codes } : { codes, groups }, TIMEOUT_MS.useAsk)
}

/**
 * One function of one granted code. The page names no origin and no deadline: the browser derives the first from the
 * frame and sets the second from the standard. `onAbandon` registers the withdrawal of the pending call, which sends
 * `use.cancel` for it (./control-call.ts's `call`).
 */
export async function useCallBridge (code: string, fn: string, args: readonly unknown[], onAbandon?: OnAbandon): Promise<unknown> {
  return await call('use.call', { code, fn, args }, TIMEOUT_MS.useCall, onAbandon)
}
