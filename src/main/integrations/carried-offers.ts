// What a package's page offers to add that its integrations are not: the browser extensions its site carries in its own files. An
// extension has no row among the integrations until it is added, so a package that was added without it holds nothing that says
// it carries one; the site's manifest does, and it is read again when the page asks, with the same checks an install makes. What
// adds the extension is the carried install (`./carried-extensions.ts`), reached with the declaration's id like any one integration of a site.
import { isCarried } from './carried-extensions.js'
import type { SiteExtensions } from './carried-extensions.js'
import { buildInstallPlan } from './install-plan.js'
import type { InstallPlanDeps } from './install-plan.js'

/** An extension a package carries, as its Info page lists it. */
export interface CarriedOffer {
  /** The declaration's id in the site's manifest, which Add is asked with. */
  readonly id: string
  readonly name: string
  /** Whether the browser holds the copy this declaration installed. */
  readonly added: boolean
}

export interface CarriedOffers {
  /** The extensions `origin` carries that an install of its integrations could add, with whether each is added. None for a private window, a site whose manifest cannot be read in time, or an origin that waits (`paused`). Never throws. */
  readonly of: (origin: string) => Promise<readonly CarriedOffer[]>
}

export interface CarriedOffersDeps extends InstallPlanDeps {
  readonly siteExtensions: Pick<SiteExtensions, 'installed'>
  /** Whether reading `origin` must wait: it is routed through a tunnel. */
  readonly paused?: ((origin: string) => boolean) | undefined
}

/** How long the page waits for a site's manifest: a package page is not held up by a site that does not answer. */
const BOUND_MS = 8_000
/** How long what a read found is kept, so a page redrawn for a change in the registry does not read the site again. */
const KEEP_MS = 30_000

interface Carried {
  readonly id: string
  readonly name: string
}

export function createCarriedOffers (deps: CarriedOffersDeps): CarriedOffers {
  const kept = new Map<string, { readonly at: number, readonly carried: readonly Carried[] }>()
  const reading = new Map<string, Promise<readonly Carried[]>>()

  async function read (origin: string): Promise<readonly Carried[]> {
    try {
      const planned = await buildInstallPlan(deps, { hintedUrl: origin, boundMs: BOUND_MS })
      if (!planned.ok || planned.plan.origin !== origin) return []
      return planned.plan.items.filter((item) => isCarried(item) && item.refusals.length === 0).map((item) => ({ id: item.declaration.id, name: item.declaration.name }))
    } catch (error) {
      console.warn(`[integrations] the extensions ${origin} carries could not be read: ${String(error)}`)
      return []
    }
  }

  async function carriedBy (origin: string): Promise<readonly Carried[]> {
    const earlier = kept.get(origin)
    if (earlier !== undefined && deps.now() - earlier.at < KEEP_MS) return earlier.carried
    const running = reading.get(origin)
    if (running !== undefined) return await running
    const started = read(origin).then((carried) => { kept.set(origin, { at: deps.now(), carried }); return carried }).finally(() => { reading.delete(origin) })
    reading.set(origin, started)
    return await started
  }

  return {
    of: async (origin) => {
      if (deps.integrations.privateSession || deps.paused?.(origin) === true) return []
      const carried = await carriedBy(origin)
      if (carried.length === 0) return []
      const held = deps.siteExtensions.installed()
      return carried.map(({ id, name }) => ({ id, name, added: held.some((each) => each.origin === origin && each.declarationId === id) }))
    }
  }
}
