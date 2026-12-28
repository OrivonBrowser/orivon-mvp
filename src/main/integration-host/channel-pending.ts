// What the channel holds of a call it is answering, and the lookup of the call a request says it is made inside. Plain TypeScript: nothing here reaches the document or the router.
import { fail } from '../../broker/errors.js'
import type { CallContext } from '../../standards/call-context.js'
import type { CallLines } from './channel-progress.js'
import type { InboundStream } from './channel-streams.js'
import type { InboundCall } from './channel-types.js'

/** One call this host is answering: what the document is told of it, and how it ends. */
export interface Pending {
  readonly serves: CallContext
  /** The call as a log line names it: the code the document provided and the function. */
  readonly what: string
  /** Where the lines said of this call go, and the pace they are taken at. */
  readonly lines: CallLines
  /** Aborts when the call ends in any way, which withdraws the calls made inside it. */
  readonly ended: AbortController
  /** Tells the asker's router the answer is proven, when the reply says so. */
  readonly proven: InboundCall['proven']
  /** The way to the server of the call's row, when it serves one another integration brought (`CallRow.endpoint`), and the moment the call must be over: what `row-fetch` is answered with. */
  readonly endpoint: NonNullable<InboundCall['row']>['endpoint']
  readonly deadlineAt: number
  readonly finish: (outcome: { readonly ok: true, readonly value: unknown } | { readonly ok: false, readonly error: unknown }) => void
  /** The integration answered with a stream: the call is over for its asker, whose router now reads the stream, and over for the browser when the stream ends. */
  readonly begin: () => InboundStream
  /** Set by `begin`. */
  inbound: InboundStream | undefined
}

/**
 * The call this host is answering that a request says it is made inside, or undefined when it names none (a call on the integration's own behalf). A request that names a call
 * this host is not answering (one that ended, or one it was never asked) is refused, never made on the integration's own behalf: its own route is the instance's, which is not the
 * route of the call it meant to serve, so a name a tunnelled website asked would leave from this computer. An id it was never given (`serving` at or past `nextId`) is a strike, as a reply to one is.
 */
export function servedCall (pending: ReadonlyMap<number, Pending>, serving: number | undefined, nextId: number, strike: (reason: string) => void): Pending | undefined {
  if (serving === undefined) return undefined
  const held = pending.get(serving)
  if (held !== undefined) return held
  if (serving >= nextId) strike('a request inside a call the browser never made')
  throw fail('closed', 'the call this request was made inside is no longer answered')
}
