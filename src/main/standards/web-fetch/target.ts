// What an address must be before the page reader reads a page from it: https, and what every read of a public page needs of an address as written
// (`../../route/public-read/address-fence.ts`, asked first), and no name that is decided anywhere but by the browser's own record: a name on the integration path,
// or under a domain found for a proxy or a tunnel integration. `parseTarget` judges the address as written, before anything is asked or sent; `checkReach` of the
// fence then asks whether the name leads to a public address, and runs again for every redirect. An address that is wrong as written is `invalid`, and a name that
// does not resolve or resolves inside is `unavailable`, so a caller cannot use the difference to learn which names exist on the person's network.
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { addressHostName, writtenAddressRefusal } from '../../route/public-read/address-fence.js'
import type { WrittenRefusal } from '../../route/public-read/address-fence.js'
import { isFoundName } from '../../route/found-names.js'
import type { IsFoundName } from '../../route/found-names.js'
import { MAX_URL_LENGTH, WEB_PORTS } from './limits.js'

/** Why an address is refused as written. `not-public` covers this computer, a local network, a protocol name and a name under a domain found for a proxy or a tunnel integration. */
export type AddressRefusal = WrittenRefusal | 'not-https'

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
  const written = writtenAddressRefusal(url, ports)
  if (written !== undefined) return refused(written)
  const name = addressHostName(url)
  if (BUILTIN_ADDRESSES.onIntegrationPath(name) || found(name)) return refused('not-public')
  url.hash = ''
  return { ok: true, url }
}
