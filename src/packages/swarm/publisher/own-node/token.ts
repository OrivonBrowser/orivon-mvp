// The token of a node in restricted mode. It is typed once, sealed in the credential vault and read only to build the one header of a request to
// the node the person named: never part of an address, a log line, a report, a page or a message. Pure.

/** The longest token kept: a node's bearer token is a short random string. */
export const MAX_TOKEN = 1024
/** What a bearer token is made of (RFC 6750's token68): nothing that could end a header or begin another. */
const TOKEN = /^[A-Za-z0-9._~+/=-]+$/

/** The token as typed, tidied (spaces round it and a leading `Bearer ` are not part of it), or undefined when it is not one. */
export function tokenOf (typed: unknown): string | undefined {
  if (typeof typed !== 'string') return undefined
  const tidy = typed.trim().replace(/^Bearer\s+/i, '')
  return tidy !== '' && tidy.length <= MAX_TOKEN && TOKEN.test(tidy) ? tidy : undefined
}

/** The value of the `Authorization` header for `token`. */
export const bearer = (token: string): string => `Bearer ${token}`

/** `text` with every place `token` appears taken out, for a string that is about to reach a log or an error. */
export function scrubbed (text: string, token: string | undefined): string {
  return token === undefined || token === '' ? text : text.split(token).join('••••')
}
