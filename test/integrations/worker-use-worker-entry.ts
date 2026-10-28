// Bundled against the shim by ./e2e-use-worker.test.ts as the Web3site's /worker.js: a Worker with an `orivon` of the shape a
// forked child or a thread gets, whose port the page serves. It asks `orivon.use` and calls a handle's functions on request and
// answers each request with plain data, so the spec reads what a Worker saw.
import { createOrivonClient } from '../../src/shim/worker/orivon-client.js'

/** What the Worker saw of one handle: the names of its functions and the shape it was handed to it in. */
export interface SeenHandle { readonly code: string, readonly functions: readonly string[], readonly frozen: boolean, readonly noPrototype: boolean, readonly thenable: boolean }

export type WorkerAsk =
  | { readonly use: string | readonly string[], readonly groups?: readonly string[] }
  | { readonly call: { readonly index: number, readonly name: string, readonly args: readonly unknown[] } }
export type WorkerRequest = WorkerAsk & { readonly id: number }

/** `handles` answers a `use` (a lone code answers a one-entry list); `value` answers a `call`; `error` is the code the Worker's call rejected with. */
export type WorkerReply =
  | { readonly id: number, readonly handles: ReadonlyArray<SeenHandle | null>, readonly list: boolean, readonly listFrozen: boolean }
  | { readonly id: number, readonly value: unknown }
  | { readonly id: number, readonly error: string }

type Handle = Record<string, (...args: unknown[]) => Promise<unknown>>
type Use = (codes: string | readonly string[], options?: { groups: readonly string[] }) => Promise<Handle | ReadonlyArray<Handle | null> | null>

let use: Use | undefined
let held: ReadonlyArray<Handle | null> = []

const seen = (handle: Handle | null): SeenHandle | null => handle === null
  ? null
  : { code: String(handle['code']), functions: Object.keys(handle).filter((name) => name !== 'code'), frozen: Object.isFrozen(handle), noPrototype: Object.getPrototypeOf(handle) === null, thenable: 'then' in handle }

async function answer (request: WorkerRequest): Promise<WorkerReply> {
  if ('use' in request) {
    if (use === undefined) return { id: request.id, error: 'no orivon' }
    const answered = await use(request.use, request.groups === undefined ? undefined : { groups: request.groups })
    const list = Array.isArray(answered)
    held = list ? answered as Array<Handle | null> : [answered as Handle | null]
    return { id: request.id, handles: held.map(seen), list, listFrozen: Object.isFrozen(answered) }
  }
  const handle = held[request.call.index]
  const fn = handle?.[request.call.name]
  if (typeof fn !== 'function') return { id: request.id, error: 'no such function' }
  return { id: request.id, value: await fn(...request.call.args) }
}

self.onmessage = (event: MessageEvent<WorkerRequest | { readonly orivon: MessagePort }>) => {
  if ('orivon' in event.data) {
    use = (createOrivonClient(event.data.orivon) as unknown as { use: Use }).use
    return
  }
  const request = event.data
  answer(request).then((reply) => { self.postMessage(reply) }, (error: unknown) => { self.postMessage({ id: request.id, error: (error as { code?: string }).code ?? String(error) }) })
}
