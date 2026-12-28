// How `tabs.query` reads the address and title patterns an extension gives it.
import { extensionPolicy } from '../policy.js'
import { wildcardMatches } from '../wildcard.js'

/** As a match pattern where `pattern` is one, else as a glob. */
export function urlPatternMatches (pattern: string, url: string): boolean {
  return pattern === '<all_urls>' || (extensionPolicy().matchesPattern(pattern, url) ?? wildcardMatches(pattern, url))
}
