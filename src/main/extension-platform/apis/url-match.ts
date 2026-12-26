// How `tabs.query` reads the address and title patterns an extension gives it.
import { extensionPolicy } from '../policy.js'

/** `*` is any run of characters, the rest is literal, and the whole text must match. No regular expression, so no pattern
 * can make it backtrack. */
export function globMatches (pattern: string, text: string): boolean {
  const parts = pattern.split('*')
  const first = parts[0] ?? ''
  if (parts.length === 1) return text === first
  const last = parts[parts.length - 1] ?? ''
  if (first.length + last.length > text.length || !text.startsWith(first) || !text.endsWith(last)) return false
  let at = first.length
  const end = text.length - last.length
  for (const part of parts.slice(1, -1)) {
    const found = text.indexOf(part, at)
    if (found < 0 || found + part.length > end) return false
    at = found + part.length
  }
  return true
}

/** As a match pattern where `pattern` is one, else as a glob. */
export function urlPatternMatches (pattern: string, url: string): boolean {
  return pattern === '<all_urls>' || (extensionPolicy().matchesPattern(pattern, url) ?? globMatches(pattern, url))
}
