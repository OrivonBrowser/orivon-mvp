// The page an installed package shows as its GUI, and the hosts it can be drawn from, read fresh from the registry, the names the profile holds and the record of
// what the person accepted. The page is a file of the bundle its site pinned; it runs in the session of a host of that site that runs a page of its own, whose
// seal and grants it shares, and which is therefore the site's own. No Electron, so the rules run under plain vitest.
import { isPinnedPath, parsePinRecord } from '../../broker/policy/pin.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import { isPackageName } from '../../integrations/package-name.js'
import { allowedInPrivateWindows, isPageKey } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { LoaderStorage } from '../../loader/index.js'
import { entryCanonicalPath } from '../../loader/fetch/bundle.js'
import { effectiveHosting } from '../../loader/manifest/integrations.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { holderOfName, liveOriginsOf } from '../integrations/package-names.js'
import type { PackageNames } from '../integrations/package-names.js'

/** One host the page can be drawn from: an installed integration of the site that runs a page of its own. */
export interface GuiHost {
  readonly principal: Principal
  readonly declarationId: string
  /** The name its manifest gives the declaration, which the person knows it by in Integrations. */
  readonly name: string
  /** Every row of the declaration is off: its host does not start while it is. */
  readonly off: boolean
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
  /** In the order the registry lists them: the first that starts draws the page. Empty for a page that is a dashboard. With `calls` it is the one declaration the package named. */
  readonly hosts: readonly GuiHost[]
  /**
   * True when the package names the declaration that draws the page (`PackageInfo.guiHost`): `hosts` then holds only that declaration, and the page is given its `use` under its grants. False
   * for a package that names none, whose page is drawn by the first host that starts and calls nothing.
   */
  readonly calls: boolean
  /** Set when the page is a dashboard integration of the site: it is opened in a tab of that dashboard's own session, as its site, and no host draws it. */
  readonly dashboard?: GuiDashboard
}

/** Why a package has no page to draw: no site holds the name, its manifest names no page, the page's address is not one a bundle can serve or the bundle does not hold it, or nothing it adds runs a page of its own. */
export type GuiRefusal = 'not-installed' | 'no-gui' | 'no-page' | 'no-host'

type Registry = Pick<IntegrationsService, 'entries' | 'grants' | 'holdsUnreadable'> & Partial<Pick<IntegrationsService, 'privateSession'>>

/** Whether the files kept for `origin` are the bundle at `bundleHash` and that bundle holds the file at the canonical `path`. */
export type BundleHolds = (origin: string, bundleHash: string, path: string) => Promise<boolean>

/** `BundleHolds` over a store of pinned bundles: the pin record lists the files its bundle serves, so a path it does not list is one nothing answers. A pin that cannot be read holds nothing. */
export function pinHolds (storage: Pick<LoaderStorage, 'readPin'>): BundleHolds {
  return async (origin, bundleHash, path) => {
    const pin = parsePinRecord(await storage.readPin(origin))
    return pin !== null && pin.bundleHash === bundleHash && isPinnedPath(pin, path)
  }
}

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

/**
 * The page of the installed package `name` as the registry and the names say, or why there is none: the files are not looked in. A name that is not a package name, and a built-in package's,
 * hold no installed site. It is what says whether a page that is shown is still the package's.
 */
export function registeredGuiOf (registry: Registry, names: Pick<PackageNames, 'of' | 'list'>, name: string): PackageGuiPage | { readonly refusal: GuiRefusal } {
  const origin = isPackageName(name) ? holderOfName(names, liveOriginsOf(registry), name) : undefined
  if (origin === undefined) return { refusal: 'not-installed' }
  const info = names.of(origin)?.info
  const gui = info?.gui
  if (gui === undefined) return { refusal: 'no-gui' }
  const path = entryCanonicalPath(origin, gui)
  if (path === null) return { refusal: 'no-page' }
  const dashboard = dashboardOf(registry, origin, gui)
  if (dashboard !== undefined) return { origin, url: `${origin}${path}`, hosts: [], calls: false, dashboard }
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
    hosts.push({ principal, declarationId: declaration.id, name: declaration.name, off: registry.entries().filter((other) => other.principal === principal).every((other) => other.state === 'off') })
  }
  // A package that names the declaration drawing its page is drawn by that one and no other: when it is not installed or not running a page, the package has no host.
  const named = info?.guiHost
  const drawn = named === undefined ? hosts : hosts.filter((host) => host.declarationId === named)
  return drawn.length === 0 ? { refusal: 'no-host' } : { origin, url: `${origin}${path}`, hosts: drawn, calls: named !== undefined }
}

/**
 * The page of the installed package `name` that the bundle its site pinned holds, or why there is none. A package's record can name a page the bundle the person accepted lacks (a profile
 * kept the record an older build of a package the build carries wrote), and that is `no-page`, never a file a host would answer with a missing one. Only a host or dashboard whose accepted
 * bundle holds the file stays.
 */
export async function packageGuiOf (registry: Registry, names: Pick<PackageNames, 'of' | 'list'>, holds: BundleHolds, name: string): Promise<PackageGuiPage | { readonly refusal: GuiRefusal }> {
  const found = registeredGuiOf(registry, names, name)
  if ('refusal' in found) return found
  const path = found.url.slice(found.origin.length)
  const answers = new Map<string, boolean>()
  const holdsAt = async (bundleHash: string): Promise<boolean> => {
    const known = answers.get(bundleHash)
    if (known !== undefined) return known
    const held = await holds(found.origin, bundleHash, path)
    answers.set(bundleHash, held)
    return held
  }
  if (found.dashboard !== undefined) return await holdsAt(found.dashboard.bundleHash) ? found : { refusal: 'no-page' }
  const hosts: GuiHost[] = []
  for (const host of found.hosts) {
    const bundleHash = registry.grants.get(host.principal)?.bundleHash
    if (bundleHash !== undefined && await holdsAt(bundleHash)) hosts.push(host)
  }
  return hosts.length === 0 ? { refusal: 'no-page' } : { ...found, hosts }
}
