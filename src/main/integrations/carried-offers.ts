// What a package's page offers to add that its integrations are not: the browser extensions its site carries in its own files, and the
// integrations that run a program on this computer, whose grant is severe, so no start adds them. None has a row among the integrations
// until it is added, so a package added without it holds nothing that says it carries one; the site's manifest does, and it is read again
// when the page asks, with the same checks an install makes. Add is the ordinary install of that one declaration (an extension through
// `./carried-extensions.ts`), reached with the declaration's id.
import { isCarried } from './carried-extensions.js'
import { runsPrograms } from './declared-sockets.js'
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
  /** Set for an integration that runs a program on this computer; absent for an extension. */
  readonly program?: true
}

export interface CarriedOffers {
  /** The extensions and programs' integrations `origin` carries that an install of them could add, with whether each is added. None for a private window, a site whose manifest cannot be read in time, or an origin that waits (`paused`). Never throws. */
  readonly of: (origin: string) => Promise<readonly CarriedOffer[]>
}

export interface CarriedOffersDeps extends InstallPlanDeps {
  /** Absent in a build without the extension subsystem: no extension is offered then. */
  readonly siteExtensions?: Pick<SiteExtensions, 'installed'> | undefined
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
  readonly program?: true
}

export function createCarriedOffers (deps: CarriedOffersDeps): CarriedOffers {
  const kept = new Map<string, { readonly at: number, readonly carried: readonly Carried[] }>()
  const reading = new Map<string, Promise<readonly Carried[]>>()

  async function read (origin: string): Promise<readonly Carried[]> {
    try {
      const planned = await buildInstallPlan(deps, { hintedUrl: origin, boundMs: BOUND_MS })
      if (!planned.ok || planned.plan.origin !== origin) return []
      return planned.plan.items.flatMap((item): Carried[] => {
        const carried = { id: item.declaration.id, name: item.declaration.name }
        if (isCarried(item)) return deps.siteExtensions !== undefined && item.refusals.length === 0 ? [carried] : []
        // An added one is refused as already added, and stays on the page as added.
        return runsPrograms(item.declaration) && item.refusals.every((refusal) => refusal.code === 'already-added') ? [{ ...carried, program: true }] : []
      })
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
      const extensions = deps.siteExtensions?.installed() ?? []
      const rows = deps.integrations.entries()
      return carried.map(({ id, name, program }) => ({
        id,
        name,
        added: program === true ? rows.some((row) => row.id === `${origin}#${id}`) : extensions.some((each) => each.origin === origin && each.declarationId === id),
        ...(program === undefined ? {} : { program })
      }))
    }
  }
}
