// Which verifier cache a page's `.eth` request may use: its top-level
// page's origin, the way Chromium partitions its own HTTP cache. A name one
// site opened is then cold for every other site, so no page can time a
// `.eth` request to learn where the person has been (A256).

import { browserProof } from '../../loader/fetch/browser-proof.js'
import { APP_PAGE_READ_HEADER, BACKGROUND_READ_HEADER, BROWSER_PROOF_HEADER, CONTENT_ROOT_HEADER, CONTENT_VERSION_HEADER, CROSS_CHECK_HEADER, EXPECT_LEAF_HEADER, FETCH_PARTITION_HEADER, FETCH_READ_HEADER, LOAD_FROM_HEADER, NAVIGATION_HEADER, OWN_READ_HEADER, PARTITION_HEADER, PRIORITY_HEADER } from '../../loader/fetch/content-root.js'
import { ownReadToken } from '../../loader/fetch/own-read.js'
import { HOLD_UNCHECKED_HEADER, PROTOCOL_SCOPE_HEADER, SITE_DATA_HEADER } from '../../protocols/verifier-host/protocol.js'
import type { LoadChoice } from '../../protocols/verifier-host/protocol.js'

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
 * `headers` with `header` set to `value`, or removed when there is none: whatever a page put there itself never reaches the
 * verifier.
 */
export function withHeader (headers: Readonly<Record<string, string>>, header: string, value: string | undefined): Record<string, string> {
  const out = Object.fromEntries(Object.entries(headers).filter(([name]) => name.toLowerCase() !== header))
  if (value !== undefined) out[header] = value
  return out
}

/**
 * `headers` with `header` set to `1` when it carries `secret` (only the shell's own loader knows it) and removed otherwise,
 * so a page or worker cannot claim its request is a page load.
 */
export function withNavigation (headers: Readonly<Record<string, string>>, header: string, secret: string): Record<string, string> {
  const named = Object.entries(headers).find(([name]) => name.toLowerCase() === header)?.[1]
  return withHeader(headers, header, named === secret ? '1' : undefined)
}

/**
 * The partition a read the shell makes for a page names: `header` holds `<secret> <partition>`, once, and what follows the secret is an origin (the value
 * `requestPartition` gives a page's request), so nothing else is ever stamped. Anything else, no header included, is none: only the shell knows `secret`.
 */
export function shellReadPartition (headers: Readonly<Record<string, string>>, header: string, secret: string): string | undefined {
  const named = Object.entries(headers).filter(([name]) => name.toLowerCase() === header)
  if (named.length !== 1) return undefined
  const value = named[0]?.[1] ?? ''
  if (!value.startsWith(`${secret} `)) return undefined
  const partition = value.slice(secret.length + 1)
  return originOf(partition) === partition ? partition : undefined
}

/** `headers` with the partition header set to `partition`, or removed when there is none. */
export function withPartition (headers: Readonly<Record<string, string>>, header: string, partition: string | undefined): Record<string, string> {
  return withHeader(headers, header, partition)
}

/**
 * `headers` with the person's choice for the site the request names: the row it loads from, whether two sources are
 * compared, whether the site is held back from a source nothing can check, whether it keeps data a plain http server's
 * files would read, and the scope of a scheme a site serves for its own pages. A site with no choice has none of the headers, whatever the page put there.
 */
export function withLoadChoice (headers: Readonly<Record<string, string>>, choice: LoadChoice): Record<string, string> {
  const choiceHeaders = withHeader(withHeader(headers, LOAD_FROM_HEADER, choice.from), CROSS_CHECK_HEADER, choice.crossCheck ? '1' : undefined)
  const held = withHeader(choiceHeaders, HOLD_UNCHECKED_HEADER, choice.holdUnchecked === undefined || choice.holdUnchecked.length === 0 ? undefined : choice.holdUnchecked.join(','))
  return withHeader(withHeader(held, SITE_DATA_HEADER, choice.holdsSiteData === true ? '1' : undefined), PROTOCOL_SCOPE_HEADER, choice.scope)
}

/** Every request header the shell reads or sets for the verifier: a request to any other server carries none. */
const VERIFIER_MARKS: readonly string[] = [PARTITION_HEADER, BROWSER_PROOF_HEADER, FETCH_PARTITION_HEADER, NAVIGATION_HEADER, LOAD_FROM_HEADER, CROSS_CHECK_HEADER, HOLD_UNCHECKED_HEADER, SITE_DATA_HEADER, PROTOCOL_SCOPE_HEADER, OWN_READ_HEADER, BACKGROUND_READ_HEADER, APP_PAGE_READ_HEADER, CONTENT_ROOT_HEADER, CONTENT_VERSION_HEADER, EXPECT_LEAF_HEADER, FETCH_READ_HEADER, PRIORITY_HEADER]

/**
 * `headers` for a request to a server that is not the verifier's (a host the front answered with an address, or for the engine): none of the verifier's marks, the ones the
 * page set and the ones the shell's loader did (the run's secrets among them), which would otherwise tell that server where the person has been and how the shell reads it.
 */
export function withoutVerifierMarks (headers: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !VERIFIER_MARKS.includes(name.toLowerCase())))
}

/**
 * The headers a session sends the verifier with a request: the partition of its top-level page, and the proof that the browser made it. What a page put in either itself
 * is replaced. The proof is for the verifier alone, so it is put only where the verifier's other marks go (`ProtocolAddresses.mayCarryVerifierMarks`).
 */
export function stampForVerifier (headers: Readonly<Record<string, string>>, url: string, partition: string | undefined): Record<string, string> {
  return withHeader(withPartition(headers, PARTITION_HEADER, partition), BROWSER_PROOF_HEADER, browserProof(ownReadToken(), new URL(url).hostname))
}
