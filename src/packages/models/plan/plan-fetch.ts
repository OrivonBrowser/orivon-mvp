// The `fetch` of a plan connection: a request the route refuses with 401 is sent once more with a renewed access token, unless another renewal has
// already replaced the one it carried. A sign-in that cannot be renewed leaves the 401 as the answer (the person must sign in again), and a service
// that could not be asked for a renewal is a network failure, never a sign-out.
import { failureKindOf } from '../../../main/standards/model-providers/failure-kinds.js'
import type { Fetch } from '../../../main/standards/model-providers/guarded-fetch.js'

const BEARER = /^Bearer (.+)$/i

function bearerOf (headers: HeadersInit | undefined): string | undefined {
  const value = new Headers(headers).get('authorization')
  return value === null ? undefined : BEARER.exec(value)?.[1]
}

/** Wraps the connection's `fetch`. `renew` gives the access token that replaces the refused one, and throws a failure of the connection when it cannot. */
export function renewingFetch (base: Fetch, renew: (rejected: string) => Promise<string>): Fetch {
  return async (url, init) => {
    const response = await base(url, init)
    if (response.status !== 401) return response
    const rejected = bearerOf(init?.headers)
    if (rejected === undefined) return response
    let renewed: string
    try {
      renewed = await renew(rejected)
    } catch (error) {
      if (failureKindOf(error) === 'auth') return response
      throw new Error('network: the sign-in could not be renewed')
    }
    await response.body?.cancel().catch(() => undefined)
    const headers = new Headers(init?.headers)
    headers.set('authorization', `Bearer ${renewed}`)
    return await base(url, { ...init, headers })
  }
}
