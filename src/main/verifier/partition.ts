// Which verifier cache a page's `.eth` request may use: its top-level
// page's origin, the way Chromium partitions its own HTTP cache. A name one
// site opened is then cold for every other site, so no page can time a
// `.eth` request to learn where the person has been (A256).

import { browserProof } from '../../loader/fetch/browser-proof.js'
import { BROWSER_PROOF_HEADER, PARTITION_HEADER, ROUTE_HEADER } from '../../loader/fetch/content-root.js'
import { ownReadToken } from '../../loader/fetch/own-read.js'
import type { TunnelRoute } from '../../protocols/verifier-host/protocol.js'

/** A request as the shell sees it: its URL, its kind, and the URL of the top-level page it came from, if any. */
export interface PageRequest {
  readonly url: string
  readonly resourceType: string
  readonly topUrl: string | undefined
}

/** The origin of `url`, or undefined when it has none. */
export function originOf (url: string): string | undefined {
  try {
    const origin = new URL(url).origin
    return origin === 'null' ? undefined : origin
  } catch {
    return undefined
  }
}

/**
 * A navigation of the top-level page belongs to the page it opens; anything
 * else to the page on top. Undefined when there is no frame to ask, or it
 * has no origin: the verifier then decides from the request itself.
 */
export function requestPartition (request: PageRequest): string | undefined {
  if (request.resourceType === 'mainFrame') return originOf(request.url)
  return request.topUrl === undefined ? undefined : originOf(request.topUrl)
}

/**
 * `headers` with a condition no cache can answer, which Chromium's HTTP cache reads as "neither read nor write this
 * request": the answer comes from the server or not at all. A conditional header the page set itself is replaced.
 */
export function withoutHttpCache (headers: Readonly<Record<string, string>>): Record<string, string> {
  const out = Object.fromEntries(Object.entries(headers).filter(([name]) => name.toLowerCase() !== 'if-match'))
  out['If-Match'] = '*'
  return out
}

/**
 * `headers` with the partition header set to `partition`, or removed when
 * there is none: whatever a page put there itself never reaches the verifier.
 */
export function withPartition (headers: Readonly<Record<string, string>>, header: string, partition: string | undefined): Record<string, string> {
  const out = Object.fromEntries(Object.entries(headers).filter(([name]) => name.toLowerCase() !== header))
  if (partition !== undefined) out[header] = partition
  return out
}

/**
 * `headers` with the route header set to the tunnel when the request is a website's in that tunnel's profile, and removed
 * otherwise: whatever a page put there itself never reaches the verifier.
 */
export function withRoute (headers: Readonly<Record<string, string>>, header: string, tunnel: TunnelRoute | undefined): Record<string, string> {
  const out = Object.fromEntries(Object.entries(headers).filter(([name]) => name.toLowerCase() !== header))
  if (tunnel !== undefined) out[header] = tunnel
  return out
}

/**
 * The headers a session sends the verifier with a request: the partition of its top-level page, the tunnel its session is
 * the profile of, and the proof that the browser made it. What a page put in any of them itself is replaced.
 */
export function stampForVerifier (headers: Readonly<Record<string, string>>, url: string, partition: string | undefined, tunnel: TunnelRoute | undefined): Record<string, string> {
  const marked = withRoute(withPartition(headers, PARTITION_HEADER, partition), ROUTE_HEADER, tunnel)
  return withPartition(marked, BROWSER_PROOF_HEADER, browserProof(ownReadToken(), new URL(url).hostname))
}
