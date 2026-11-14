// The computer's own exceptions, as the relay's sessions take them: every entry the system lists stays, except one that could send a host on the integration path
// past the relay, since a host sent direct is looked up on this computer, or refused where it should open. Pure over the name router it is handed.

import { NAME_ROUTER } from '../../../protocols/name-router.js'
import type { NameRouter } from '../../../protocols/name-router.js'

/** The full stops of other scripts, which the name router reads as the dot. */
const OTHER_STOPS = /[。．｡]/g

/** One entry without its scheme and port, as the host pattern Chromium matches against the host in full, `.suffix` read as `*.suffix`. Undefined for an address block. */
function patternOf (entry: string): string | undefined {
  const text = entry.trim().toLowerCase().replace(OTHER_STOPS, '.').replace(/^[a-z]+:\/\//, '').replace(/:\d+$/, '')
  if (text === '' || text.startsWith('[') || text.includes('/')) return undefined
  return text.startsWith('.') ? `*${text}` : text
}

/** Whether `pattern` (`*` for any run, `?` for none or one character) matches the whole of `host`. */
function matches (pattern: string, host: string): boolean {
  let at = 0
  let from = -1
  let resume = 0
  for (let i = 0; i < host.length;) {
    const wanted = pattern[at]
    if (wanted === '*') { from = at; at += 1; resume = i; continue }
    if (wanted === '?' && (pattern[at + 1] === undefined || pattern[at + 1] === host[i])) { at += 1; continue }
    if (wanted === host[i]) { at += 1; i += 1; continue }
    if (from === -1) return false
    at = from + 1
    resume += 1
    i = resume
  }
  while (pattern[at] === '*' || pattern[at] === '?') at += 1
  return at === pattern.length
}

/** Whether `pattern` is nothing but wildcards once its root dots are off, so that it matches any host. */
const coversEveryHost = (pattern: string): boolean => /^\*+$/.test(pattern.replace(/\.+$/, ''))

/** The hosts a pattern is tried against for `domain`: the domain, a name under it and a name two labels under it, each as the host is written and with its root dot, which Chromium matches as a host of its own. */
const spellingsOf = (domain: string): string[] => [domain, `x.${domain}`, `x.y.${domain}`].flatMap((host) => [host, `${host}.`])

/**
 * `bypass`, the system's exceptions joined by `;`, without the entries that could send a host on the integration path direct: a host pattern that covers every host, one whose last
 * label is a domain the router puts on that path (a name, `*.name` and the root dot in any spelling included), one a wildcard lets match a name under such a domain (`*h.`), and every
 * host pattern while the names no group names are on it. An address block is kept, and so is a wildcard after an address's digits (`10.*`): that is how a range of addresses is excepted.
 */
export function withoutIntegrationNames (bypass: string, router: Pick<NameRouter, 'integrationDomains' | 'otherPath' | 'pathOf'> = NAME_ROUTER): string {
  const domains = router.integrationDomains()
  const everyName = router.otherPath() === 'integration'
  const namesOne = (pattern: string): boolean => coversEveryHost(pattern) || router.pathOf(pattern) === 'integration' || domains.some((domain) => spellingsOf(domain).some((host) => matches(pattern, host)))
  return bypass.split(';').filter((entry) => {
    const pattern = patternOf(entry)
    if (pattern === undefined) return entry.trim() !== ''
    return !everyName && !namesOne(pattern)
  }).join(';')
}
