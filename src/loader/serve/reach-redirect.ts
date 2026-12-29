// The headers of a redirect a third-party host answered inside an app's partition. Electron gives the page the headers of
// the first redirect of a chain together with the final body (README.md, "A redirect the loader issues"), so what the host
// sent there would decide the policy of whatever document the chain ends on, the app's own included.

import { originFromUrl } from '../../broker/policy/origin.js'
import { isNavigationRequest } from './path.js'
import type { RedirectChains } from '../reach/redirects.js'

/** What the loader needs of the host's redirect, and the sign-in a redirect may carry: nothing that sets a policy. */
const KEPT = ['location', 'set-cookie', 'cache-control', 'expires', 'pragma', 'vary', 'date']

/** The headers a redirect to the app's own `target` carries: the ones the app's own document there would have. */
export type OwnRedirectHeaders = (target: string) => Promise<Record<string, string>>

export async function reachRedirectHeaders (
  response: Response,
  request: Request,
  target: string,
  appOrigin: string,
  own: OwnRedirectHeaders | undefined
): Promise<Headers> {
  const headers = new Headers()
  response.headers.forEach((value, name) => { if (KEPT.includes(name)) headers.append(name, value) })
  if (originFromUrl(target) === appOrigin) {
    for (const [name, value] of Object.entries(await own?.(target) ?? {})) headers.set(name, value)
  } else if (!isNavigationRequest(request)) {
    const type = response.headers.get('content-type')
    if (type !== null) headers.set('content-type', type)
  }
  return headers
}

/**
 * A navigation to the app's own origin that came through more than one third-party redirect got its headers from the
 * first, which could not know where the chain led. Loading the same address again is a navigation with no redirect, so
 * the app's own headers apply. Undefined when this request needs none of that.
 */
export function reloadAfterChain (request: Request, redirects: RedirectChains | undefined): Response | undefined {
  const depth = redirects?.depthOf(request.url) ?? 0
  if (depth === 0) return undefined
  redirects?.forget(request.url)
  if (depth < 2 || request.method !== 'GET' || !isNavigationRequest(request)) return undefined
  // Its own headers are lost like any others here, so its policy is in the page.
  return new Response('<!doctype html><meta http-equiv="content-security-policy" content="default-src \'none\'; script-src \'unsafe-inline\'"><script>location.reload()</script>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
}
