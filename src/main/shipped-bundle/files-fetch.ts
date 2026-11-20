// A site served from files already in hand, as a loader `Fetch`: the install then reads, fetches, verifies and pins them through the loader's own
// path, so a copy added from files is the copy the same files add from the network. Used where the files are the browser's own (a pre-installed
// site's snapshot) or a folder the person loaded; nothing here reads a disk or reaches a network.
import type { Fetch, FetchResponse } from '../../loader/fetch/budget.js'
import type { FarEndResolver } from '../../loader/fetch/install-origin.js'

const NOT_FOUND = 404

function responseOf (url: string, bytes: Uint8Array | undefined): FetchResponse {
  const body = bytes ?? new Uint8Array(0)
  return {
    ok: bytes !== undefined,
    status: bytes === undefined ? NOT_FOUND : 200,
    url,
    headers: { get: (name) => name.toLowerCase() === 'content-length' ? String(body.length) : null },
    body: new ReadableStream<Uint8Array>({ start (controller) { if (body.length > 0) controller.enqueue(body); controller.close() } }),
    arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer
  }
}

/** The site served from its files: a file it holds answers, and any other path of the origin is not found. A request for another origin is refused, as a fetch must never answer for one. */
export function filesFetch (origin: string, files: ReadonlyMap<string, Uint8Array>): Fetch {
  return async (url) => {
    const parsed = new URL(url)
    if (parsed.origin !== origin) throw new Error(`files of ${origin} cannot answer for ${parsed.origin}`)
    return responseOf(url, files.get(parsed.pathname) ?? files.get(decodeURIComponent(parsed.pathname)))
  }
}

/** Names nothing: the files are in hand, so no lookup is made and no address is handed to the fetch. */
export const FILES_RESOLVER: FarEndResolver = Object.assign(
  async (): Promise<readonly string[]> => await Promise.reject(new Error('files in hand resolve no name')),
  { atFarEnd: () => true }
)
