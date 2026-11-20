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

/**
 * OG names, the `.og` name resolver (`resources/preinstalled-sites/example-names/`; `resources/preinstalled-sites/SOURCE.md` names its version and where the files come from).
 * Its publisher is what `../integrations/publisher-reader.ts` reads for the name: the account that controls `orivonstack.eth` in ENSv2 (where
 * `example-names.eth` has no entry of its own, the parent's entry answers), and no key, since the name sets no contenthash. A copy added from the
 * site compares with this baseline at each update check, so another account or key stops it until the person agrees: a contenthash set on the
 * name later is a key, and this entry is read again with it.
 */
const OG_NAMES: PreinstalledSite = {
  address: 'example-names.eth',
  folder: 'example-names',
  ids: ['example-names'],
  bundleHash: 'sha256:b566e1c1de8cdf18a4bfe9bb36d8dbe0218fa3d694a1ec51b9b0106a8c0fd0db',
  publisher: { kind: 'ens', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }
}

export const PREINSTALLED_SITES: readonly PreinstalledSite[] = [OG_NAMES]
