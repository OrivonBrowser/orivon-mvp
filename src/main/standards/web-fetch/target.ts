// What an address must be before the browser reads a page from it. `parseTarget` judges the address as written, before anything is asked or
// sent; `checkReach` then asks the address fence of the verifier host (`url-fence.ts`, which also judges the names a record points at)
// whether the name leads to a public address, and runs again for every redirect. The two are kept apart because their failures answer
// differently: an address that is wrong as written is `invalid`, and a name that does not resolve or resolves inside is `unavailable`, so a
// caller cannot use the difference to learn which names exist on the person's network.
import { canonicalAddress, classifyAddress, isPublicUnicast } from '../../../broker/policy/address.js'
import { isLocalhostName } from '../../../broker/policy/origin.js'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { isFoundName } from '../../route/found-names.js'
import type { IsFoundName } from '../../route/found-names.js'
import { checkUrl, type FenceHost } from '../../../protocols/verifier-host/url-fence.js'
import { MAX_URL_LENGTH, WEB_PORTS } from './limits.js'

/** Why an address is refused as written. `not-public` covers this computer, a local network, a protocol name and a name under a domain found for a proxy or a tunnel integration. */
export type AddressRefusal = 'bad-address' | 'not-https' | 'credentials' | 'port' | 'not-public'

export type ParsedAddress = { readonly ok: true, readonly url: URL } | { readonly ok: false, readonly refusal: AddressRefusal }

const refused = (refusal: AddressRefusal): ParsedAddress => ({ ok: false, refusal })

/** `text` read as an address of a page (against `base`, for a redirect), or why it is not one. The fragment is dropped: it is never sent. `found` says which names are under a found domain, which only their carrier looks up: the browser's record unless given. */
export function parseTarget (text: unknown, ports: readonly string[] = WEB_PORTS, base?: string, found: IsFoundName = isFoundName): ParsedAddress {
  if (typeof text !== 'string' || text === '' || text.length > MAX_URL_LENGTH) return refused('bad-address')
  let url: URL
  try {
    url = new URL(text, base)
  } catch {
    return refused('bad-address')
  }
  if (url.protocol !== 'https:') return refused('not-https')
  if (url.username !== '' || url.password !== '') return refused('credentials')
  url.hash = ''
  if (url.href.length > MAX_URL_LENGTH) return refused('bad-address')
  if (url.port !== '' && !ports.includes(url.port)) return refused('port')
  const name = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (name === '') return refused('bad-address')
  if (isLocalhostName(name) || BUILTIN_ADDRESSES.onIntegrationPath(name) || found(name)) return refused('not-public')
  // A literal that is not a public unicast address, or that has no canonical spelling to hand on (a zone id), is this computer or a network behind it.
  if (classifyAddress(name) !== 'unparseable' && (!isPublicUnicast(name) || canonicalAddress(name) === null)) return refused('not-public')
  return { ok: true, url }
}

/** `inside`: the fence refused the name (it resolves to a non-public address, to none, or it only means something on a local network). `unresolved`: the lookup failed. */
export type ReachRefusal = 'inside' | 'unresolved'

export type Reach = { readonly ok: true } | { readonly ok: false, readonly refusal: ReachRefusal }

export async function checkReach (url: URL, host: FenceHost, ports: readonly string[] = WEB_PORTS): Promise<Reach> {
  try {
    const check = await checkUrl(url.href, host, { scheme: 'https', ports })
    return check.ok ? { ok: true } : { ok: false, refusal: 'inside' }
  } catch {
    return { ok: false, refusal: 'unresolved' }
  }
}
