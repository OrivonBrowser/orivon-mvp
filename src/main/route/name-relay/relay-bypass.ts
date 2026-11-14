// The computer's own exceptions, as the relay's sessions take them: every entry the system lists stays, except one that would send a host on the integration path
// past the relay, since a host sent direct is looked up on this computer. Pure over the name router it is handed.

import { NAME_ROUTER } from '../../../protocols/name-router.js'
import type { NameRouter } from '../../../protocols/name-router.js'

/** One entry without its scheme and port, as the host pattern Chromium matches against the host in full, `.suffix` read as `*.suffix`. Undefined for an address block. */
function patternOf (entry: string): string | undefined {
  const text = entry.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/:\d+$/, '')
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

/**
 * `bypass`, the system's exceptions joined by `;`, without the entries that would send a host on the integration path direct: a host pattern that matches `<label>.<domain>`
 * or `<domain>` for a domain the table puts on that path, and every host pattern while the names no group names are on it. An address block is kept: no name is one.
 */
export function withoutIntegrationNames (bypass: string, router: Pick<NameRouter, 'integrationDomains' | 'otherPath'> = NAME_ROUTER): string {
  const domains = router.integrationDomains()
  const everyName = router.otherPath() === 'integration'
  return bypass.split(';').filter((entry) => {
    const pattern = patternOf(entry)
    if (pattern === undefined) return entry.trim() !== ''
    if (everyName) return false
    return !domains.some((domain) => matches(pattern, domain) || matches(pattern, `x.${domain}`) || matches(pattern, `x.y.${domain}`))
  }).join(';')
}
