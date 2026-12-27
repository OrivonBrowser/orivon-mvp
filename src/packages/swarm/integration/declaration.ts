// How the Swarm package declares its node, as any network node a site offers declares itself: in the manifest of its own bundle, with the sockets and the secrets it asks for as capabilities
// the person grants at install (`secrets` seals the password of the node's keystore). Imported by the build (which writes the manifest) and by the page (which reads the ports).
import type { NetworkNodeIntegration, ProtocolIntegration } from '../../../contracts/index.js'

export const SWARM_PACKAGE = 'swarm'
export const SWARM_APP_ID = `orivon.${SWARM_PACKAGE}`
export const SWARM_APP_NAME = 'Swarm'
/** The one line the package's card and Info page say of it: the manifest's `package.summary`. */
export const SWARM_SUMMARY = 'Reads and publishes sites on Swarm, onto storage its node already holds or through a node of your own.'
/** The package's own page, a file of the packet (`../gui/page.ts`): the manifest's `package.gui`. The node's declaration draws it (`package.guiHost`). */
export const SWARM_GUI = 'gui.html'
export const SWARM_VERSION = '1.0.0'

export const SWARM_NODE_ID = 'swarm-node'
/**
 * What an earlier version kept in the profile's folder about the node the person named: a file with its setting, and the credential file that sealed its token under `OWN_NODE_TOKEN_ID`.
 * The packet's listing (`../listing.ts`) carries both into the node's page once, which keeps the node as its own now.
 */
export const OWN_NODE_FILE = 'swarm-own-node.json'
export const OWN_NODE_TOKEN_ID = 'swarm-node-token'
export const OWN_NODE_TOKEN_SECRET = `swarm-own-node-token.json#${OWN_NODE_TOKEN_ID}`
/**
 * What an earlier version sealed the feeds a site publishes under in: a credential file of the profile, one record per site and label. The browser carries its records into the node's page once (`../main/feed-carry.ts`),
 * each under the id of the site it was made for, as one file of the offer.
 */
export const FEED_RECORDS_FILE = 'swarm-feed-keys.json'
/** The one file the feed carry's offer lists, and the file that records how far the move went (`../main/feed-carry.ts`, `../node/feed-carry.ts`). */
export const FEED_CARRY_PATH = 'feed-carry.json'
export const FEED_CARRY_STATE = 'carried-swarm-feeds.json'
/** The small file beside it that lists, by hash, the principals whose earlier records a Delete or a removal could not drop (`../main/feed-carry.ts`). */
export const FEED_OWED_FILE = 'owed-swarm-feeds.json'
export const SWARM_NODE_NAME = 'Swarm node'
export const SWARM_NODE_ENTRY = 'node.html'
/** The picture the node is drawn with, a file of the packet. */
export const SWARM_ICON = 'icon.png'
export const SWARM_NODE_SCRIPT_PATH = '/node.js'

/**
 * The ports the browser's own node holds, on this computer only: its API, which the package's readers use, and the one it would accept peers on. The declaration holds them fixed, so a grant can name them.
 * They are no port a Swarm node takes by default (Bee's are 1633 for its API, 1634 for its peers and, before Bee 2.0, 1635 for its debug API), so a Bee the person runs keeps its own and both run side by side.
 * They are below 20000, where the browser draws no random port of its own at start (`QUIET_PORTS`), and no other package's declaration lists them.
 */
export const SWARM_API_PORT = 14_633
export const SWARM_P2P_PORT = 14_634
/** The port Bee answers its API on by default: a node of the person's own at `localhost:1633` is the one address on this computer the declaration lets the package dial without asking, and the browser's own node never holds it. */
export const BEE_DEFAULT_API_PORT = 1633
/** The range the node's datagram sockets bind an ephemeral port in, for the replies of a public resolver. */
export const SWARM_UDP_PORTS = '49152-65535'
/**
 * The two public resolvers the node's own DNS client asks over UDP for its bootnodes' `/dnsaddr` records: Cloudflare's, the pair the node falls back to where it has no resolver configuration of this computer to read,
 * which a WASI program never has. Port 53 is a reserved port, which no wildcard grant reaches, so the
 * declaration names each resolver with it: the grant is these two addresses at this port and nothing else of it. *Provisional*: the live run of the node (`ORIVON_SWARM_NODE_LIVE=1`) settles that these are the servers it asks.
 */
export const SWARM_RESOLVERS: readonly string[] = ['1.1.1.1', '1.0.0.1']
export const SWARM_RESOLVER_PORT = 53
export const SWARM_RESOLVER_PATTERNS: readonly string[] = SWARM_RESOLVERS.map((address) => `${address}:${String(SWARM_RESOLVER_PORT)}`)
/** The most sockets the node holds at once: its peers (`TARGET_PEERS` of them, and the dials that balance its neighbourhood) and its API's connections. */
export const SWARM_CONCURRENT_SOCKETS = 300

