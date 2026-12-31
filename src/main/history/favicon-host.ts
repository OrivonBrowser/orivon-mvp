// The key a site's icon is kept under: the host of the address the person sees, with its port when it is not the
// scheme's usual one, since two servers on one machine are two sites. A function of the address alone but for which
// schemes are served now, so the tab that delivers an icon and the listing that reads it derive the same key.
import { ADDRESSES } from '../../protocols/address.js'
import { NAME_FORMS } from '../../protocols/name-forms.js'

const RECORDED_SCHEMES = new Set(['http:', 'https:'])
/** Address text that starts with a scheme: the bare name of a top-level-domain name nothing was learned for does not. */
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i

/** The schemes an integration serves now, which history keeps the pages of beside the web's: a person could open them again from a list. */
export function claimedPageSchemes (): readonly string[] {
  return ADDRESSES.claimedSchemes().map((claim) => claim.scheme)
}

/** The schemes a person could open again from a list: the web's, and the ones an integration serves now. */
export function isRecordedScheme (protocol: string): boolean {
  return RECORDED_SCHEMES.has(protocol) || ADDRESSES.claimedSchemes().some((claim) => `${claim.scheme}:` === protocol)
}

/** The host of `address`, lower-cased, with a port that is not the scheme's usual one, or null when a page at that
 * address is not kept in history. A bare name is the host of its own `https` site, and a name written with a sign the
 * host that stands for it, not the part after the sign. */
export function faviconHost (address: string): string | null {
  try {
    const named = HAS_SCHEME.test(address) ? undefined : NAME_FORMS.read(address)[0]?.host
    const url = new URL(HAS_SCHEME.test(address) ? address : `https://${named ?? address}`)
    return isRecordedScheme(url.protocol) && url.hostname !== '' ? url.host : null
  } catch {
    return null
  }
}

/** The icon history keeps for the site of `address`; null when none is kept. */
export function knownIcon (history: { faviconsFor: (hosts: readonly string[]) => Record<string, string> } | undefined, address: string): string | null {
  const host = faviconHost(address)
  if (history === undefined || host === null) return null
  try {
    return history.faviconsFor([host])[host] ?? null
  } catch {
    return null
  }
}
