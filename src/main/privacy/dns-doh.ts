// The decisions behind `orivon.net.resolve`'s way out (./dns-ask.ts), free of Electron: which DNS the person's Secure
// DNS setting names, which names are never asked, and one DNS-over-HTTPS POST (RFC 8484).

import { DNS_MESSAGE_TYPE } from '../../broker/adapters/dns-https.js'
import { MAX_MESSAGE_BYTES } from '../../broker/dns/message.js'
import type { DnsWhere } from '../../broker/dns/options.js'
import { topLevelDomainOf } from '../../protocols/name-router.js'
import { rootZoneHolds } from '../../protocols/reserved-names.js'
import { PROVIDERS } from './secure-dns.js'
import type { SecureDnsValue } from './secure-dns.js'

/** How long a DNS-over-HTTPS answer may take. */
const DOH_TIMEOUT_MS = 10_000

/** `answering` is which DNS this computer's lookups ask now; `choice` what the setting says. */
export function whereToAsk (routed: boolean, choice: SecureDnsValue, answering: string): DnsWhere {
  // A route reaches the provider whatever this computer can: the fallback is about this computer's network.
  const provider = routed
    ? choice === 'cloudflare' ? 'cloudflare' : choice === 'quad9' || choice === 'quad9Fallback' ? 'quad9' : undefined
    : answering === 'cloudflare' || answering === 'quad9' ? answering : undefined
  return provider === undefined ? { kind: 'system' } : { kind: 'doh', url: PROVIDERS[provider] }
}

/**
 * Whether `hostname` is never put to a DNS server: one Orivon or an integration answers (`served`), one under a domain found
 * for a proxy or a tunnel (`found`), and any other under a top-level domain the internet's DNS does not hold. The last names
 * a site only a proxy, a tunnel or the local network knows, which a DNS server has no answer for and would learn of.
 */
export function neverAsked (hostname: string, reads: { readonly served: (hostname: string) => boolean, readonly found: (hostname: string) => boolean }): boolean {
  const domain = topLevelDomainOf(hostname)
  return domain === undefined || !rootZoneHolds(domain) || reads.served(hostname) || reads.found(hostname)
}

export async function postDnsMessage (fetch: (url: string, init: RequestInit) => Promise<Response>, url: string, query: Uint8Array, signal: AbortSignal): Promise<Uint8Array> {
  const response = await fetch(url, {
    method: 'POST', body: query as Uint8Array<ArrayBuffer>, headers: { accept: DNS_MESSAGE_TYPE, 'content-type': DNS_MESSAGE_TYPE },
    cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(DOH_TIMEOUT_MS)])
  })
  const reader = response.body?.getReader()
  if (!response.ok || response.headers.get('content-type')?.startsWith(DNS_MESSAGE_TYPE) !== true || reader === undefined) {
    await reader?.cancel()
    throw Object.assign(new Error('not a DNS answer'), { code: 'EBADRESP' })
  }
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return Uint8Array.from(Buffer.concat(chunks))
    size += value.length
    if (size > MAX_MESSAGE_BYTES) {
      await reader.cancel()
      throw Object.assign(new Error('not a DNS answer'), { code: 'EBADRESP' })
    }
    chunks.push(value)
  }
}
