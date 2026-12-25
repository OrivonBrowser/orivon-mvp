// Every answer an app's handler makes on its own: a refusal, a stopped app. A document at the app's origin with no policy
// of its own would be bound by none of the app's limits (a network document inherits none from the page that framed it),
// so each carries a policy that loads and runs nothing.

export const REFUSAL_CSP = "default-src 'none'; sandbox"

/** Headers for a body Orivon wrote: `csp` only ever widens the refusal policy by what that body needs to be shown. */
export function refusalHeaders (contentType: string, csp: string = REFUSAL_CSP): Record<string, string> {
  return { 'content-type': contentType, 'content-security-policy': csp, 'x-content-type-options': 'nosniff' }
}

export function refusal (reason: string, status = 404): Response {
  return new Response(`Orivon: ${reason}`, { status, headers: refusalHeaders('text/plain; charset=utf-8') })
}
