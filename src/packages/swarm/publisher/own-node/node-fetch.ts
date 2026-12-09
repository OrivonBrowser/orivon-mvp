// The one `fetch` through which the node the person named is asked, from the Swarm node's page: it sends a request to that node's address and to no other, adds the token as the header of a request
// to it and nowhere else, follows no redirect, bounds every answer in bytes and every request in time, and says nothing of the token in what it throws. Where the request goes and whether the
// address may be dialled is the browser's: the page sends over `orivonIntegration.net`, and the broker judges every dial against what the person granted. Plain TypeScript for a Chromium page.
import { cappedAnswer, withinTime } from './bounded.js'
import type { NodeFetch } from './read-back.js'
import { bearer, scrubbed } from './token.js'

export type { NodeFetch }

/** Why a request was not made. Its message is fixed text: it names neither the address nor the token. */
export class NodeRefused extends Error {
  override readonly name = 'NodeRefused'
  constructor (readonly kind: 'elsewhere' | 'inside' | 'unobserved') {
    super(kind === 'elsewhere' ? 'a request for another address than the node\'s was not made' : 'the browser did not let this address be reached, so nothing was sent')
  }
}

export interface NodeFetchOptions {
  /** The node's origin: the only address a request may name. */
  readonly origin: string
  /** Sends one request: the page's own connection (`../../integration/tcp-fetch.ts`). A refused dial rejects. */
  readonly send: NodeFetch
  /** The token of the node, read for each request and never kept here. */
  readonly token: () => Promise<string | undefined>
  /** How long a request may take when its caller names no sooner end. */
  readonly deadlineMs: number
  readonly maxAnswerBytes?: number
}

export function createNodeFetch (options: NodeFetchOptions): NodeFetch {
  const base = new URL(options.origin)
  return async (url, init = {}) => {
    if (new URL(url).origin !== base.origin) throw new NodeRefused('elsewhere')
    const token = await options.token()
    const headers = new Headers(init.headers)
    headers.delete('authorization')
    if (token !== undefined) headers.set('authorization', bearer(token))
    let response: Response
    try {
      response = await options.send(url, { ...init, headers, redirect: 'manual', cache: 'no-store', signal: withinTime(init.signal, options.deadlineMs) })
    } catch (error) {
      const reason = error instanceof Error ? error : new Error('the node could not be reached')
      // The failure is rethrown with the token taken out of its words and the address left to the caller to mask.
      const clean = new Error(scrubbed(reason.message, token))
      clean.name = reason.name
      throw clean
    }
    return cappedAnswer(response, options.maxAnswerBytes)
  }
}
