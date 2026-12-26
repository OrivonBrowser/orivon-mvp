// How the library reads an address pattern of `chrome.tabs.query` or a context menu item: as Chrome's match pattern, by the
// matcher host access uses. Undefined for a text that is not one, which the library keeps matching as a plain glob. Pure.
import { isHostPattern, matchesHostPattern } from '../../broker/policy/extension-host-patterns.js'

export function matchesExtensionUrlPattern (pattern: string, url: string): boolean | undefined {
  return pattern !== '<all_urls>' && isHostPattern(pattern) ? matchesHostPattern(pattern, url) : undefined
}
