// Whether an address is one Orivon's own nodes fetch and serve (a protocol's scheme, or a host the verifier answers for),
// and how a person reads it. Pure over the protocol registry, so a scheme added there is covered without a change here.
import { ADDRESSES } from '../../protocols/address.js'

/** The origin as a person reads it (`ipfs://name`, or the bare name of one nothing was learned for), or undefined when Orivon does not serve `url`. */
export function servedOrigin (url: string): string | undefined {
  const target = ADDRESSES.servedUrl(url) ?? url
  let parsed: URL
  try {
    parsed = new URL(target)
  } catch {
    return undefined
  }
  if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || !ADDRESSES.onIntegrationPath(parsed.hostname)) return undefined
  return ADDRESSES.shownSite(target)
}
