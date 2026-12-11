// Who may own something an earlier version kept for a site, for a package's one-time move of it into its page: every principal the browser knows (the sites it keeps or has registered, the integrations installed from them, the principals
// that kept files for a site), each with the id a call for it is handed, which is made by the function every call is handed its id by.
import { principalsKeepingFor, verifierSiteId, verifierSiteIdNamed, verifierSiteIdsOf } from '../verifier/verifier-subsystem.js'

/** The principals that may own what an earlier version kept, and the id a call for each is handed. */
export interface SiteOwners {
  readonly principals: () => Promise<readonly string[]>
  /** The id a call for `principal` is handed, recorded for no host; none when it cannot be named now. */
  readonly idOf: (principal: string) => string | undefined
  /** The id a call for `principal` is handed by the host `host`, recorded for that host so a Delete of the site tells it; none when it cannot be named now. */
  readonly siteIdOf: (principal: string, host: string) => string | undefined
  /** Every id each of `principals` has had, in every profile and at every generation, recorded for `host` and written down; one list for each, empty for one that cannot be named. Throws when it cannot be recorded. */
  readonly siteIdsOf: (principals: readonly string[], host: string) => readonly (readonly string[])[]
}

export interface KnownSites {
  /** Every site the browser's grants name (`Broker['app'].grantedSitesSync`): the sites it keeps, the ones registered this run and the ones that hold only a code grant. */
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
    // The same shared-profile id a call made for the principal is handed; an id that cannot be named now leaves the record where it is, and the next start offers it again.
    idOf: (principal) => {
      try {
        return verifierSiteIdNamed(principal)
      } catch {
        return undefined
      }
    },
    siteIdsOf: verifierSiteIdsOf,
    siteIdOf: (principal, host) => {
      try {
        return verifierSiteId({ principal }, host)
      } catch {
        return undefined
      }
    }
  }
}
