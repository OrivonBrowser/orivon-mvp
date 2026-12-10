// Who may own something an earlier version kept for a site, for a package's one-time move of it into its page: every principal the browser knows (the sites it keeps, the integrations installed from them, the principals
// that kept files for a site), each with the id its calls carry now.
import { principalsKeepingFor, siteIdOf } from '../verifier/verifier-subsystem.js'

/** The principals that may own what an earlier version kept, and the id each now carries. */
export interface SiteOwners {
  readonly principals: () => Promise<readonly string[]>
  readonly siteIdOf: (principal: string) => string | undefined
}

export interface KnownSites {
  readonly origins: () => readonly string[]
  readonly integrations: { readonly entries: () => ReadonlyArray<{ readonly principal?: string | undefined }> }
}

export function knownSiteOwners ({ origins, integrations }: KnownSites): SiteOwners {
  return {
    principals: async () => {
      const sites = [...new Set(origins())]
      const installed = integrations.entries().flatMap(({ principal }) => principal === undefined ? [] : [principal])
      return [...new Set([...sites, ...sites.flatMap((origin) => principalsKeepingFor(origin)), ...installed])]
    },
    siteIdOf
  }
}
