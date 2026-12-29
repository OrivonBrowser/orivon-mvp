// An extension limited to listed sites reaches no other URL through any host-gated call, even while its loaded
// manifest still carries the wider access (it narrows at the next reload) or a grant for an origin outside the
// list. Answers false for such a URL and leaves everything else to the next rule.
import { matchesAnyHostPattern } from '../../broker/policy/extension-host-patterns.js'
import type { HostAccessRule } from './extension-host-access.js'
import type { ExtensionPrefsStore } from './extension-prefs.js'
import { siteLimitOf } from './site-access-patterns.js'

const cache = new WeakMap<object, readonly string[] | undefined>()
let prefs: Pick<ExtensionPrefsStore, 'get'> | undefined

/** `permissions-api.ts` hands in the store when it installs. */
export function setSiteAccessHostSource (source: Pick<ExtensionPrefsStore, 'get'> | undefined): void {
  prefs = source
}

export const siteAccessHostRule: HostAccessRule = ({ extensionId, url }) => {
  if (prefs === undefined || url === undefined) return undefined
  const access = prefs.get(extensionId).siteAccess
  if (!cache.has(access)) cache.set(access, siteLimitOf(access))
  const sites = cache.get(access)
  return sites !== undefined && !matchesAnyHostPattern(sites, url) ? false : undefined
}
