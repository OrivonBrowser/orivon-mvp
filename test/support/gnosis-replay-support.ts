// Answers recorded from Gnosis Chain's real servers, and a server that gives them back. The beacon routes are keyed by their path and query, the JSON-RPC calls
// by method and parameters, so the client is asked the same questions in a replay as in the recording and gets what the chain said then. Everything the replay was
// asked is kept (`served`, `missed`), which is what lets a test say that a changed answer reached the client and what the client did with it.
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join, resolve } from 'node:path'
import type { WebFetch } from '../../src/protocols/verifier-host/egress.js'
import type { ClientBuild } from '../../src/protocols/verifier-host/protocol.js'
import manifest from '../../resources/gnosis-light-client/gnosis-light-client.json'

/** One answer of a beacon server: the status, the two headers a light-client route carries, and the JSON body. */
export interface RecordedResponse {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly body: unknown
}

/** What the recording asked of the client, and the values the chain answered, which an unchanged replay must give again. */
export interface RecordedReads {
  readonly address: string
  readonly holder: string
  readonly head: number
  readonly logFilter: Readonly<Record<string, unknown>>
  /** A log query over more blocks than the light client is asked for at once, which the host checks in pieces. */
  readonly splitLogFilter: Readonly<Record<string, unknown>>
  /** The key of each request the client made to the server for those pieces, in order (`executionKey`). */
  readonly splitPieces: readonly string[]
  readonly transactionHash: string
  /** The reply of the host to each read, as the recording got it: `ok` replies, and nothing else is recorded. */
  readonly expected: Readonly<Record<string, unknown>>
}

export interface RecordedAnswers {
  readonly format: 'gnosis-answers/1'
  readonly recordedAt: string
  /** The instant the light client's clock stood at while the answers were recorded, in ms: the slot after the newest update's signature. */
  readonly clockMs: number
  /** The finalized block root the client started from. */
  readonly checkpoint: string
  readonly reads: RecordedReads
  /** Beacon routes: the path and query asked, to the answer. */
  readonly consensus: Readonly<Record<string, RecordedResponse>>
  /** JSON-RPC calls: `executionKey` of the request, to the answer without its id. */
  readonly execution: Readonly<Record<string, unknown>>
}

/** A request body as text, however Helios built it (a string, or bytes). */
export function bodyText (body: unknown): string {
  if (typeof body === 'string') return body
  if (body instanceof ArrayBuffer) return new TextDecoder().decode(body)
  if (ArrayBuffer.isView(body)) return new TextDecoder().decode(body)
  return ''
}

/** The key of a JSON-RPC request, or of a batch: the methods and parameters in order, never the id. */
export function executionKey (body: string): string {
  const parsed: unknown = JSON.parse(body)
  const one = (call: unknown): string => {
    const { method, params } = call as { method: string, params?: unknown }
    return `${method} ${JSON.stringify(params ?? [])}`
  }
  return Array.isArray(parsed) ? parsed.map(one).join(' | ') : one(parsed)
}

/** The JSON-RPC answer for `request`, with the id of the call it answers. */
function withId (answer: unknown, request: unknown): unknown {
  if (Array.isArray(request)) return request.map((call, index) => withId((answer as unknown[])[index], call))
  return { jsonrpc: '2.0', id: (request as { id?: unknown }).id, ...(answer as object) }
}

export interface ReplayAnswer {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly text: string
}

/** The replay of one set of answers: what a Gnosis beacon server and execution server give, and a record of what they were asked. */
export class GnosisReplay {
  /** The key of every request answered from the recording, in order. */
  readonly served: string[] = []
  /** The key of every request the recording has no answer for, which is answered with a 404. A test of an unchanged replay requires none. */
  readonly missed: string[] = []

  constructor (readonly answers: RecordedAnswers) {}

