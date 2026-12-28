// Which "site" an address belongs to: its registrable domain, so `www.shop.example`
// and `cdn.shop.example` are one site and `shop.example` and `other.example` are
// two. The rule for cookies, HTTPS-only exemptions and the per-site data list.
// Pure: no `electron` import.
import { parse } from 'tldts'
import { ADDRESS_SUFFIX } from '../../protocols/protocol.js'

/**
 * The registrable domain of `url` (`shop.example` for `https://www.shop.example/a`),
 * or the host itself when it has none: an IP address, `localhost` and its
 * subdomains, a single-label name. Null when `url` has no host. A domain some
 * service hands out to its customers (`name.github.io`) is one site, not many:
 * the public-suffix list's private section is not consulted.
 */
export function registrableDomain (url: string): string | null {
  const parsed = parse(url, { allowPrivateDomains: false })
  if (parsed.hostname === null || parsed.hostname === '') return null
  if (parsed.isIp === true) return parsed.hostname
  return parsed.domain ?? parsed.hostname
}

/**
 * The registrable domain of `url` and nothing else: null when it has none (an IP address, `localhost`, a single-label name) or no host at all. For a count
 * that must not merge the pages of one machine that host different things (`siteOf` gives those their host).
 */
export function registrableDomainOf (url: string): string | null {
  const parsed = parse(url, { allowPrivateDomains: false })
  return parsed.isIp === true ? null : parsed.domain
}

/** The site `url` belongs to: its registrable domain, except that an address Orivon serves content at (`<content>.<scheme>.orivon`) is its whole host, as the domain above it is shared by every site of that kind. */
export function siteOf (url: string): string | null {
  const domain = registrableDomain(url)
  return domain !== null && domain.endsWith(`.${ADDRESS_SUFFIX}`) ? (parse(url).hostname ?? domain) : domain
}

/** Whether two addresses are the same site. False when either has no host. */
export function sameSite (urlA: string, urlB: string): boolean {
  const a = siteOf(urlA)
  return a !== null && a === siteOf(urlB)
}
