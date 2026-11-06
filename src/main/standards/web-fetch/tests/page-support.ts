// A page host over answers held in memory: each address maps to what a server would send, every request made is written down, and the person's
// answer and the lookup of a name are whatever a test sets. Nothing here opens a connection.
import type { PageHost } from '../read-page.js'

export interface Served {
  readonly status?: number
  readonly headers?: Record<string, string>
  readonly body?: string | Uint8Array | (() => ReadableStream<Uint8Array>)
}

export interface Sent {
  readonly url: string
  readonly init: RequestInit
}

export interface FakeWeb {
  readonly host: PageHost
  readonly sent: Sent[]
  /** The addresses the person was asked about, in order. */
  readonly asked: string[]
  /** The names looked up, in order. */
  readonly looked: string[]
  serve (url: string, served: Served | Error): void
  /** What a name resolves to; public unless set. A function is asked at each lookup. */
  resolve (name: string, answer: readonly string[] | Error | (() => readonly string[])): void
  /** Sets the person's answer for a website. */
  say (origin: string, yes: boolean): void
}

const PUBLIC = ['93.184.216.34']

export function fakeWeb (): FakeWeb {
  const served = new Map<string, Served | Error>()
  const names = new Map<string, readonly string[] | Error | (() => readonly string[])>()
  const answers = new Map<string, boolean>()
  const sent: Sent[] = []
  const asked: string[] = []
  const looked: string[] = []
  const host: PageHost = {
    fence: {
      resolveHost: async (name) => {
        looked.push(name)
        const answer = names.get(name) ?? PUBLIC
        if (answer instanceof Error) throw answer
        return typeof answer === 'function' ? answer() : answer
      }
    },
    send: async (url, init) => {
      sent.push({ url, init: init ?? {} })
      const found = served.get(url)
      if (found === undefined) throw new Error(`nothing served at ${url}`)
      if (found instanceof Error) throw found
      const body = typeof found.body === 'function' ? found.body() : found.body ?? ''
      return new Response(found.status === 204 || found.status === 304 ? null : body as BodyInit, { status: found.status ?? 200, headers: found.headers ?? { 'content-type': 'text/html; charset=utf-8' } })
    },
    allowed: async (url) => {
      asked.push(url.href)
      return answers.get(url.origin) ?? true
    }
  }
  return {
    host,
    sent,
    asked,
    looked,
    serve: (url, found) => { served.set(url, found) },
    resolve: (name, answer) => { names.set(name, answer) },
    say: (origin, yes) => { answers.set(origin, yes) }
  }
}

/** A body that sends `chunks` and then, when it is not told otherwise, never ends: a page larger than anything a read takes. */
export function endlessBody (chunk: Uint8Array): () => ReadableStream<Uint8Array> {
  return () => new ReadableStream<Uint8Array>({ pull (controller) { controller.enqueue(chunk) } })
}
