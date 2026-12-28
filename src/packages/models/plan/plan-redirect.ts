// Where the sign-in page sends the person back: one listener on this computer, at the port the redirect names, open only while a sign-in is.
// It takes the first request of a page of its own tab whose address the caller accepts (this sign-in's `state`), answers with one plain page and
// closes. Anything else (another path, another state, another host name, a frame or a script's request) is told there is nothing there.
import type { OrivonNet, TcpServer, TcpSocket } from '../../../contracts/index.js'
import type { SignInTab } from './plan-flow.js'
import { CALLBACK_ORIGIN } from './plan-sign-in.js'
import { utf8 } from './plan-encoding.js'

/** The most of a request that is read before it is dropped. A redirect's request line and headers are far under it. */
const MAX_REQUEST = 64 * 1024
const CALLBACK = new URL(CALLBACK_ORIGIN)

export const ANSWER_PAGE = '<!doctype html><meta charset="utf-8"><title>Sign in with ChatGPT</title><p>Orivon has the answer. You can close this tab.</p>'

/** The listener could not be opened. `taken` when another program holds the port. */
export class ListenFailed extends Error {
  constructor (readonly taken: boolean) { super('the sign-in could not listen for its answer') }
}

export interface RedirectDeps {
  readonly net: Pick<OrivonNet, 'listen'>
  /** Shows the person the sign-in page, in a tab of its own. */
  readonly openPage: (url: string) => void | Promise<void>
}

/** The address a request asks for on this listener, or undefined for one that is not a person's tab arriving at it. */
function addressOf (head: string): string | undefined {
  const [line = '', ...rest] = head.split('\r\n')
  const [method, target, version] = line.split(' ')
  if (method !== 'GET' || target === undefined || !target.startsWith('/') || version?.startsWith('HTTP/1.') !== true) return undefined
  const headers = new Map(rest.map((header) => {
    const colon = header.indexOf(':')
    return [header.slice(0, colon).toLowerCase(), header.slice(colon + 1).trim()] as const
  }))
  if (headers.get('host') !== CALLBACK.host) return undefined
  const destination = headers.get('sec-fetch-dest')
  if (destination !== undefined && destination !== 'document') return undefined
  return `${CALLBACK_ORIGIN}${target}`
}

/** The request line and headers, or undefined when the peer ends first or sends too much. */
async function readHead (reader: ReadableStreamDefaultReader<Uint8Array>): Promise<string | undefined> {
  const decoder = new TextDecoder()
  let text = ''
  while (text.length <= MAX_REQUEST) {
    const { value, done } = await reader.read()
    if (done) return undefined
    text += decoder.decode(value, { stream: true })
    const end = text.indexOf('\r\n\r\n')
    if (end >= 0) return text.slice(0, end)
  }
  return undefined
}

async function answer (socket: TcpSocket, status: string, body: string): Promise<void> {
  const writer = socket.writable.getWriter()
  const head = `HTTP/1.1 ${status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: ${String(utf8(body).length)}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n`
  await writer.write(utf8(head + body))
  await writer.close()
}

async function listen (net: RedirectDeps['net']): Promise<TcpServer> {
  try {
    return await net.listen({ port: Number(CALLBACK.port), scope: 'local' })
  } catch (error) {
    const { code, platformCode } = error as { code?: unknown, platformCode?: unknown }
    throw new ListenFailed(code === 'limit' || platformCode === 'EADDRINUSE')
  }
}

export function createRedirectTab (deps: RedirectDeps): SignInTab {
  return {
    async open (url, matches, signal) {
      if (signal.aborted) return undefined
      const server = await listen(deps.net)
      const sockets = new Set<TcpSocket>()
      let settle: (address: string | undefined) => void = () => {}
      const arrived = new Promise<string | undefined>((resolve) => { settle = resolve })
      let taken = false
      const cancel = (): void => { settle(undefined) }
      signal.addEventListener('abort', cancel)

      async function serve (socket: TcpSocket): Promise<void> {
        sockets.add(socket)
        const reader = socket.readable.getReader()
        try {
          const head = await readHead(reader)
          const address = head === undefined ? undefined : addressOf(head)
          if (address === undefined || taken || !matches(address)) {
            await answer(socket, '404 Not Found', '')
            return
          }
          taken = true
          await answer(socket, '200 OK', ANSWER_PAGE).catch(() => undefined)
          settle(address)
        } catch {
          // A connection that breaks is one request less; the sign-in goes on.
        } finally {
          sockets.delete(socket)
          await socket.close().catch(() => undefined)
        }
      }

      const connections = server.connections.getReader()
      try {
        void (async () => {
          for (;;) {
            const { value, done } = await connections.read()
            if (done) break
            void serve(value)
          }
        })().then(cancel, cancel)
        if (signal.aborted) return undefined
        await deps.openPage(url)
        return await arrived
      } finally {
        signal.removeEventListener('abort', cancel)
        await connections.cancel().catch(() => undefined)
        await server.close().catch(() => undefined)
        await Promise.all([...sockets].map(async (socket) => { await socket.close().catch(() => undefined) }))
      }
    }
  }
}
