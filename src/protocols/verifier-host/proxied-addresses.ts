// The addresses a CCIP-Read host is judged by while the system has a proxy. The proxy looks the name up itself when the
// request is made, and a network whose only way out is that proxy gives this computer's own resolver no answer for a public
// name, so nothing could be judged and the request was refused. DNS-over-HTTPS, asked through the same proxy, answers then.
// Where this computer's resolver does answer, its word is taken: a name of the network's own is private here.

import { dohHostAddresses } from '../gateways/doh-query.js'
import { allowlisted } from '../gateways/allowlisted-fetch.js'
import type { WebFetch } from '../gateways/allowlisted-fetch.js'

/** How long this computer's resolver is waited for alone: a network that drops its questions leaves them unanswered for many seconds. */
export const OWN_ALONE_MS = 1_500
const QUERY_TIMEOUT_MS = 5_000

type Addresses = readonly string[]

export function addressesBehindProxy (own: (host: string) => Promise<Addresses>, endpoints: readonly string[], fetch: WebFetch, ownAloneMs = OWN_ALONE_MS): (host: string) => Promise<Addresses> {
  const send = allowlisted(endpoints, fetch, 'DNS-over-HTTPS')
  return async (host) => {
    const found = async (): Promise<Addresses> => {
      const addresses = await own(host)
      if (addresses.length === 0) throw new Error(`${host} has no address here`)
      return addresses
    }
    const mine = found()
    let timer: ReturnType<typeof setTimeout> | undefined
    const waited = new Promise<undefined>((resolve) => { timer = setTimeout(() => { resolve(undefined) }, ownAloneMs) })
    const first = await Promise.race([mine.catch(() => undefined), waited])
    clearTimeout(timer)
    if (first !== undefined) return first
    // Every address as the provider wrote it, the private ones too: the caller refuses a name that has one.
    const asked = dohHostAddresses(endpoints, send, host, new AbortController().signal, QUERY_TIMEOUT_MS).then(({ addresses }) => addresses.map(({ address }) => address))
    return await Promise.any([mine, asked])
  }
}
