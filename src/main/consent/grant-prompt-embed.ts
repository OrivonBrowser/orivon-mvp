// ADR-0039's `web.embed` consent copy, split out of ./grant-prompt-render.ts
// (docs/development/code-guidelines.md Rule 2), the way ./grant-prompt-
// connect.ts holds the network wording. Pure and I/O-free, like that file.

import type { Pattern } from '../../contracts/index.js'
import { ANY_SITE, parseLocalPattern } from '../../broker/policy/embed-origin.js'
import { classifyAddress } from '../../broker/policy/address.js'
import { isLocalOrPrivateHost } from '../privacy/https-only.js'
import type { CapabilityGrantSummary } from './grant-prompt-connect.js'
import { joinCapped, portsPhrase, WARNING_MARK } from './grant-prompt-connect.js'

/** `"a"`, `"a and b"`, `"a, b and c"`. */
function joinPhrases (phrases: readonly string[]): string {
  if (phrases.length < 2) return phrases.join('')
  return `${phrases.slice(0, -1).join(', ')} and ${phrases[phrases.length - 1] as string}`
}

/** An exact origin on this computer or a local network: an address that is not public, or a name only a network of one's own answers. */
function isLocalOrigin (url: URL): boolean {
  const cls = classifyAddress(url.hostname)
  return isLocalOrPrivateHost(url.hostname) || (cls !== 'public' && cls !== 'unparseable')
}

/**
 * ADR-0039's `web.embed`, with ADR-0047's local pattern. At the warning
 * level, whatever the origins: the app can read and change what a shown
 * page shows, and the person is trusting it the way they trust a browser.
 * Each kind of entry the list holds is named -- "*" beside an exact origin
 * or a local pattern is never shown as "*" alone -- and a local pattern says
 * only which ports, since the pages under it come from the app's own server.
 */
export function describeEmbedGrant (patterns: readonly Pattern[]): CapabilityGrantSummary {
  const anySite = patterns.includes(ANY_SITE)
  const localPorts = [...new Set(patterns.flatMap((pattern) => {
    const local = parseLocalPattern(pattern)
    return local === null ? [] : [String(local.port)]
  }))]
  const local: string[] = []
  const hosts: string[] = []
  for (const origin of patterns) {
    if (origin === ANY_SITE || parseLocalPattern(origin) !== null) continue
    try {
      const url = new URL(origin)
      if (isLocalOrigin(url)) local.push(url.host)
      else hosts.push(url.host)
    } catch {
      hosts.push(origin)
    }
  }
  const phrases: string[] = []
  if (anySite) phrases.push('any website')
  // Local origins are what "*" does not reach and what a person cannot skim
  // past, so none is folded into a count. Public ones are capped, "and N
  // more": a manifest can declare up to MAX_PATTERNS (256).
  if (local.length > 0) phrases.push(`pages from ${local.join(', ')} on this computer or your local network`)
  if (hosts.length > 0) phrases.push(`pages from ${joinCapped(hosts)}`)
  if (localPorts.length > 0) phrases.push(`pages it serves itself from this computer (${portsPhrase(localPorts)})`)
  const onlyExact = !anySite && localPorts.length === 0
  const explanation = 'Those pages open in a session kept apart from your ordinary browsing. The Web3site can see and change everything you do on them.'
  return {
    warning: true,
    message: `${WARNING_MARK}Show ${joinPhrases(phrases)} inside itself, and read and change what ${onlyExact ? 'they' : 'those pages'} show`,
    explanation: localPorts.length > 0
      ? `${explanation} The pages from this computer come from a server the site itself runs on this computer.`
      : explanation
  }
}
