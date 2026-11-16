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
 * Its publisher is what `../integrations/publisher-reader.ts` reads for the name once its contenthash names the site's IPNS key: the account that
 * controls `orivonstack.eth` in ENSv2 (where `example-names.eth` has no entry of its own, the parent's entry answers) and that IPNS key. A copy added
 * from the site compares with this baseline at each update check, so another account or key stops it until the person agrees.
 */
const OG_NAMES: PreinstalledSite = {
  address: 'example-names.eth',
  folder: 'example-names',
  ids: ['example-names'],
  bundleHash: 'sha256:a19cfd4bf627709d01b2efeea9d67674bfb4ce4f73137160d6f037f0597391f4',
  publisher: { kind: 'ens', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c', key: 'k51qzi5uqu5dmk5rpjm1wz057ufmn2bxs52g4x32xvm9z3virs3lhigkg2zuon' }
}

export const PREINSTALLED_SITES: readonly PreinstalledSite[] = [OG_NAMES]
