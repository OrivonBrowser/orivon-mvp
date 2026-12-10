// Who may hold a feed an earlier version made, for the Swarm package's one-time move of them into its page: every principal the browser knows (the sites it keeps, the integrations installed from them, the principals
// that kept files for a site), each with the id its calls carry now.
import type { FeedOwners } from '../../packages/swarm/main/feed-carry.js'
import { principalsKeepingFor, siteIdOf } from '../verifier/verifier-subsystem.js'

export interface KnownSites {
  readonly origins: () => readonly string[]
  readonly integrations: { readonly entries: () => ReadonlyArray<{ readonly principal?: string | undefined }> }
}

export function swarmFeedOwners ({ origins, integrations }: KnownSites): FeedOwners {
  return {
    principals: async () => {
      const sites = [...new Set(origins())]
      const installed = integrations.entries().flatMap(({ principal }) => principal === undefined ? [] : [principal])
      return [...new Set([...sites, ...sites.flatMap((origin) => principalsKeepingFor(origin)), ...installed])]
    },
    siteIdOf
  }
}
