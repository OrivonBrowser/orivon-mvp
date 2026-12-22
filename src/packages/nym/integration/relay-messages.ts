// What the tunnel's Worker and its page say to each other about the client's own connections (relay-worker.ts, relay-page.ts): plain
// data over one MessagePort, each request under an id the Worker picks.

/** Header names and values in the order they were set. */
export type HeaderPairs = Array<[string, string]>

export type ToPage =
  | { readonly type: 'fetch', readonly id: number, readonly url: string, readonly method: string, readonly headers: HeaderPairs, readonly body?: ArrayBuffer }
  | { readonly type: 'fetch-abort', readonly id: number }
  | { readonly type: 'socket-open', readonly id: number, readonly url: string, readonly protocols: readonly string[] }
  | { readonly type: 'socket-send', readonly id: number, readonly data: string | ArrayBuffer | Blob }
  | { readonly type: 'socket-close', readonly id: number, readonly code?: number, readonly reason?: string }

export type ToWorker =
  | { readonly type: 'fetch-answer', readonly id: number, readonly url: string, readonly status: number, readonly statusText: string, readonly headers: HeaderPairs, readonly body: ArrayBuffer | null }
  | { readonly type: 'fetch-failed', readonly id: number, readonly message: string }
  | { readonly type: 'socket-opened', readonly id: number, readonly protocol: string }
  | { readonly type: 'socket-message', readonly id: number, readonly data: string | ArrayBuffer }
  /** `failed`: the connection was never opened or dropped, so the socket's `error` comes before its `close`. */
  | { readonly type: 'socket-ended', readonly id: number, readonly code: number, readonly reason: string, readonly clean: boolean, readonly failed: boolean }

/** The part of a MessagePort both sides use. */
export interface RelayPort {
  onmessage: ((event: MessageEvent) => void) | null
  postMessage: (message: unknown, transfer: Transferable[]) => void
  close: () => void
}
