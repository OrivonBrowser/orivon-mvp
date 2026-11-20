// The sites whose integrations this build adds at the first start of a profile. Each names the files the build carries for it
// (`resources/preinstalled-sites/<folder>/`, as the site published them) and what the build vouches for about them: the bundle hash
// of those files and who published the site when they were read. The main build fails when the files do not hash to `bundleHash`
// or a listed id is not declared in their manifest (`./snapshot.ts`).
import type { Publisher } from '../../integrations/publisher.js'

export interface PreinstalledSite {
  /** The site as 'Add from a site...' takes it: a name or an https address. The integrations are added from the origin it names. */
  readonly address: string
  /** The folder of `resources/preinstalled-sites/` that holds the site's files. */
  readonly folder: string
  /** The declaration ids to add; the site's other integrations are left for the person to add. */
  readonly ids: readonly string[]
  /** The bundle hash of the files in `folder`, which every integration added from them is judged under. */
  readonly bundleHash: string
  /** Who published the site when the files were read: the baseline each added integration records, which a later look at the site is compared with. */
  readonly publisher: Publisher
}

export const PREINSTALLED_SITES: readonly PreinstalledSite[] = []
