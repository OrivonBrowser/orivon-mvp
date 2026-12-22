// The page's end of the relay (relay-worker.ts): makes the connections a tunnel's Worker asks for with the page's own `fetch` and
// `WebSocket`, which go out through the browser under the integration's grant. The browser decides which addresses may be reached, on the
// address it dials; here a request is only held to the two schemes the client has a use for.
import type { HeaderPairs, RelayPort, ToPage, ToWorker } from './relay-messages.js'

/** The page's own network, as the browser gave it. */
export interface PageNetwork {
  readonly fetch: typeof fetch
  readonly WebSocket: typeof WebSocket
}

export interface Relay {
  /** Ends every connection made for the Worker. A Worker that was ended cannot ask for it, so the page does. */
  close: () => void
}

const ABNORMAL_CLOSURE = 1006

function hasScheme (url: string, scheme: string): boolean {
  return URL.canParse(url) && new URL(url).protocol === scheme
}

const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error)

export function serveRelay (port: RelayPort, network: PageNetwork): Relay {
  const fetches = new Map<number, AbortController>()
  const sockets = new Map<number, WebSocket>()
  let ended = false
  const post = (message: ToWorker, transfer: Transferable[] = []): void => { if (!ended) port.postMessage(message, transfer) }

  async function answer (message: Extract<ToPage, { type: 'fetch' }>): Promise<void> {
    const { id, url, method, headers, body } = message
    const abort = new AbortController()
    fetches.set(id, abort)
    try {
      if (!hasScheme(url, 'https:')) throw new TypeError('the mixnet client may fetch https addresses only')
      const response = await network.fetch(url, { method, headers, signal: abort.signal, ...(body === undefined ? {} : { body }) })
      const bytes = await response.arrayBuffer()
      const pairs: HeaderPairs = [...response.headers.entries()]
      post({ type: 'fetch-answer', id, url: response.url === '' ? url : response.url, status: response.status, statusText: response.statusText, headers: pairs, body: bytes }, [bytes])
    } catch (error) {
      post({ type: 'fetch-failed', id, message: messageOf(error) })
    } finally {
      fetches.delete(id)
    }
  }

  function open ({ id, url, protocols }: Extract<ToPage, { type: 'socket-open' }>): void {
    const refused = (reason: string): void => { post({ type: 'socket-ended', id, code: ABNORMAL_CLOSURE, reason, clean: false, failed: true }) }
    if (!hasScheme(url, 'wss:')) { refused('the mixnet client may open wss addresses only'); return }
    let socket: WebSocket
    try {
      socket = new network.WebSocket(url, [...protocols])
    } catch (error) {
      refused(messageOf(error))
      return
    }
    let failed = false
    socket.binaryType = 'arraybuffer'
    sockets.set(id, socket)
    socket.addEventListener('open', () => { post({ type: 'socket-opened', id, protocol: socket.protocol }) })
    socket.addEventListener('message', (event) => {
      const data = event.data as string | ArrayBuffer
      post({ type: 'socket-message', id, data }, typeof data === 'string' ? [] : [data])
    })
    socket.addEventListener('error', () => { failed = true })
    socket.addEventListener('close', (event) => {
      sockets.delete(id)
      post({ type: 'socket-ended', id, code: event.code, reason: event.reason, clean: event.wasClean, failed })
    })
  }

  port.onmessage = (event) => {
    const message = event.data as ToPage
    if (message.type === 'fetch') void answer(message)
    else if (message.type === 'fetch-abort') fetches.get(message.id)?.abort()
    else if (message.type === 'socket-open') open(message)
    else if (message.type === 'socket-send') sockets.get(message.id)?.send(message.data)
    else sockets.get(message.id)?.close(message.code, message.reason)
  }

  return {
    close: () => {
      ended = true
      port.onmessage = null
      port.close()
      for (const abort of fetches.values()) abort.abort()
      for (const socket of sockets.values()) socket.close()
      fetches.clear()
      sockets.clear()
    }
  }
}
