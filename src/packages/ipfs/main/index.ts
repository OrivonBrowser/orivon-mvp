// The one door core uses to reach the IPFS package's main side: it starts the package's pinning service when the standards install, and gives core the
// internal domain the package's page asks. Nothing else under src/packages/ipfs/ is imported from outside it. Tied to Electron through the service it starts.
import { setServiceRelease } from '../../../main/announce/release-hook.js'
import type { InternalDomain } from '../../../main/pages/internal-ipc.js'
import type { InternalPageId } from '../../../main/pages/internal-pages.js'
import { publishPinning } from '../../../main/registry-pinning.js'
import type { SubsystemContext } from '../../../main/registry.js'
import { installPinning } from './pinning/install-pinning.js'
import type { InstalledPinning, PinningInputs } from './pinning/install-pinning.js'
import { namesDomain } from './names-domain.js'
import type { NamesInputs } from './names-domain.js'
import { pinningDomain } from './pinning/pinning-domain.js'
import { stillHeldWords } from './pinning/pinning-service.js'
import { installedPinningSlot, publishInstalledPinning } from './pinning-slot.js'

/** The pages that draw the package: its GUI is the package page. */
const PAGES: readonly InternalPageId[] = ['package-gui']

/** Starts the person's pinning service in `ctx`, and lets Delete ask it to let go of a site's folders. */
export function installIpfsPackage (ctx: SubsystemContext, inputs: PinningInputs): InstalledPinning {
  const pinning = installPinning(inputs)
  publishPinning(ctx, pinning)
  publishInstalledPinning(ctx, pinning)
  setServiceRelease(async (cids, others) => stillHeldWords(await pinning.service.releaseMany(cids, undefined, others)))
  return pinning
}

export interface IpfsPackageDeps {
  /** Tells the open pages `topic` happened, with `payload`. */
  readonly publish: (topic: string, payload: unknown, pages: readonly InternalPageId[]) => void
  /** What the names section of the page reads and changes. */
  readonly names: NamesInputs
}

/** The internal domains the package answers, by the name the page asks them under. */
export function ipfsPackageDomains (ctx: SubsystemContext, { publish, names }: IpfsPackageDeps): { readonly pinning: InternalDomain, readonly names: InternalDomain } {
  return {
    pinning: pinningDomain({ setup: () => installedPinningSlot.get(ctx)?.setup, changed: (view) => { publish('pinning.changed', view, PAGES) } }),
    names: namesDomain(names, (view) => { publish('names.changed', view, PAGES) })
  }
}
