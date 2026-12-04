// The file backend across a message port: `serveBackend` answers requests on the Worker's side with the backend that holds the files, and `remoteBackend` is the
// page's `FileBackend`, each call one request and one reply. Bytes go as typed arrays, which the port copies; an error goes as its code and words.

import { BackendError } from './backend.js'
import type { BackendFile, BackendStat, FileBackend, OpenMode } from './backend.js'
import type { OrivonErrorCode } from '../../../../contracts/index.js'

/** The part of a `MessagePort`, a `Worker` or a Worker's own scope this uses. */
export interface PortLike {
  postMessage: (message: unknown, transfer?: Transferable[]) => void
  onmessage: ((event: { readonly data: unknown }) => void) | null
}

type Request =
  | { readonly op: 'open', readonly path: string, readonly mode: OpenMode }
  | { readonly op: 'stat' | 'readdir', readonly path: string }
  | { readonly op: 'mkdir' | 'remove', readonly path: string, readonly recursive: boolean }
  | { readonly op: 'rename', readonly from: string, readonly to: string }
  | { readonly op: 'read', readonly file: number, readonly position: number, readonly length: number }
  | { readonly op: 'write', readonly file: number, readonly position: number, readonly data: Uint8Array }
  | { readonly op: 'size' | 'flush' | 'close', readonly file: number }
  | { readonly op: 'truncate', readonly file: number, readonly length: number }

interface Envelope { readonly id: number, readonly request: Request }
type Reply = { readonly id: number, readonly ok: true, readonly value: unknown } | { readonly id: number, readonly ok: false, readonly code: OrivonErrorCode, readonly message: string }

/** Answers the requests that arrive on `port` from `backend`. */
export function serveBackend (backend: FileBackend, port: PortLike): void {
  const files = new Map<number, BackendFile>()
  let next = 0
  const file = (id: number): BackendFile => {
    const found = files.get(id)
    if (found === undefined) throw new BackendError('closed', 'the file is closed')
    return found
  }
  async function answer (request: Request): Promise<unknown> {
    switch (request.op) {
      case 'open': { next += 1; files.set(next, await backend.open(request.path, request.mode)); return next }
      case 'stat': return await backend.stat(request.path)
      case 'readdir': return await backend.readdir(request.path)
      case 'mkdir': return await backend.mkdir(request.path, request.recursive)
      case 'remove': return await backend.remove(request.path, request.recursive)
      case 'rename': return await backend.rename(request.from, request.to)
      case 'read': return await file(request.file).read(request.position, request.length)
      case 'write': return await file(request.file).write(request.position, request.data)
      case 'size': return await file(request.file).size()
      case 'truncate': return await file(request.file).truncate(request.length)
      case 'flush': return await file(request.file).flush()
      case 'close': { const open = file(request.file); files.delete(request.file); return await open.close() }
    }
  }
  port.onmessage = (event) => {
    const { id, request } = event.data as Envelope
    answer(request).then(
      (value) => { port.postMessage({ id, ok: true, value } satisfies Reply) },
      (error: unknown) => { port.postMessage({ id, ok: false, code: error instanceof BackendError ? error.code : 'internal', message: error instanceof Error ? error.message : String(error) } satisfies Reply) }
    )
  }
}

/** The backend whose files are held by whoever `serveBackend` answers on the other end of `port`. */
export function remoteBackend (port: PortLike): FileBackend {
  const waiting = new Map<number, { resolve: (value: unknown) => void, reject: (error: unknown) => void }>()
  let next = 0
  port.onmessage = (event) => {
    const reply = event.data as Reply
    const pending = waiting.get(reply.id)
    if (pending === undefined) return
    waiting.delete(reply.id)
    if (reply.ok) pending.resolve(reply.value)
    else pending.reject(new BackendError(reply.code, reply.message))
  }
  const ask = async (request: Request): Promise<unknown> => await new Promise((resolve, reject) => {
    next += 1
    waiting.set(next, { resolve, reject })
    port.postMessage({ id: next, request } satisfies Envelope)
  })
  const remoteFile = (id: number): BackendFile => ({
    read: async (position, length) => await ask({ op: 'read', file: id, position, length }) as Uint8Array,
    write: async (position, data) => await ask({ op: 'write', file: id, position, data }) as number,
    size: async () => await ask({ op: 'size', file: id }) as number,
    truncate: async (length) => { await ask({ op: 'truncate', file: id, length }) },
    flush: async () => { await ask({ op: 'flush', file: id }) },
    close: async () => { await ask({ op: 'close', file: id }) }
  })
  return {
    open: async (path, mode) => remoteFile(await ask({ op: 'open', path, mode }) as number),
    stat: async (path) => await ask({ op: 'stat', path }) as BackendStat,
    readdir: async (path) => await ask({ op: 'readdir', path }) as string[],
    mkdir: async (path, recursive) => { await ask({ op: 'mkdir', path, recursive }) },
    remove: async (path, recursive) => { await ask({ op: 'remove', path, recursive }) },
    rename: async (from, to) => { await ask({ op: 'rename', from, to }) }
  }
}
