// The `fetch` for one service: held to the origin its address names, never following a redirect, and sent the way the address says: an https address by the page's own `fetch`, which the browser holds to
// the declaration's servers, and an http address (a server on this computer or a home network) over the connection the browser lends the page for that address. Pure over the two it is given.
import type { Fetch } from './pin-wire.js'

export interface Senders {
  readonly https: Fetch
  /** Absent where the page was not given a way to open a connection. */
  readonly http: Fetch | undefined
}

export function heldTo (baseUrl: string, { https, http }: Senders): Fetch {
  const origin = new URL(baseUrl).origin
  return async (input, init) => {
    const url = new URL(input)
    if (url.origin !== origin) throw new Error('a request is only made to the address of its connection')
    const send = url.protocol === 'http:' ? http : https
    if (send === undefined) throw new Error('this page has no connection to send that request over')
    return await send(input, { ...init, redirect: 'error' })
  }
}
