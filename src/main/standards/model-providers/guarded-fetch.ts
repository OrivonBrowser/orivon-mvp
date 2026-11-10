// The only way a model request leaves: the `fetch` the browser made for the connection (its own-requests route, or a direct one to a local
// server), held to the connection's address and made to tell what went wrong. It refuses a request for any other origin, never follows a
// redirect, tells the service nothing of this computer that the vendors' client libraries add on their own (their platform, architecture and runtime
// headers), and keeps the status and the start of the body of a response that was not a success, since the library reports a failure as text only.
// That evidence stays in this process: it goes to the failure kind and nowhere else.
import { HostedRefused } from '../../route/hosted-road.js'

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>

/** The shape the library calls its `fetch` with. A request made as a `Request` object is refused: the library makes none, and its method, headers and body would be lost on the way. */
export type LibraryFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

/** The headers a vendor's client library adds to say what computer and runtime it runs on. The service is told the browser's name and no more. */
const PLATFORM_HEADER = /^x-stainless-/

/** The headers of a request as one plain object of lower-case names, without the ones that describe this computer. */
function headersOf (headers: HeadersInit | undefined): Record<string, string> {
  const kept: Record<string, string> = {}
  for (const [name, value] of new Headers(headers).entries()) if (!PLATFORM_HEADER.test(name)) kept[name] = value
  return kept
}

/** How much of an error response is kept. */
const EVIDENCE_BYTES = 4096

/** What the wire showed of the last failed request. */
export interface WireEvidence {
  readonly status?: number
  readonly body?: string
  /** The network layer's own words, when no response came. */
  readonly network?: string
  /** The request was refused for where its server is (`../../route/hosted-road.ts`): this computer, a local network, or an address that could not be told. */
  readonly local?: true
}

export interface GuardedFetch {
  readonly fetch: LibraryFetch
  /** The origin every request is held to. */
  readonly origin: string
  /** What the last request showed when it failed; undefined after a success or before any request. */
  evidence (): WireEvidence | undefined
  /** How many requests went out. */
  count (): number
}

async function head (response: Response): Promise<string> {
  const reader = response.body?.getReader()
  if (reader === undefined) return ''
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (size < EVIDENCE_BYTES) {
      const step = await reader.read()
      if (step.done) break
      chunks.push(step.value)
      size += step.value.byteLength
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  return Buffer.concat(chunks).subarray(0, EVIDENCE_BYTES).toString('utf8')
}

export function guardedFetch (base: Fetch, baseUrl: string): GuardedFetch {
  const origin = new URL(baseUrl).origin
  let last: WireEvidence | undefined
  let sent = 0
  return {
    origin,
    evidence: () => last,
    count: () => sent,
    fetch: async (input, init) => {
      if (input instanceof Request) throw new Error('a model request is made with an address and options')
      const url = typeof input === 'string' ? input : input.href
      if (new URL(url).origin !== origin) throw new Error('a model request is only made to the address of its connection')
      sent += 1
      last = undefined
      let response: Response
      try {
        response = await base(url, { ...init, headers: headersOf(init?.headers), redirect: 'error' })
      } catch (error) {
        last = { network: error instanceof Error ? error.message : 'the request failed', ...(error instanceof HostedRefused && error.reason !== 'unresolved' ? { local: true as const } : {}) }
        throw error
      }
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel().catch(() => undefined)
        last = { status: response.status }
        throw new Error('a model request does not follow a redirect')
      }
      if (!response.ok) last = { status: response.status, body: await head(response.clone()) }
      return response
    }
  }
}
