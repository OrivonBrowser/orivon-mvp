// The details page's "Site access" card: whether an extension reaches every site or only the ones the person
// lists, and the command that changes it. The choice is kept in the profile's prefs and applied by the second
// stage of the effective manifest (manifest-stage-site-access.ts), which reloads the extension. Pure over the
// prefs store and the manifest facts.
import type { ExtensionPart } from './extensions-detail-parts.js'
import type { ExtensionsDomainDeps } from './extensions-domain.js'
import { MAX_SITES, normalizeSite, siteLabel, siteLimitOf } from './site-access-patterns.js'

export type SiteAccessMode = 'all' | 'sites' | 'click'

export interface SiteAccessDetails {
  readonly mode: 'all' | 'sites'
  readonly sites: ReadonlyArray<{ readonly value: string, readonly label: string }>
  readonly modes: readonly SiteAccessMode[]
}

export type SetSiteAccessReply = { readonly ok: true } | { readonly ok: false, readonly message: string }

/**
 * The choices the page offers. "On click" would grant the clicked tab's site for the session, which the
 * vendored extension library has no way to do (it holds no activeTab grant for page access), so it is left
 * out rather than offered and ignored; add it here when the library can.
 */
export const OFFERED_MODES: readonly SiteAccessMode[] = ['all', 'sites']

/** Nothing for an extension that declares no site access (and is not limited), so the page leaves the card out. */
export const siteAccessPart: ExtensionPart = (entry, facts, deps) => {
  if (deps.isPrivate) return {}
  const { siteAccess } = deps.prefs.get(entry.id)
  const limited = siteLimitOf(siteAccess) !== undefined
  if (!limited && (facts.manifestFacts?.hostPatterns.length ?? 0) === 0) return {}
  const sites = siteAccess.sites.flatMap((stored) => normalizeSite(stored) ?? [])
  const details: SiteAccessDetails = {
    mode: limited ? 'sites' : 'all',
    sites: [...new Set(sites)].map((value) => ({ value, label: siteLabel(value) })),
    modes: OFFERED_MODES
  }
  return { siteAccessChoice: details }
}

/** Sets the mode and the whole list in one request, so one reload covers both. A site that is no site refuses the request, naming it. */
export function setSiteAccess (body: Readonly<Record<string, unknown>>, deps: ExtensionsDomainDeps): SetSiteAccessReply | undefined {
  const { id, mode, sites } = body
  if (deps.isPrivate || typeof id !== 'string' || !deps.extensions.list().some((entry) => entry.id === id)) return undefined
  if (typeof mode !== 'string' || !(OFFERED_MODES as readonly string[]).includes(mode)) return undefined
  if (!Array.isArray(sites) || sites.some((site) => typeof site !== 'string')) return undefined
  const listed: string[] = []
  for (const site of sites as string[]) {
    const normalized = normalizeSite(site)
    if (normalized === undefined) return { ok: false, message: `"${site.slice(0, 80)}" is not a site. Use a name such as example.com.` }
    if (!listed.includes(normalized)) listed.push(normalized)
  }
  if (listed.length > MAX_SITES) return { ok: false, message: `An extension can be limited to ${String(MAX_SITES)} sites at most.` }
  deps.prefs.update(id, { siteAccess: { mode: mode as 'all' | 'sites', sites: listed } })
  // The page's reply must not wait for the reload, which can be held back by an open page of the extension.
  void deps.extensions.applyManifest(id, 'now').catch((error: unknown) => {
    console.error(`[extensions] applying the site access of ${id} failed:`, error)
  })
  return { ok: true }
}
