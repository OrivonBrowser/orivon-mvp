// The page an installed package shows as its GUI, and the hosts it can be drawn from, read fresh from the registry, the names the profile holds and the record of
// what the person accepted. The page is a file of the bundle its site pinned; it runs in the session of a host of that site that runs a page of its own, whose
// seal and grants it shares, and which is therefore the site's own. No Electron, so the rules run under plain vitest.
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import { isPackageName } from '../../integrations/package-name.js'
import { allowedInPrivateWindows, isPageKey } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { entryCanonicalPath } from '../../loader/fetch/bundle.js'
import { effectiveHosting } from '../../loader/manifest/integrations.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { holderOfName, liveOriginsOf } from '../integrations/package-names.js'
import type { PackageNames } from '../integrations/package-names.js'

/** One host the page can be drawn from: an installed integration of the site that runs a page of its own. */
export interface GuiHost {
  readonly principal: Principal
  readonly declarationId: string
}

/** The dashboard integration that is the page itself (`isPackagePage`): it runs as its site, in the session its dashboard rows have, with no host. */
export interface GuiDashboard {
  readonly row: IntegrationEntry
  readonly principal: Principal
  /** The hash of the files the person accepted, which the session serves. */
  readonly bundleHash: string
}

export interface PackageGuiPage {
  readonly origin: string
  /** The page at the site's own origin, which the session of a host answers from the pinned bundle. */
  readonly url: string
  /** In the order the registry lists them: the first that starts draws the page. Empty for a page that is a dashboard. */
  readonly hosts: readonly GuiHost[]
  /** Set when the page is a dashboard integration of the site: it is opened in a tab of that dashboard's own session, as its site, and no host draws it. */
  readonly dashboard?: GuiDashboard
}

/** Why a package has no page to draw: no site holds the name, its manifest names no page, the page's address is not one a bundle can serve, or nothing it adds runs a page of its own. */
export type GuiRefusal = 'not-installed' | 'no-gui' | 'no-page' | 'no-host'

type Registry = Pick<IntegrationsService, 'entries' | 'grants' | 'holdsUnreadable'> & Partial<Pick<IntegrationsService, 'privateSession'>>

/**
 * The dashboard integration of `origin` that is the page `gui` names: a row under its page key (`isPackagePage` put it there at the install), switched on, whose declaration's entry is
 * that file and whose record holds the hash of the files the person accepted, and which a private window allows when this is one.
 */
function dashboardOf (registry: Registry, origin: string, gui: string): GuiDashboard | undefined {
  for (const row of registry.entries()) {
    const { declaration, principal } = row
    if (row.builtIn || row.origin !== origin || row.type !== 'dashboard' || !isPageKey(row.key) || row.state === 'off' || principal === undefined || declaration?.type !== 'dashboard' || declaration.entry !== gui) continue
    const parsed = parsePrincipal(principal)
    if (parsed?.kind !== 'integration' || parsed.declarationId !== declaration.id || (registry.privateSession === true && !allowedInPrivateWindows(row))) continue
    const bundleHash = registry.grants.get(principal)?.bundleHash
    if (bundleHash !== undefined) return { row, principal, bundleHash }
  }
  return undefined
}

/** The page of the installed package `name`, or why there is none. A name that is not a package name, and a built-in package's, hold no installed site. */
export function packageGuiOf (registry: Registry, names: Pick<PackageNames, 'of' | 'list'>, name: string): PackageGuiPage | { readonly refusal: GuiRefusal } {
  const origin = isPackageName(name) ? holderOfName(names, liveOriginsOf(registry), name) : undefined
  if (origin === undefined) return { refusal: 'not-installed' }
  const gui = names.of(origin)?.info?.gui
  if (gui === undefined) return { refusal: 'no-gui' }
  const path = entryCanonicalPath(origin, gui)
  if (path === null) return { refusal: 'no-page' }
  const dashboard = dashboardOf(registry, origin, gui)
  if (dashboard !== undefined) return { origin, url: `${origin}${path}`, hosts: [], dashboard }
  const seen = new Set<string>()
  const hosts: GuiHost[] = []
  for (const row of registry.entries()) {
    const { declaration, principal } = row
    if (row.builtIn || row.origin !== origin || principal === undefined || declaration === undefined || seen.has(principal)) continue
    seen.add(principal)
    const parsed = parsePrincipal(principal)
    // A host serves the whole bundle only for an integration that runs a page: a component serves its own files, a dashboard's page is shown in a tab, and a record without
    // the hash the person accepted has no bundle to serve.
    if (parsed?.kind !== 'integration' || parsed.declarationId !== declaration.id || row.type === 'dashboard' || effectiveHosting(declaration) !== 'page' || declaration.entry === undefined) continue
    if (registry.grants.get(principal)?.bundleHash === undefined) continue
    hosts.push({ principal, declarationId: declaration.id })
  }
  return hosts.length === 0 ? { refusal: 'no-host' } : { origin, url: `${origin}${path}`, hosts }
}