  /** The answer to a request, or a 404 naming nothing the recording holds. `route` is the beacon path with its query for a GET, and the JSON-RPC body for a POST. */
  answer (method: string, route: string, body: string): ReplayAnswer {
    if (method === 'GET') {
      const found = this.answers.consensus[route]
      if (found === undefined) return this.#miss(`GET ${route}`)
      this.served.push(`GET ${route}`)
      return { status: found.status, headers: found.headers, text: JSON.stringify(found.body) }
    }
    if (method === 'POST') {
      let key: string
      try {
        key = executionKey(body)
      } catch {
        return this.#miss('POST (not JSON-RPC)')
      }
      const found = this.answers.execution[key]
      if (found === undefined) return this.#miss(`POST ${key}`)
      this.served.push(`POST ${key}`)
      return { status: 200, headers: { 'content-type': 'application/json' }, text: JSON.stringify(withId(found, JSON.parse(body))) }
    }
    return this.#miss(`${method} ${route}`)
  }

  #miss (what: string): ReplayAnswer {
    this.missed.push(what)
    return { status: 404, headers: { 'content-type': 'application/json' }, text: JSON.stringify({ message: 'not recorded' }) }
  }

  /** A fetch for the light client's allowlisted fetch: a request to any address is answered by the recording, by its path or its body. */
  fetch (): WebFetch {
    return async (url, init) => {
      const target = new URL(url)
      const method = init?.method ?? 'GET'
      const answer = this.answer(method, `${target.pathname}${target.search}`, bodyText(init?.body))
      return new Response(answer.text, { status: answer.status, headers: answer.headers })
    }
  }
}

export interface ReplayServer {
  readonly port: number
  readonly close: () => Promise<void>
}

/** Serves whichever replay `current` returns at each request over a socket on loopback: plain HTTP, or HTTPS when `createTlsServer` makes the server. */
export async function serveReplay (current: () => GnosisReplay, createTlsServer?: (handler: Parameters<typeof createServer>[1]) => Server): Promise<ReplayServer> {
  const handler: Parameters<typeof createServer>[1] = (request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    request.on('end', () => {
      const answer = current().answer(request.method ?? 'GET', request.url ?? '/', Buffer.concat(chunks).toString('utf8'))
      response.writeHead(answer.status, answer.headers).end(answer.text)
    })
  }
  const server = createTlsServer === undefined ? createServer(handler) : createTlsServer(handler)
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return {
    port: (server.address() as AddressInfo).port,
    close: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) }
  }
}

/** The recording as its file holds it. */
export async function loadAnswers (): Promise<RecordedAnswers> {
  return JSON.parse(await readFile(join(import.meta.dirname, '../fixtures/gnosis-chain/answers.json'), 'utf8')) as RecordedAnswers
}

/** Whether a run that finds no build of the light client fails (the gate and the release's checks set this) rather than skips the specs that need one. */
export const BUILD_REQUIRED = process.env['ORIVON_REQUIRE_GNOSIS_BUILD'] === '1'

/** The build of the light client: the folder `ORIVON_GNOSIS_LIGHT_CLIENT_DIR` names, else `resources/gnosis-light-client`, with the files the manifest pins. `undefined` when its two files are not there. */
export function gnosisBuild (): ClientBuild | undefined {
  const directory = process.env['ORIVON_GNOSIS_LIGHT_CLIENT_DIR'] ?? resolve(import.meta.dirname, '../../resources/gnosis-light-client')
  return ['index.js', 'index_bg.wasm'].every((file) => existsSync(join(directory, file))) ? { directory, files: manifest.files } : undefined
}

/** Said by the spec that fails when the build is required and absent. */
export const NO_BUILD = 'the files of the Gnosis Chain light client are not in resources/gnosis-light-client or in ORIVON_GNOSIS_LIGHT_CLIENT_DIR: put the three files of the pinned build there (node scripts/fetch-local-nodes.mjs, once the release pins them), or run without ORIVON_REQUIRE_GNOSIS_BUILD'
