// What a package the build carries reads of its own site when the person looks at its page or presses Add: the files the build holds for the site, checked against the hash it embedded,
// and never the network. A package whose integrations were all removed keeps no pin and no row, and its name is one a lookup may not answer (a name only a network resolves, offline); the build still holds
// every file, so the extensions the package carries are offered and added from them, through the install every Add takes, with the question drawn in the tab that asked. Any origin the
// build does not list, and a listed one whose files cannot be read or are not the ones the build embedded, is left to the ordinary read (`undefined` here) and noted for a report, which is the only place a damaged folder of the build shows once its packet was added. Nothing names a package.
import type { DialogCaller } from '../consent/request-grant.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { createCarriedOffers } from '../integrations/carried-offers.js'
import type { CarriedOffer, CarriedOffers } from '../integrations/carried-offers.js'
import { createInstallEntryPoints, originOf } from '../integrations/install-entry-points.js'
import type { AddOneReply, InstallEntryDeps, InstallEntryPoints } from '../integrations/install-entry-points.js'
import { createInstallRunner } from '../integrations/install-runner.js'
import type { InstallRunDeps } from '../integrations/install-runner.js'
import type { Turns } from '../integrations/turns.js'
import type { ListedSite } from './listed.js'
import { overFiles } from './over-files.js'
import { checkSnapshot } from './snapshot.js'

const UNREAD_SUMMARY = 'A package this browser carries could not offer its integrations on its page, because its files could not be read or are not the ones this build lists. Reinstalling Orivon repairs its files.'

export interface ServedDeps {
  /** The install's own deps, with the extension subsystem when the build has one: without `siteExtensions` nothing is offered here. */
  readonly install: InstallRunDeps
  /** The turns every install and removal shares, so an Add from the build's files never overlaps one. */
  readonly turns: Turns
  readonly userData: string
  /** The packets the build lists: the origins whose files are read from the build. */
  readonly sites: readonly ListedSite[]
  /** Adds the widgets of a site, as the install's own entry points do. */
  readonly widgets?: InstallEntryDeps['widgets']
}

export interface Served {
  /** The extensions the listed site `origin` carries, read from the build's files, and whether each is added; undefined when the build does not serve `origin`. */
  readonly offers: (origin: string) => Promise<readonly CarriedOffer[] | undefined>
  /** Adds the integration `id` of the listed site `origin` from the build's files; undefined when the build does not serve `origin`. */
  readonly addOne: (origin: string, id: string, caller?: DialogCaller) => Promise<AddOneReply | undefined>
}

interface OwnSite {
  readonly offers: CarriedOffers
  readonly addOne: InstallEntryPoints['addOne']
}

export function createServed (deps: ServedDeps): Served {
  const { siteExtensions } = deps.install
  const made = new Map<string, Promise<OwnSite | undefined>>()

  async function make (listed: ListedSite, origin: string): Promise<OwnSite | undefined> {
    if (siteExtensions === undefined || listed.read === undefined) return undefined
    try {
      const files = await checkSnapshot(listed.site, await listed.read())
      const parts = overFiles(deps.install, deps.userData, origin, files)
      const runner = createInstallRunner({ ...deps.install, ...parts, publisher: async () => ({ ok: true, publisher: listed.site.publisher }) }, deps.turns)
      return {
        offers: createCarriedOffers({ ...deps.install, loader: parts.loader, siteExtensions }),
        addOne: createInstallEntryPoints({ install: runner, integrations: deps.install.integrations, ...(deps.widgets === undefined ? {} : { widgets: deps.widgets }) }).addOne
      }
    } catch (error) {
      console.warn(`[preinstalled] the files this build holds for ${origin} could not be read for its package's page: ${String(error)}`)
      noteProblem({ area: 'integration', code: 'packet-unread', summary: UNREAD_SUMMARY, detail: `${listed.site.folder}: ${String(error)}` })
      return undefined
    }
  }

  /** The reading of `origin` from the build, once for each listed origin; one that could not be made is tried again at the next ask. */
  async function ownOf (origin: string): Promise<OwnSite | undefined> {
    const earlier = made.get(origin)
    if (earlier !== undefined) return await earlier
    const listed = deps.sites.find((each) => { try { return originOf(each.site) === origin } catch { return false } })
    if (listed === undefined) return undefined
    const started = make(listed, origin)
    made.set(origin, started)
    const own = await started
    if (own === undefined) made.delete(origin)
    return own
  }

  return {
    offers: async (origin) => await (await ownOf(origin))?.offers.of(origin),
    addOne: async (origin, id, caller) => await (await ownOf(origin))?.addOne(origin, id, caller)
  }
}

/** `install`'s offers and Add, answered from the build's files for a site it lists and by `install` itself for any other. */
export function withServed<T extends { readonly carriedOffers?: CarriedOffers['of'], readonly addOne: InstallEntryPoints['addOne'] }> (install: T, served: Served): Pick<T, 'addOne'> & { readonly carriedOffers?: CarriedOffers['of'] } {
  const { carriedOffers } = install
  return {
    ...(carriedOffers === undefined ? {} : { carriedOffers: async (origin: string) => await served.offers(origin) ?? await carriedOffers(origin) }),
    addOne: async (origin, id, caller) => await served.addOne(origin, id, caller) ?? await install.addOne(origin, id, caller)
  }
}
