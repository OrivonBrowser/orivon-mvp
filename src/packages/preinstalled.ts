// The packages this build pre-installs as sites, one line each: a package's `<NAME>_PACKET`, imported from its door (`<name>/main/index.ts`), or from its `listing.ts` when
// the door is tied to Electron, since the build reads this list in plain Node (`tests/boundary.test.ts` holds both). This list is the one
// place a package is named by an import outside `src/packages/`: core reads `PREINSTALLED_PACKETS` and names no package itself. The same file starts the carry of what an earlier version kept as settings
// for a package (`lendEarlierSettings`), so core names no package for that either.
// The build turns each package folder into the site's files beside the main build (`scripts/build/bundles/preinstalled-sites-bundle.ts`), and the first
// start of a profile adds the integrations they declare, all but those that run a program, which the person adds from the package's page (`src/main/preinstalled/run.ts`), in the order listed here: a package whose integrations score or judge the others goes last, so no
// install waits on asking one. The wallet goes before the swap services: facilitators are asked in the order their rows were added, and a plain transfer leads. A package's name under `orivon.` is held only by the origin of its listing's address.
import type { FixtureNodeKind } from '../main/standards/fixture-node.js'
import type { PreinstalledSite } from '../main/preinstalled/sites.js'
import type { PacketListing } from '../main/shipped-bundle/packet.js'
import { AGENT_PACKET } from './agent/listing.js'
import { ATTILA_PACKET } from './attila/main/index.js'
import { BOLTZ_PACKET } from './boltz/main/index.js'
import { CLAUDE_CODE_PACKET, dropEarlierConnection } from './claude-code/main/index.js'
import type { EarlierInputs } from './claude-code/main/index.js'
import { ENS_PACKET } from './ens/main/index.js'
import { ETHFS_PACKET } from './ethfs/main/index.js'
import { EXTENSIONS_PACKET } from './extensions/main/index.js'
import { HELIOS_FIXTURE_NODE, HELIOS_PACKET, carryHeliosSwitch, lendHeliosSettings, noteHeliosServers } from './helios/main/index.js'
import type { HeliosInputs } from './helios/main/index.js'
import { MODELS_PACKET } from './models/listing.js'
import { lendModelCarry } from './models/main/index.js'
import type { LendModelCarry } from './models/main/index.js'
import { IPFS_PACKET } from './ipfs/listing.js'
import { NODES_PACKET } from './nodes/main/index.js'
import { NYM_PACKET, carryNym, installNymPackage } from './nym/main/index.js'
import type { NymInputs } from './nym/main/index.js'
import { OG_PACKET } from './og/main/index.js'
import { SEARCH_PACKET } from './search/main/index.js'
import { SWARM_PACKET } from './swarm/listing.js'
import { THORCHAIN_PACKET } from './thorchain/main/index.js'
import { UNISWAP_PACKET } from './uniswap/main/index.js'
import { WALLET_PACKET } from './wallet/main/index.js'
import { WEB3_PACKET } from './web3/main/index.js'
import { WEI_PACKET } from './wei/main/index.js'

export const PREINSTALLED_PACKETS: readonly PacketListing[] = [
  NODES_PACKET,
  HELIOS_PACKET,
  WALLET_PACKET,
  BOLTZ_PACKET,
  IPFS_PACKET,
  SWARM_PACKET,
  ETHFS_PACKET,
  WEB3_PACKET,
  MODELS_PACKET,
  CLAUDE_CODE_PACKET,
  THORCHAIN_PACKET,
  UNISWAP_PACKET,
  ENS_PACKET,
  OG_PACKET,
  WEI_PACKET,
  SEARCH_PACKET,
  AGENT_PACKET,
  EXTENSIONS_PACKET,
  NYM_PACKET,
  ATTILA_PACKET
]

/**
 * The vendored sites this build pre-installs (`PreinstalledSite` says what an entry records, and `resources/preinstalled-sites/` holds their files).
 * The publisher of an entry is what `publisher-reader.ts` reads for its name, and a name with no entry of its own is read as the account that owns its
 * nearest ancestor with one (the owner answer of a name resolver, `NAMES_OWNER_0_1`). So while `qrwallet.orivonstack.eth` has none, the account below is the owner of
 * `orivonstack.eth` and no key is recorded; the entry is read again, and set again here, when the name is created and published. The same holds for `nymvpn.orivonstack.eth`.
 */
export const PREINSTALLED_SITES: readonly PreinstalledSite[] = [
  {
    address: 'qrwallet.orivonstack.eth',
    folder: 'qr-wallet',
    ids: ['qr-wallet'],
    bundleHash: 'sha256:ea6ee6da43f2ad5d9ba1f58f06eb22a1ef7a8f11059ed7d5dba25d765b35a0d7',
    publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' },
    ownWallet: true
  },
  {
    address: 'nymvpn.orivonstack.eth',
    folder: 'nymvpn',
    ids: ['nymvpn'],
    // Its declaration asks to run in the background, which would keep a process of it up from each start on every computer, signed in or not. It starts when its tunnel or its page is first used.
    starts: { nymvpn: { onDemand: true } },
    bundleHash: 'sha256:f677597a2aa5d05c8fed32f4d87f40ec55ea23d97e5c7cb2219bdba9a2297682',
    publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }
  }
]

/** The kinds of node a test build's stand-in can serve (`ORIVON_TEST_NODE_RPC`): a package that implements a node says how its codes are answered from an endpoint, and core asks each in turn. */
export const FIXTURE_NODE_KINDS: readonly FixtureNodeKind[] = [HELIOS_FIXTURE_NODE]

/** What an earlier version kept as settings for a service that now runs as a package: each package's door says what it takes. */
export type CarryInputs = HeliosInputs & LendModelCarry & EarlierInputs & NymInputs

/**
 * Lends each package's page what an earlier version kept as settings for it. Called once, before the standards install and so before anything can start a host: a host that started before
 * the lend would find the door with no offer. It returns the step to run once the settings file is read and the standards install has put the rows there: it notes the addresses those settings hold for
 * the log and report scrub (a key in one stays out of the log until the package's page confirms it holds them), and carries the earlier switches into the packages' rows.
 */
export function lendEarlierSettings (inputs: CarryInputs): () => void {
  lendHeliosSettings(inputs)
  installNymPackage(inputs)
  // A private session keeps and moves nothing.
  if (!inputs.isPrivate) lendModelCarry(inputs)
  const dropRow = inputs.isPrivate ? () => {} : dropEarlierConnection(inputs)
  return () => {
    dropRow()
    noteHeliosServers(inputs)
    carryHeliosSwitch(inputs)
    carryNym(inputs)
  }
}
