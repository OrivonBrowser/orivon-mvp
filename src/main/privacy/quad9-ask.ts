// One question put to Quad9 over DNS-over-HTTPS (RFC 8484), outside Chromium's
// resolver, so that whether Quad9 answers can be learned without setting every
// lookup to depend on it. It asks for the same name the resolver probe does.

/** An `A` query for `example.com`, in the DNS wire format, as the `dns` parameter carries it. */
export const QUAD9_QUESTION = 'https://dns.quad9.net/dns-query?dns=AAABAAABAAAAAAAAB2V4YW1wbGUDY29tAAABAAE'

type Fetch = (url: string, init: RequestInit) => Promise<Response>

export async function askQuad9 (fetch: Fetch, timeoutMs: number): Promise<boolean> {
  try {
    const response = await fetch(QUAD9_QUESTION, { headers: { accept: 'application/dns-message' }, cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(timeoutMs) })
    await response.body?.cancel()
    return response.ok && response.headers.get('content-type')?.startsWith('application/dns-message') === true
  } catch {
    return false
  }
}
