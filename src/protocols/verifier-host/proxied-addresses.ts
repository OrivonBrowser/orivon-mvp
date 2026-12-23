// The addresses a CCIP-Read host is judged by while the system has a proxy. The proxy looks the name up itself when the
// request is made, and a network whose only way out is that proxy gives this computer's own resolver no answer for a public
// name, so nothing could be judged and the request was refused. DNS-over-HTTPS, asked through the same proxy, answers then.
// Where this computer's resolver does answer, its word is taken: a name of the network's own is private here.

import { dohHostAddresses } from '../gateways/doh-query.js'
import { allowlisted } from '../gateways/allowlisted-fetch.js'
import type { WebFetch } from '../gateways/allowlisted-fetch.js'

/** How long this computer's resolver has before DNS-over-HTTPS is asked beside it, so that its answer is there when it is needed. */
export const OWN_ALONE_MS = 1_500
/** How long it has in all: on a network that drops its questions the system waits far longer, and the request itself is given up after ten seconds. */
export const OWN_LIMIT_MS = 5_000
const QUERY_TIMEOUT_MS = 5_000

type Addresses = readonly string[]

export function addressesBehindProxy (own: (host: string) => Promise<Addresses>, endpoints: readonly string[], fetch: WebFetch, waits = { alone: OWN_ALONE_MS, limit: OWN_LIMIT_MS }): (host: string) => Promise<Addresses> {
  const send = allowlisted(endpoints, fetch, 'DNS-over-HTTPS')
  const throughProxy = async (host: string): Promise<Addresses> => {
    const { addresses, complete } = await dohHostAddresses(endpoints, send, host, new AbortController().signal, QUERY_TIMEOUT_MS)
    // The family nobody answered for may hold a private address, which refuses the host.
    if (!complete) throw new Error(`${host} was only half looked up`)
    // Every address as the provider wrote it, the private ones too: the caller refuses a name that has one.
    return addresses.map(({ address }) => address)
  }
  return async (host) => {
    let asked: Promise<Addresses> | undefined
    const timers: Array<ReturnType<typeof setTimeout>> = []
    const mine = own(host).then((addresses) => {
      if (addresses.length === 0) throw new Error(`${host} has no address here`)
      return addresses
    })
    const late = new Promise<never>((_resolve, reject) => {
      timers.push(setTimeout(() => { asked = throughProxy(host); asked.catch(() => {}) }, waits.alone), setTimeout(() => { reject(new Error('this computer\'s resolver did not answer')) }, waits.limit))
    })
    try {
      // This computer's word comes first however late: a name of the network's own is private here and may be public elsewhere.
      return await Promise.race([mine, late])
    } catch {
      return await (asked ?? throughProxy(host))
    } finally {
      for (const timer of timers) clearTimeout(timer)
    }
  }
}
