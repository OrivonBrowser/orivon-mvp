// The names the browser keeps for its own integrations. `.invalid` is reserved by RFC 6761 and never resolves, so no site can be
// published under it, and a registry or an install that is handed such an origin refuses it besides: the principal built from a
// reserved origin is therefore one the browser's own files hold alone.

/** The name every reserved origin lies under. */
export const RESERVED_HOST = 'orivon.invalid'

/** Whether `origin` is the reserved name or lies under it. A trailing dot and letter case do not change the host. */
export function isReservedOrigin (origin: string): boolean {
  let host: string
  try {
    host = new URL(origin).hostname.toLowerCase().replace(/\.$/, '')
  } catch {
    return false
  }
  return host === RESERVED_HOST || host.endsWith(`.${RESERVED_HOST}`)
}
