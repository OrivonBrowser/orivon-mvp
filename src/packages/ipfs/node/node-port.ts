// The page's requests to the node's endpoint go out only while the page holds the node's port. Another program of this computer can listen there first, and whatever answers
// is then not the node: it would be sent sites' files and space stamps, and its answers would be taken for the node's (a site's lasting name among them).

/** The page's `fetch`, as its requests to the node use it. */
export type NodeFetch = (url: string, init?: RequestInit) => Promise<Response>

export const NOT_HELD_WORDS = 'this page does not hold the node\'s port'

export interface HeldPort {
  /** Whether the port is this page's now. */
  readonly holds: () => boolean
  /** Settles once the page has tried to take the port, or will not: a request made earlier waits for it. */
  readonly tried: Promise<void>
}

export function heldPortFetch (fetch: NodeFetch, port: HeldPort): NodeFetch {
  return async (url, init) => {
    const signal = init?.signal ?? undefined
    signal?.throwIfAborted()
    let onAbort = (): void => {}
    const aborted = new Promise<never>((_resolve, reject) => {
      onAbort = () => { reject(signal?.reason) }
      signal?.addEventListener('abort', onAbort, { once: true })
    })
    try {
      await Promise.race([port.tried, aborted])
    } finally {
      signal?.removeEventListener('abort', onAbort)
    }
    if (!port.holds()) throw Object.assign(new Error(NOT_HELD_WORDS), { code: 'unavailable' })
    return await fetch(url, init)
  }
}
