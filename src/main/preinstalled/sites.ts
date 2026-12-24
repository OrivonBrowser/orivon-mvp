// The sites whose integrations this build adds at the first start of a profile, from files vendored as the site published them. Each names the files the build carries for
// it (`resources/preinstalled-sites/<folder>/`) and what the build vouches for about them: the bundle hash of those files and
// who published the site when they were read. The main build fails when the files do not hash to `bundleHash` or a listed id is not declared in their
// manifest (`./snapshot.ts`), and writes them to the packet store beside the build (`./store.ts`). The packages the build turns into sites are in `../../packages/preinstalled.ts`.
import type { Publisher } from '../../integrations/publisher.js'
import type { PacketRowStart } from '../shipped-bundle/packet.js'

export interface PreinstalledSite {
  /** The site as 'Add from a site...' takes it: a name or an https address. The integrations are added from the origin it names. */
  readonly address: string
  /** The folder of `resources/preinstalled-sites/` that holds the site's files; for a package, its name. It names the site in a report. */
  readonly folder: string
  /** The declaration ids to add; the site's other integrations are left for the person to add. */
  readonly ids: readonly string[]
  /** The ids among `ids` the site may do without (`PacketListing.optional`). */
  readonly optional?: readonly string[]
  /** Those of `ids` a profile that already holds the site's rows is given once (`PacketListing.later`). */
  readonly later?: readonly string[]
  /** How the rows of some of those ids start (`PacketListing.starts`). */
  readonly starts?: Readonly<Record<string, PacketRowStart>>
  /** The site is the build's own wallet (`PacketListing.ownWallet`). */
  readonly ownWallet?: true
  /** The bundle hash of the site's files, which every integration added from them is judged under. */
  readonly bundleHash: string
  /** Who published the site when the files were read: the baseline each added integration records, which a later look at the site is compared with. */
  readonly publisher: Publisher
}

/**
 * The publisher of an entry is what `publisher-reader.ts` reads for its name, and a name with no entry of its own is read as the account that owns its
 * nearest ancestor with one (the owner answer of a name resolver, `NAMES_OWNER_0_1`). So while `qrwallet.orivonstack.eth` has none, the account below is the owner of
 * `orivonstack.eth` and no key is recorded; the entry is read again, and set again here, when the name is created and published.
 */
export const PREINSTALLED_SITES: readonly PreinstalledSite[] = [
  {
    address: 'qrwallet.orivonstack.eth',
    folder: 'qr-wallet',
    ids: ['qr-wallet'],
    bundleHash: 'sha256:ac7947617e053a38312f29298f9daced881872b9c0225d4babb935207681c2e3',
    publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' },
    ownWallet: true
  }
]