/** The node's API as the reader reaches it: loopback at the port the node's declaration holds fixed. */
export const SWARM_ENDPOINT = `http://localhost:${String(SWARM_API_PORT)}`
/** The name of the node as a person reads it on a loading screen and in a row's source. */
export const SWARM_SOURCE_NAME = "Orivon's Swarm node"
/** The reference whose read wakes the node and answers nothing: the reader asks the node page for it before a page load, and a node that cannot start says why. */
export const SWARM_WAKE_REFERENCE = '0'.repeat(64)

/** The code the node's chain reads and its broadcasts go through. */
export const SWARM_CHAIN_CODE = 'GNOSIS_NET_0_1'

export const SWARM_NODE_DECLARATION: NetworkNodeIntegration = {
  type: 'network-node',
  id: SWARM_NODE_ID,
  name: SWARM_NODE_NAME,
  hosting: 'page',
  entry: SWARM_NODE_ENTRY,
  icon: SWARM_ICON,
  codes: ['SWARM_0_1', 'SWARM_0_2', 'SWARM_0_3', 'SWARM_0_4'],
  local: true,
  background: true,
  uses: [{ code: SWARM_CHAIN_CODE, why: 'Reads Gnosis Chain for the node. The browser buys no storage: the page refuses any transaction the node tries to send.' }],
  capabilities: {
    net: {
      tcp: {
        // The browser's own node, then a Bee of the person's own at its default port. A node of the person's own at any other address on this computer or a home network is asked about at the moment the page dials it, and held for that one address.
        connect: ['*:*', `localhost:${String(SWARM_API_PORT)}`, `localhost:${String(BEE_DEFAULT_API_PORT)}`],
        askConnect: true,
        // Each named alone: the API's moves when another program holds it (`src/broker/capabilities/package-ports.ts`), which no range does.
        listen: { local: [String(SWARM_API_PORT), String(SWARM_P2P_PORT)] }
      },
      udp: { bind: { local: [SWARM_UDP_PORTS], network: [SWARM_UDP_PORTS] }, send: ['*:*', ...SWARM_RESOLVER_PATTERNS] },
      concurrentSockets: SWARM_CONCURRENT_SOCKETS
    },
    secrets: {}
  }
}

export const SWARM_READER_ID = 'swarm'
export const SWARM_READER_NAME = 'Swarm'
export const SWARM_SCHEME = 'bzz'
/** The record type its row loads: a record whose pointer names Swarm content, a reference or a feed's newest update. */
export const SWARM_RECORD = 'bzz'
export const SWARM_READER_ENTRY = 'reader.html'
export const SWARM_READER_SCRIPT_PATH = '/reader.js'
/** The code the reader asks the node page for to start the node. */
export const SWARM_NODE_CODE = 'SWARM_0_1'

/**
 * The reader of `bzz://`, declared as any site that serves an address scheme declares itself: a `protocol` integration whose page answers `PROTOCOL_0_1`. It brings the one row of "Load sites from"
 * that reads Swarm content, reaches only the node on this computer, and wakes it with one call of its code. A page it serves is judged under the content identity its mount reports.
 */
export const SWARM_PROTOCOL_DECLARATION: ProtocolIntegration = {
  type: 'protocol',
  id: SWARM_READER_ID,
  name: SWARM_READER_NAME,
  hosting: 'page',
  entry: SWARM_READER_ENTRY,
  // The picture of the package, the file the node names too: the reader's row is drawn with the mark it stood under in the load order, not a letter tile.
  icon: SWARM_ICON,
  schemes: [SWARM_SCHEME],
  // A name under a top-level domain the browser serves (`bzz://site.eth`) opens that name's own site: the reader is never asked for it.
  followsNames: true,
  identity: SWARM_RECORD,
  loadingScreen: { title: 'Loading from Swarm', detail: 'Every chunk is checked against its content address before it is shown.' },
  loadRows: [{ record: SWARM_RECORD, place: 'early', mode: 'on', source: SWARM_SOURCE_NAME, note: 'verified', offer: "Load from Orivon's Swarm node once" }],
  uses: [{ code: SWARM_NODE_CODE, why: 'Starts the Swarm node on this computer when a page needs it.' }],
  capabilities: { net: { tcp: { connect: [`localhost:${String(SWARM_API_PORT)}`] } } }
}

/** The manifest of the bundle: `assets` lists every file but the entry and the manifest, as a site's does. */
export function swarmManifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: SWARM_APP_ID,
    name: SWARM_APP_NAME,
    version: SWARM_VERSION,
    entry: SWARM_NODE_ENTRY,
    assets: paths.filter((path) => path !== SWARM_NODE_ENTRY),
    capabilities: {},
    package: { summary: SWARM_SUMMARY, gui: SWARM_GUI, guiHost: SWARM_NODE_ID },
    integrations: [SWARM_NODE_DECLARATION, SWARM_PROTOCOL_DECLARATION]
  }, null, 2)
}
