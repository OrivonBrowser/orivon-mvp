// Helios reaches the network through the process's one global `fetch`, and a request names no client, so one dispatcher stands
// there and hands each request to the lane of the server it names. Each light client adds its own lane.

import type { WebFetch } from '../egress.js'

/** What Helios is told to call the two servers, and the server each name stands for. */
export interface Lane {
  readonly execution: string
  readonly consensus: string
  /** A request under `consensus`, asked of the beacon servers in turn. */
  readonly viaConsensus: WebFetch
  /** The execution RPC, tried endpoint by endpoint; replaced when a server is found to be on another chain. */
  viaExecution: WebFetch
}

/** `globalThis.fetch` once Helios's requests are told apart by the server they name: one lane per light client. */
interface Dispatcher {
  (input: string | URL | Request, init?: RequestInit): Promise<Response>
  lanes: Lane[]
}

export function dispatcher (): Dispatcher {
  const existing = globalThis.fetch as Partial<Dispatcher>
  if (existing.lanes !== undefined) return existing as Dispatcher
  const nodeFetch = globalThis.fetch
  const lanes: Lane[] = []
  const dispatch = (async (input: string | URL | Request, init?: RequestInit) => {
    // Helios loads its own WASM from a data: URL through fetch; that never touches the network.
    const request = new Request(input, init)
    if (request.url.startsWith('data:application/wasm')) return await nodeFetch(request)
    // Its RPC calls arrive as Request objects: method, headers and body live on the Request, not in init.
    const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer()
    const forwarded: RequestInit = { method: request.method, headers: Object.fromEntries(request.headers), ...(body === undefined ? {} : { body }), signal: request.signal }
    const execution = lanes.find((lane) => request.url === lane.execution || request.url === `${lane.execution}/`)
    const consensus = lanes.find((lane) => request.url === lane.consensus || request.url.startsWith(`${lane.consensus}/`))
    let response: Response
    if (execution !== undefined) response = await execution.viaExecution(request.url, forwarded)
    else if (consensus !== undefined) response = await consensus.viaConsensus(request.url, forwarded)
    // Helios is only ever given the names of a lane, so any other address is refused rather than handed to a lane that might send it elsewhere.
    else throw new Error(`the light client asked for ${new URL(request.url).origin}, which no client of this process uses`)
    // Electron's net.fetch leaves url empty; Helios parses it, and throws from inside its WASM, ending the process.
    if (response.url === '') Object.defineProperty(response, 'url', { value: request.url })
    return response
  }) as Dispatcher
  dispatch.lanes = lanes
  globalThis.fetch = dispatch as typeof globalThis.fetch
  return dispatch
}
