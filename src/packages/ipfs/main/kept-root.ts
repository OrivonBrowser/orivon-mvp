// Whether a site keeps a folder, asked of the IPFS code's `pins` the way the site itself would ask it: the router takes the call as the caller's own, so the answer is the list of the space the node keeps for
// that site, from whichever provider answers the store group in the person's order. The folder a page imports lands in that space and nowhere else (`../node/keep.ts`), so no other list says it. Plain
// TypeScript, no Electron.
import { fail } from '../../../broker/errors.js'
import type { UseRouter } from '../../../broker/use-contracts.js'

/** Whom the ask is made for, and how long it may take: the fields of the call the browser's own publish flow serves. */
export interface KeepAsk {
  /** The principal that keeps the folder: the site whose call the flow serves. */
  readonly caller: string
  /** The origin whose route the call follows, when it is not the caller's own. */
  readonly origin?: string | undefined
  /** The tab the call came from, whose tunnel the call follows. */
  readonly sender?: number | undefined
  /** Milliseconds the flow has left. */
  readonly ms: number
  readonly signal?: AbortSignal | undefined
}

/** Whether `cid` is a root `ask.caller` keeps. A router that cannot say rejects `unavailable`: never "not kept". */
export type KeepsRoot = (ask: KeepAsk, cid: string) => Promise<boolean>

const CODE = 'IPFS_0_2'
const LIST = 'pins'

/** The refusals a provider gives for a call that is no business of the caller: nothing is kept for it. Every other end leaves the question open. */
const NOTHING_KEPT = new Set(['denied', 'invalid'])

/** The root list of `ask.caller`, asked through `router` as the caller asks it. */
export function keepsRootThrough (router: Pick<UseRouter, 'call'>, now: () => number = Date.now): KeepsRoot {
  return async (ask, cid) => {
    const never = new AbortController().signal
    const answer = await router.call({
      caller: ask.caller,
      ...(ask.origin === undefined ? {} : { onBehalfOf: ask.origin }),
      ...(ask.sender === undefined ? {} : { sender: ask.sender }),
      depth: 1,
      deadlineAt: now() + Math.max(1, ask.ms),
      code: CODE,
      fn: LIST,
      args: []
    }, ask.signal ?? never).catch((error: unknown) => {
      const code = (error as { code?: unknown } | null)?.code
      if (typeof code === 'string' && NOTHING_KEPT.has(code)) return []
      throw fail('unavailable', 'no provider can answer this call now')
    })
    return Array.isArray(answer) && answer.includes(cid)
  }
}
