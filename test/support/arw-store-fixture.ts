// A store of Arweave-like sites on loopback, over plain HTTP: `/<transaction id><path>?k=<key>&offset=<n>&length=<n>` answers that slice of the
// site's file, with its size and the path it was served under in headers. It records every read under the key the source filed it under, so a
// spec can tell which profile space a read was made for. Not *.test.ts, so vitest does not collect it as a suite.
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export type StoredSite = Readonly<Record<string, Uint8Array>>

export interface StoreRead {
  readonly id: string
  /** The path asked for. */
  readonly path: string
  /** The key of the profile space the read was filed under. */
  readonly key: string
  readonly offset: number
  readonly length: number
  /** The `Host` header the store was asked under. */
  readonly host: string
}

export interface ArwStore {
  readonly port: number
  readonly reads: StoreRead[]
  close: () => Promise<void>
}

/** The file a path names in `site`: itself, or a folder's index. */
function resolve (site: StoredSite, path: string): { served: string, bytes: Uint8Array } | undefined {
  const wanted = path.endsWith('/') ? `${path}index.html` : path
  const exact = site[wanted]
  if (exact !== undefined) return { served: wanted, bytes: exact }
  const index = site[`${wanted}/index.html`]
  return index === undefined ? undefined : { served: `${wanted}/index.html`, bytes: index }
}

export async function startArwStore (sites: Readonly<Record<string, StoredSite>>): Promise<ArwStore> {
  const reads: StoreRead[] = []
  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://store.invalid')
    const [, id = '', ...rest] = url.pathname.split('/')
    const path = `/${rest.join('/')}`
    const offset = Number(url.searchParams.get('offset') ?? 0)
    const length = Number(url.searchParams.get('length') ?? 0)
    reads.push({ id, path, key: url.searchParams.get('k') ?? '', offset, length, host: request.headers.host ?? '' })
    response.setHeader('access-control-allow-origin', '*')
    response.setHeader('access-control-expose-headers', 'x-size, x-served-path, x-content-type')
    const site = Object.hasOwn(sites, id) ? sites[id] : undefined
    const found = site === undefined ? undefined : resolve(site, path)
    if (found === undefined || !Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 1) {
      response.writeHead(404, { 'content-type': 'text/plain' }).end('not found')
      return
    }
    const headers: Record<string, string> = { 'content-type': 'application/octet-stream', 'x-size': String(found.bytes.length), 'x-served-path': found.served }
    if (!(found.served.split('/').pop() ?? '').includes('.')) headers['x-content-type'] = 'text/html; charset=utf-8'
    response.writeHead(200, headers).end(found.bytes.subarray(offset, offset + length))
  })
  await new Promise<void>((resolveListening) => { server.listen(0, '127.0.0.1', resolveListening) })
  return {
    port: (server.address() as AddressInfo).port,
    reads,
    close: async () => { await new Promise<void>((resolveClosed) => { server.close(() => { resolveClosed() }); server.closeAllConnections() }) }
  }
}
